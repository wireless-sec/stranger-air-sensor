#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Cellular tower detection sensor.

Supports two backends:
1. RTL-SDR: Passive scanning of cellular bands via SDR
2. ModemManager: Read cell info from USB LTE modem via mmcli

Usage:
  python cellular_sensor.py --api-url http://localhost:48297 --backend auto
"""
import argparse
import json
import logging
import subprocess
import sys
import time

import requests

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(message)s')
logger = logging.getLogger(__name__)

# Common cellular frequency bands (Hz) - adjust for your region
DEFAULT_BANDS = {
    # GSM
    'GSM-900':  (925_000_000, 960_000_000),
    'GSM-1800': (1805_000_000, 1880_000_000),
    # LTE (common bands)
    'LTE-B1':   (2110_000_000, 2170_000_000),
    'LTE-B3':   (1805_000_000, 1880_000_000),
    'LTE-B7':   (2620_000_000, 2690_000_000),
    'LTE-B38':  (2570_000_000, 2620_000_000),
    'LTE-B40':  (2300_000_000, 2400_000_000),
    'LTE-B41':  (2496_000_000, 2690_000_000),
    # 5G NR (common bands)
    'NR-n78':   (3300_000_000, 3800_000_000),
}


def scan_rtlsdr(bands=None, sample_rate=2_000_000, duration_sec=5):
    """Scan cellular bands using RTL-SDR. Returns list of detected signals."""
    try:
        from rtlsdr import RtlSdr
        import numpy as np
    except ImportError:
        logger.warning("pyrtlsdr or numpy not installed. RTL-SDR backend unavailable.")
        return []

    bands = bands or DEFAULT_BANDS
    detections = []

    try:
        sdr = RtlSdr()
    except Exception as e:
        logger.warning(f"RTL-SDR not found: {e}")
        return []

    try:
        for band_name, (freq_low, freq_high) in bands.items():
            center_freq = (freq_low + freq_high) // 2
            bandwidth = freq_high - freq_low

            if bandwidth > sample_rate:
                logger.info(f"Scanning {band_name} at {center_freq/1e6:.1f} MHz...")
                sdr.sample_rate = sample_rate
                sdr.center_freq = center_freq
                sdr.gain = 30

                try:
                    samples = sdr.read_samples(256 * 1024)
                    fft = np.fft.fft(samples)
                    power = np.abs(fft) ** 2
                    avg_power = np.mean(power)

                    threshold = avg_power * 3
                    peak_indices = np.where(power > threshold)[0]

                    if len(peak_indices) > 0:
                        strongest = peak_indices[np.argmax(power[peak_indices])]
                        freq_offset = (strongest - len(samples) / 2) * (sample_rate / len(samples))
                        detected_freq = center_freq + freq_offset
                        signal_dbm = int(10 * np.log10(power[strongest] + 1e-10)) - 60

                        logger.info(
                            f"  {band_name}: signal at {detected_freq/1e6:.1f} MHz, "
                            f"{signal_dbm} dBm, {len(peak_indices)} peaks"
                        )
                        detections.append({
                            'band': band_name,
                            'frequency_hz': int(detected_freq),
                            'signal_strength': signal_dbm,
                            'network_type': band_name.split('-')[0],
                            'source': 'rtlsdr',
                        })
                except Exception as e:
                    logger.warning(f"Error scanning {band_name}: {e}")
    finally:
        try:
            sdr.close()
        except Exception:
            pass

    return detections


def scan_modem():
    """Scan cell info from USB modem via ModemManager/mmcli."""
    detections = []
    try:
        result = subprocess.run(
            ['mmcli', '-m', '0', '--output-json'],
            capture_output=True, text=True, timeout=10
        )
        if result.returncode != 0:
            logger.info("No ModemManager modem found")
            return []

        modem_info = json.loads(result.stdout)
        modem = modem_info.get('modem', {})

        access_tech = modem.get('generic', {}).get('access-technologies', {}).get('current', '')
        signal = modem.get('generic', {}).get('signal-quality', {})

        if signal:
            strength_pct = signal.get('value', 0)
            signal_dbm = int(-113 + (strength_pct * 62 / 100))

            cells = []
            for tech in ['lte', 'nr5g', 'umts', 'gsm']:
                tech_info = modem.get(tech, {})
                if tech_info:
                    cell = {
                        'signal_strength': signal_dbm,
                        'network_type': tech.upper(),
                        'source': 'modem',
                    }
                    if tech == 'lte':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['pci'] = tech_info.get('pci')
                        cell['arfcn'] = tech_info.get('earfcn')
                        cell['band'] = f"LTE-B{tech_info.get('band', 'unknown')}"
                        cell['frequency_hz'] = tech_info.get('frequency')
                    elif tech == 'gsm':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['lac'] = tech_info.get('lac')
                        cell['cell_id'] = tech_info.get('cid')
                        cell['arfcn'] = tech_info.get('arfcn')
                        cell['network_type'] = '2G'
                        cell['band'] = 'GSM'
                    elif tech == 'umts':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['lac'] = tech_info.get('lac')
                        cell['cell_id'] = tech_info.get('cid')
                        cell['arfcn'] = tech_info.get('uarfcn')
                        cell['network_type'] = '3G'
                        cell['band'] = 'UMTS'
                    elif tech == 'nr5g':
                        cell['mcc'] = tech_info.get('mcc')
                        cell['mnc'] = tech_info.get('mnc')
                        cell['pci'] = tech_info.get('pci')
                        cell['arfcn'] = tech_info.get('nrarfcn')
                        cell['network_type'] = '5G'
                        cell['band'] = f"NR-n{tech_info.get('band', 'unknown')}"

                    if cell.get('arfcn') or cell.get('frequency_hz'):
                        cells.append(cell)

            detections.extend(cells)

            if not cells and strength_pct > 0:
                detections.append({
                    'signal_strength': signal_dbm,
                    'network_type': access_tech.split('-')[-1].upper() if '-' in access_tech else '4G',
                    'source': 'modem',
                })

    except FileNotFoundError:
        logger.info("mmcli not found - ModemManager backend unavailable")
    except subprocess.TimeoutExpired:
        logger.warning("mmcli timed out")
    except json.JSONDecodeError:
        logger.warning("mmcli output parse error")

    return detections


def upload_towers(api_url, towers):
    """Upload detected cell towers to API."""
    if not towers:
        return
    try:
        resp = requests.post(
            f"{api_url}/api/sensor/cellular",
            json={'towers': towers},
            timeout=10,
        )
        if resp.ok:
            data = resp.json()
            logger.info(f"Uploaded {data.get('processed', 0)} cell towers")
        else:
            logger.warning(f"Upload failed: {resp.status_code}")
    except Exception as e:
        logger.warning(f"Upload error: {e}")


def main():
    parser = argparse.ArgumentParser(description='Cellular tower detection sensor')
    parser.add_argument('--api-url', default='http://localhost:48297', help='API server URL')
    parser.add_argument('--backend', choices=['rtlsdr', 'modem', 'auto'], default='auto',
                        help='Detection backend')
    parser.add_argument('--interval', type=int, default=30, help='Scan interval in seconds')
    args = parser.parse_args()

    logger.info(f"Cellular sensor starting (backend={args.backend}, interval={args.interval}s)")

    while True:
        towers = []

        if args.backend in ('auto', 'rtlsdr'):
            rtlsdr_towers = scan_rtlsdr()
            towers.extend(rtlsdr_towers)
            if rtlsdr_towers:
                logger.info(f"RTL-SDR: detected {len(rtlsdr_towers)} signals")

        if args.backend in ('auto', 'modem') and not towers:
            modem_towers = scan_modem()
            towers.extend(modem_towers)
            if modem_towers:
                logger.info(f"Modem: detected {len(modem_towers)} cells")

        if towers:
            upload_towers(args.api_url, towers)
        else:
            logger.info("No cellular signals detected")

        logger.info(f"Sleeping {args.interval}s...")
        time.sleep(args.interval)


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        logger.info("Sensor stopped by user")
        sys.exit(0)
