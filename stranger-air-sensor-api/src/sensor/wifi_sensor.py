#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
WiFi Sensor — Captures 802.11 frames from a monitor-mode adapter
and uploads parsed Beacon / Probe Request data to the stranger-air-sensor API.

Usage:
    sudo python3 src/sensor/wifi_sensor.py

Environment variables:
    SENSOR_API_URL       — API server base URL (default: http://localhost:48297)
    SENSOR_WIFI_PHY      — PHY to attach monitor interface (default: phy1)
    SENSOR_MONITOR_IFACE — monitor interface name (default: mon0)
    SENSOR_CHANNELS      — comma-separated channel list (default: 1,6,11)
    SENSOR_HOP_INTERVAL  — seconds per channel (default: 3)
    SENSOR_LOG_LEVEL     — logging level (default: INFO)
"""

import atexit
import json
import logging
import os
import subprocess
import sys
import threading
from typing import Dict, List, Optional

import requests
from scapy.all import sniff
from scapy.layers.dot11 import Dot11, Dot11Beacon, Dot11Elt, Dot11ProbeReq, RadioTap

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
API_BASE_URL = os.environ.get("SENSOR_API_URL", "http://localhost:48297")
WIFI_PHY = os.environ.get("SENSOR_WIFI_PHY", "phy1")
MONITOR_IFACE = os.environ.get("SENSOR_MONITOR_IFACE", "mon0")
CHANNELS = [int(c) for c in os.environ.get("SENSOR_CHANNELS", "1,6,11").split(",")]
HOP_INTERVAL = int(os.environ.get("SENSOR_HOP_INTERVAL", "3"))
LOG_LEVEL = os.environ.get("SENSOR_LOG_LEVEL", "INFO")
SENSOR_ID = os.environ.get("SENSOR_ID", "default")
SENSOR_NAME = os.environ.get("SENSOR_NAME")
# 该 agent 在平面图上的坐标（米）—— 三点定位的关键
SENSOR_POS_X = os.environ.get("SENSOR_POS_X")
SENSOR_POS_Y = os.environ.get("SENSOR_POS_Y")
SENSOR_CAPABILITIES = os.environ.get("SENSOR_CAPABILITIES", "wifi_monitor")
SENSOR_VERSION = os.environ.get("SENSOR_VERSION", "1.0.0")


def _pos(name):
    """把环境变量解析为 float 或 None。"""
    try:
        return float(os.environ.get(name)) if os.environ.get(name) not in (None, "") else None
    except (TypeError, ValueError):
        return None

logging.basicConfig(
    level=getattr(logging, LOG_LEVEL, logging.INFO),
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Packet buffers (thread-safe)
# ---------------------------------------------------------------------------
_beacon_buffer: List[Dict] = []
_probe_buffer: List[Dict] = []
_buffer_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Monitor mode management
# ---------------------------------------------------------------------------
def _run_cmd(cmd: List[str]) -> bool:
    """Run a subprocess command, return True on success."""
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        if result.returncode != 0:
            logger.warning(f"Command failed: {' '.join(cmd)} — {result.stderr.strip()}")
            return False
        return True
    except Exception as e:
        logger.error(f"Command error: {' '.join(cmd)} — {e}")
        return False


def setup_monitor_mode() -> bool:
    """Create a monitor-mode interface on the configured PHY."""
    logger.info(f"Setting up monitor mode: {MONITOR_IFACE} on {WIFI_PHY}")

    # Remove any existing monitor interface
    _run_cmd(["sudo", "ip", "link", "set", MONITOR_IFACE, "down"])
    _run_cmd(["sudo", "iw", "dev", MONITOR_IFACE, "del"])

    # Find and remove ALL existing interfaces on this PHY (managed, AP, etc.)
    # so the monitor interface can control the channel without conflicts.
    # Without this, "iw dev mon0 set channel N" fails with "Device or resource busy".
    try:
        result = subprocess.run(
            ["iw", "dev"], capture_output=True, text=True, timeout=10
        )
        current_phy = None
        for line in result.stdout.splitlines():
            stripped = line.strip()
            if stripped.startswith("phy#"):
                current_phy = stripped  # e.g. "phy#1"
            elif stripped.startswith("Interface ") and current_phy == f"phy#{WIFI_PHY.replace('phy', '')}":
                iface_name = stripped.split()[1]
                if iface_name != MONITOR_IFACE:
                    logger.info(f"Removing existing interface {iface_name} from {WIFI_PHY}")
                    _run_cmd(["sudo", "ip", "link", "set", iface_name, "down"])
                    _run_cmd(["sudo", "iw", "dev", iface_name, "del"])
    except Exception as e:
        logger.warning(f"Failed to enumerate interfaces: {e}")

    if not _run_cmd(["sudo", "iw", WIFI_PHY, "interface", "add", MONITOR_IFACE, "type", "monitor"]):
        logger.error("Failed to create monitor interface")
        return False
    if not _run_cmd(["sudo", "ip", "link", "set", MONITOR_IFACE, "up"]):
        logger.error("Failed to bring up monitor interface")
        return False
    logger.info(f"Monitor interface {MONITOR_IFACE} is up")
    return True


def cleanup_monitor_mode():
    """Remove the monitor-mode interface."""
    logger.info(f"Cleaning up monitor interface {MONITOR_IFACE}")
    _run_cmd(["sudo", "ip", "link", "set", MONITOR_IFACE, "down"])
    _run_cmd(["sudo", "iw", "dev", MONITOR_IFACE, "del"])


def set_channel(channel: int) -> bool:
    """Set the monitor interface to a specific channel."""
    return _run_cmd(["sudo", "iw", "dev", MONITOR_IFACE, "set", "channel", str(channel)])


# ---------------------------------------------------------------------------
# Packet parsing helpers
# ---------------------------------------------------------------------------
def freq_to_channel(freq) -> Optional[int]:
    """Convert frequency in MHz to WiFi channel number."""
    if freq is None:
        return None
    freq = int(freq)
    if 2412 <= freq <= 2472:
        return (freq - 2407) // 5
    if freq == 2484:
        return 14
    if 5170 <= freq <= 5885:
        return (freq - 5000) // 5
    return None


def get_ssid(packet) -> Optional[str]:
    """Extract SSID from a Dot11 management frame's tagged parameters."""
    try:
        elt = packet[Dot11Elt]
        while elt and isinstance(elt, Dot11Elt):
            if elt.ID == 0:
                if elt.info:
                    return elt.info.decode("utf-8", errors="replace")
                return None
            elt = elt.payload
    except (IndexError, AttributeError):
        pass
    return None


def extract_radiotap_info(packet) -> Dict:
    """Extract signal strength and channel from RadioTap header."""
    result = {"signal_strength": None, "channel": None}
    try:
        if packet.haslayer(RadioTap):
            rt = packet[RadioTap]
            sig = getattr(rt, "dBm_AntSignal", None)
            if sig is not None:
                result["signal_strength"] = int(sig)
            freq = getattr(rt, "ChannelFrequency", None)
            if freq:
                ch = freq_to_channel(freq)
                if ch:
                    result["channel"] = ch
    except (AttributeError, TypeError, ValueError):
        pass
    return result


def parse_beacon(packet) -> Optional[Dict]:
    """Parse a Beacon frame into a dict for upload."""
    try:
        bssid = packet[Dot11].addr3
        if not bssid:
            return None
        ssid = get_ssid(packet)
        meta = extract_radiotap_info(packet)
        capabilities = None
        timestamp_val = None
        beacon_interval = None
        if packet.haslayer(Dot11Beacon):
            beacon = packet[Dot11Beacon]
            capabilities = str(beacon.cap) if hasattr(beacon, "cap") else None
            timestamp_val = beacon.timestamp
            beacon_interval = beacon.beacon_interval
        return {
            "ssid": ssid,
            "bssid": bssid,
            "capabilities": capabilities,
            "timestamp": timestamp_val,
            "beacon_interval": beacon_interval,
            "signal_strength": meta["signal_strength"],
            "channel": meta["channel"],
        }
    except Exception as e:
        logger.debug(f"Failed to parse beacon: {e}")
        return None


def _is_random_mac(mac_address: str) -> bool:
    """Check if the MAC has the locally-administered bit set (bit 1 of first byte)."""
    try:
        first_byte = int(mac_address.split(":")[0], 16)
        return bool(first_byte & 0x02)
    except (ValueError, IndexError):
        return False


# 对抗随机化的稳定特征抽取（IE 指纹 / 序列号 / 精细随机判定）
from src.sensor.mac_features import (
    extract_probe_features, ie_signature_hash, refine_random_mac,
    vendor_ouis_from_ies,
)


def parse_probe(packet) -> Optional[Dict]:
    """Parse a Probe Request frame into a dict for upload."""
    try:
        mac_address = packet[Dot11].addr2
        if not mac_address:
            return None
        ssid = get_ssid(packet)
        meta = extract_radiotap_info(packet)
        feats = extract_probe_features(packet)
        is_random, rand_conf = refine_random_mac(mac_address)
        return {
            "mac_address": mac_address,
            "ssid": ssid,
            "signal_strength": meta["signal_strength"],
            "channel": meta["channel"],
            "is_random_mac": is_random,
            "randomization_confidence": rand_conf,
            # 对抗随机化的稳定指纹（仅当 IE 存在时非空）
            "ie_fingerprint": ie_signature_hash(feats["ie_items"]) if feats["ie_items"] else None,
            "vendor_ouis": vendor_ouis_from_ies(feats["ie_items"]),
            "sequence_number": feats["sequence_number"],
        }
    except Exception as e:
        logger.debug(f"Failed to parse probe: {e}")
        return None


# ---------------------------------------------------------------------------
# Packet callback
# ---------------------------------------------------------------------------
def packet_handler(packet):
    """Scapy sniff callback — parse and buffer captured frames."""
    if packet.haslayer(Dot11Beacon):
        beacon = parse_beacon(packet)
        if beacon:
            with _buffer_lock:
                _beacon_buffer.append(beacon)
    if packet.haslayer(Dot11ProbeReq):
        probe = parse_probe(packet)
        if probe:
            with _buffer_lock:
                _probe_buffer.append(probe)


# ---------------------------------------------------------------------------
# API upload
# ---------------------------------------------------------------------------
def _dedup_beacons(beacons: List[Dict]) -> List[Dict]:
    """Deduplicate beacons by (ssid, bssid), keeping the latest."""
    seen = {}
    for b in beacons:
        key = (b.get("ssid"), b.get("bssid"))
        seen[key] = b
    return list(seen.values())


def _dedup_probes(probes: List[Dict]) -> List[Dict]:
    """
    按 (mac_address, ssid) 去重，保留最新。
    旧实现只按 mac 去重，会丢掉同一 MAC 探测多个 SSID 的帧，
    直接削弱下游 SSID 指纹聚类。改为 (mac, ssid) 后保留 SSID 多样性。
    """
    seen = {}
    for p in probes:
        key = (p.get("mac_address"), p.get("ssid"))
        seen[key] = p
    return list(seen.values())


def upload_data():
    """Upload buffered data to the API server."""
    global _beacon_buffer, _probe_buffer

    with _buffer_lock:
        beacons = _beacon_buffer[:]
        probes = _probe_buffer[:]
        _beacon_buffer = []
        _probe_buffer = []

    if not beacons and not probes:
        return

    beacons = _dedup_beacons(beacons)
    probes = _dedup_probes(probes)

    if beacons:
        try:
            resp = requests.post(
                f"{API_BASE_URL}/api/sensor/beacons",
                json={"beacons": beacons, "sensor_id": SENSOR_ID},
                timeout=10,
            )
            if resp.status_code == 200:
                logger.info(f"Uploaded {len(beacons)} beacons")
            else:
                logger.warning(f"Beacon upload failed: {resp.status_code}")
                with _buffer_lock:
                    _beacon_buffer.extend(beacons)
        except requests.RequestException as e:
            logger.warning(f"Beacon upload error: {e}")
            with _buffer_lock:
                _beacon_buffer.extend(beacons)

    if probes:
        try:
            resp = requests.post(
                f"{API_BASE_URL}/api/sensor/probes",
                json={"probes": probes, "sensor_id": SENSOR_ID},
                timeout=10,
            )
            if resp.status_code == 200:
                logger.info(f"Uploaded {len(probes)} probes")
            else:
                logger.warning(f"Probe upload failed: {resp.status_code}")
                with _buffer_lock:
                    _probe_buffer.extend(probes)
        except requests.RequestException as e:
            logger.warning(f"Probe upload error: {e}")
            with _buffer_lock:
                _probe_buffer.extend(probes)


def send_heartbeat():
    """向 API 上报心跳与能力/位置，供传感器管理页判定在线与三点定位。"""
    try:
        requests.post(
            f"{API_BASE_URL}/api/sensor/heartbeat",
            json={
                "sensor_id": SENSOR_ID,
                "name": SENSOR_NAME,
                "pos_x": _pos("SENSOR_POS_X"),
                "pos_y": _pos("SENSOR_POS_Y"),
                "capabilities": SENSOR_CAPABILITIES.split(","),
                "version": SENSOR_VERSION,
            },
            timeout=5,
        )
    except requests.RequestException as e:
        logger.debug(f"Heartbeat failed: {e}")


# ---------------------------------------------------------------------------
# Main loop
# ---------------------------------------------------------------------------
def main():
    logger.info(f"=== WiFi Sensor Starting (ID: {SENSOR_ID}) ===")
    logger.info(f"API: {API_BASE_URL}")
    logger.info(f"PHY: {WIFI_PHY}, Monitor: {MONITOR_IFACE}")
    logger.info(f"Channels: {CHANNELS}, Hop interval: {HOP_INTERVAL}s")
    logger.info(f"Position: ({_pos('SENSOR_POS_X')}, {_pos('SENSOR_POS_Y')})  "
                f"Capabilities: {SENSOR_CAPABILITIES}")

    if not setup_monitor_mode():
        logger.error("Failed to setup monitor mode, exiting")
        sys.exit(1)

    atexit.register(cleanup_monitor_mode)

    channel_idx = 0

    try:
        while True:
            ch = CHANNELS[channel_idx % len(CHANNELS)]
            if set_channel(ch):
                logger.debug(f"Channel → {ch}")
            channel_idx += 1

            sniff(
                iface=MONITOR_IFACE,
                prn=packet_handler,
                timeout=HOP_INTERVAL,
                store=0,
            )

            upload_data()
            send_heartbeat()

    except KeyboardInterrupt:
        logger.info("Interrupted, shutting down...")
    finally:
        upload_data()
        cleanup_monitor_mode()

    logger.info("=== WiFi Sensor Stopped ===")


if __name__ == "__main__":
    main()
