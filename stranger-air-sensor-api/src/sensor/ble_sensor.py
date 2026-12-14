#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
BLE Sensor — Scans for Bluetooth Low Energy devices in the vicinity
and uploads discovered devices to the stranger-air-sensor API.

Usage:
    python3 src/sensor/ble_sensor.py

Environment variables:
    SENSOR_API_URL       — API server base URL (default: http://localhost:48297)
    BLE_SCAN_TIMEOUT     — seconds per scan cycle (default: 10)
    BLE_SCAN_INTERVAL    — seconds between scans (default: 5)
    BLE_LOG_LEVEL        — logging level (default: INFO)
"""

import asyncio
import json
import logging
import os
import sys
import threading
import time
from typing import Dict, List, Optional

import requests

try:
    from bleak import BleakScanner
    HAS_BLEAK = True
except ImportError:
    HAS_BLEAK = False

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
API_BASE_URL = os.environ.get("SENSOR_API_URL", "http://localhost:48297")
SCAN_TIMEOUT = int(os.environ.get("BLE_SCAN_TIMEOUT", "10"))
SCAN_INTERVAL = int(os.environ.get("BLE_SCAN_INTERVAL", "5"))
LOG_LEVEL = os.environ.get("BLE_LOG_LEVEL", "INFO")
SENSOR_ID = os.environ.get("SENSOR_ID", "default")
SENSOR_NAME = os.environ.get("SENSOR_NAME")
SENSOR_CAPABILITIES = os.environ.get("SENSOR_CAPABILITIES", "ble_scan")
SENSOR_VERSION = os.environ.get("SENSOR_VERSION", "1.0.0")


def _pos(name):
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
# Device buffer (thread-safe)
# ---------------------------------------------------------------------------
_device_buffer: List[Dict] = []
_buffer_lock = threading.Lock()


# ---------------------------------------------------------------------------
# BLE scanning with bleak
# ---------------------------------------------------------------------------
async def _scan_with_bleak() -> List[Dict]:
    """使用 bleak 进行 BLE 扫描，返回设备列表。"""
    devices = []
    discovered = await BleakScanner.discover(timeout=SCAN_TIMEOUT, return_adv=True)

    for address, (device, adv_data) in discovered.items():
        name = adv_data.local_name or device.name or None
        signal = adv_data.rssi

        # Determine device type from service UUIDs
        device_type = None
        if adv_data.service_uuids:
            uuid_map = {
                "0000180f-0000-1000-8000-00805f9b34fb": "Battery",
                "0000180a-0000-1000-8000-00805f9b34fb": "Device Info",
                "0000180d-0000-1000-8000-00805f9b34fb": "Heart Rate",
                "00001810-0000-1000-8000-00805f9b34fb": "Blood Pressure",
                "00001816-0000-1000-8000-00805f9b34fb": "Cycling",
                "0000180c-0000-1000-8000-00805f9b34fb": "Running",
                "0000fe9f-0000-1000-8000-00805f9b34fb": "Fitness Tracker",
                "0000fd6f-0000-1000-8000-00805f9b34fb": "Exposure Notification",
                "0000fd3a-0000-1000-8000-00805f9b34fb": "Phone",
                "0000fe2c-0000-1000-8000-00805f9b34fb": "Earbuds",
                "0000fe27-0000-1000-8000-00805f9b34fb": "Watch",
            }
            for uuid in adv_data.service_uuids:
                uuid_lower = uuid.lower()
                if uuid_lower in uuid_map:
                    device_type = uuid_map[uuid_lower]
                    break
            if not device_type and adv_data.service_uuids:
                device_type = "BLE Device"

        devices.append({
            "mac_address": address,
            "name": name,
            "device_type": device_type,
            "signal_strength": signal,
        })

    return devices


def scan_with_hcitool() -> List[Dict]:
    """Fallback: 使用 hcitool 进行 BLE 扫描（兼容不支持 bleak 的环境）。"""
    import subprocess

    devices = []
    try:
        result = subprocess.run(
            ["sudo", "hcitool", "lescan", "--duplicates"],
            capture_output=True, text=True, timeout=SCAN_TIMEOUT,
        )
        seen = set()
        for line in result.stdout.strip().split("\n"):
            line = line.strip()
            if not line or "LE Scan" in line:
                continue
            parts = line.split(None, 1)
            if len(parts) >= 1 and ":" in parts[0]:
                mac = parts[0].upper()
                name = parts[1] if len(parts) > 1 else None
                if mac not in seen and len(mac) == 17:
                    seen.add(mac)
                    devices.append({
                        "mac_address": mac,
                        "name": name,
                        "device_type": None,
                        "signal_strength": None,
                    })
    except (subprocess.TimeoutExpired, FileNotFoundError) as e:
        logger.warning(f"hcitool scan failed: {e}")

    return devices


# ---------------------------------------------------------------------------
# API upload
# ---------------------------------------------------------------------------
def upload_data():
    """Upload buffered BLE device data to the API server."""
    global _device_buffer

    with _buffer_lock:
        devices = _device_buffer[:]
        _device_buffer = []

    if not devices:
        return

    # Deduplicate by MAC, keeping latest
    seen = {}
    for d in devices:
        seen[d["mac_address"]] = d
    devices = list(seen.values())

    try:
        resp = requests.post(
            f"{API_BASE_URL}/api/sensor/ble",
            json={"devices": devices},
            timeout=15,
        )
        if resp.status_code == 200:
            result = resp.json()
            logger.info(f"Uploaded {result.get('processed', 0)} BLE devices ({result.get('new', 0)} new)")
        else:
            logger.warning(f"BLE upload failed: {resp.status_code}")
            with _buffer_lock:
                _device_buffer.extend(devices)
    except requests.RequestException as e:
        logger.warning(f"BLE upload error: {e}")
        with _buffer_lock:
            _device_buffer.extend(devices)


# ---------------------------------------------------------------------------
# Main loop
# ---------------------------------------------------------------------------
def main():
    logger.info("=== BLE Sensor Starting ===")
    logger.info(f"API: {API_BASE_URL}")
    logger.info(f"Scan timeout: {SCAN_TIMEOUT}s, interval: {SCAN_INTERVAL}s")

    if not HAS_BLEAK:
        logger.warning("bleak not installed, falling back to hcitool")

    try:
        while True:
            devices = []

            if HAS_BLEAK:
                try:
                    devices = asyncio.run(_scan_with_bleak())
                except Exception as e:
                    logger.error(f"bleak scan error: {e}")
            else:
                devices = scan_with_hcitool()

            if devices:
                with _buffer_lock:
                    _device_buffer.extend(devices)
                logger.debug(f"Buffered {len(devices)} BLE devices")
            else:
                logger.debug("No BLE devices found this scan")

            upload_data()

            time.sleep(SCAN_INTERVAL)

    except KeyboardInterrupt:
        logger.info("Interrupted, shutting down...")
    finally:
        upload_data()

    logger.info("=== BLE Sensor Stopped ===")


if __name__ == "__main__":
    main()
