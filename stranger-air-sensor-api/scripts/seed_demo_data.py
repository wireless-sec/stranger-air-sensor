#!/usr/bin/env python3
"""插入模拟数据，让前端仪表盘有内容展示"""
import random
import sys
from datetime import datetime, timedelta

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from src.config import DATABASE_URL
from src.models import BeaconPackage, Device, DeviceWifi, Wifi

MAC_PREFIXES = [
    ("AA:BB:CC", "iPhone"),
    ("DD:EE:FF", "Samsung Galaxy"),
    ("11:22:33", "Huawei Mate"),
    ("44:55:66", "Xiaomi Redmi"),
    ("77:88:99", "OPPO Reno"),
    ("AB:CD:EF", "MacBook Pro"),
    ("12:34:56", "iPad Air"),
    ("78:9A:BC", "Dell Laptop"),
    ("DE:F0:12", "Nintendo Switch"),
    ("34:56:78", "Smart TV Samsung"),
    ("9A:BC:DE", "Echo Dot Alexa"),
    ("F0:12:34", "Pixel 7"),
    ("56:78:9A", "OnePlus 11"),
    ("BC:DE:F0", "ThinkPad X1"),
    ("CD:EF:01", "Raspberry Pi"),
    ("EF:01:23", "ESP32-C3 Sensor"),
    ("01:23:45", "Sony WH-1000XM5"),
    ("23:45:67", "Galaxy Watch 5"),
    ("45:67:89", "AirPods Pro"),
    ("67:89:AB", "Philips Hue Bridge"),
]

SSID_DATA = [
    ("StarBucks_Free", "ESS WPA2-PSK CCMP"),
    ("ChinaNet-A8F2", "ESS WPA2-PSK TKIP CCMP"),
    ("TP-LINK_5G_Home", "ESS WPA2-PSK CCMP"),
    ("MiWiFi-Office", "ESS WPA-PSK TKIP CCMP"),
    ("HUAWEI-B2E6", "ESS WPA2-PSK CCMP"),
    ("Airport_WiFi", "ESS OPEN"),
    ("Hotel_Lounge_5G", "ESS WPA2-PSK CCMP"),
    ("Uni_Campus_NET", "ESS WPA-EAP"),
    ("CoffeeShop_Guest", "ESS OPEN"),
    ("Home_2.4G", "ESS WPA2-PSK TKIP"),
    ("Office_Private", "ESS WPA2-PSK CCMP WPS"),
    ("Neighbor_WiFi_5G", "ESS WPA-PSK CCMP"),
    ("SmartHome_Hub", "ESS WPA2-PSK CCMP"),
    ("Lab_Test_Network", "ESS WPA2-EAP CCMP"),
    ("Public_Library_Free", "ESS OPEN"),
    ("Mall_Free_WiFi", "ESS OPEN"),
    ("Gym_Connect", "ESS WPA2-PSK CCMP"),
    ("Parking_Lot_5G", "ESS WPA-PSK"),
    ("Rooftop_Bar_WiFi", "ESS OPEN"),
    ("Metro_Station_NET", "ESS WPA-EAP"),
]


def random_mac(prefix: str) -> str:
    suffix = ":".join(f"{random.randint(0, 255):02X}" for _ in range(3))
    return f"{prefix}:{suffix}"


def main():
    engine = create_engine(DATABASE_URL)
    now = datetime.now()

    with Session(engine) as session:
        # Clear existing data
        for table in [DeviceWifi, BeaconPackage, Wifi, Device]:
            session.query(table).delete()
        session.commit()

        # Insert devices (30 unique MACs)
        devices = []
        for i in range(30):
            prefix, _ = MAC_PREFIXES[i % len(MAC_PREFIXES)]
            mac = random_mac(prefix)
            first_seen = now - timedelta(days=random.randint(1, 30), hours=random.randint(0, 23))
            d = Device(mac_address=mac, create_time=first_seen, update_time=now - timedelta(minutes=random.randint(0, 120)))
            session.add(d)
            devices.append(d)
        session.flush()

        # Insert wifis (20 SSIDs)
        wifis = []
        for ssid, caps in SSID_DATA:
            last_active = now - timedelta(minutes=random.randint(0, 60))
            w = Wifi(ssid=ssid, last_active_time=last_active, create_time=now - timedelta(days=random.randint(1, 14)), update_time=last_active)
            session.add(w)
            wifis.append(w)
        session.flush()

        # Insert associations (each device connects to 1-3 wifis)
        associations = []
        for d in devices:
            connected_count = random.randint(1, 3)
            chosen = random.sample(wifis, connected_count)
            for w in chosen:
                a = DeviceWifi(device_id=d.id, wifi_id=w.id, create_time=now - timedelta(hours=random.randint(1, 48)))
                session.add(a)
                associations.append(a)
        session.flush()

        # Insert beacon packages (500 entries, real-time feel)
        beacons = []
        for i in range(500):
            ssid, caps = random.choice(SSID_DATA)
            bssid = random_mac(random.choice([p for p, _ in MAC_PREFIXES[:8]]))
            ts_offset = random.randint(0, 3600)
            bp = BeaconPackage(
                ssid=ssid,
                bssid=bssid,
                capabilities=caps,
                timestamp=int((now - timedelta(seconds=ts_offset)).timestamp() * 1000),
                beacon_interval=random.choice([100, 200, 500, 1000]),
                create_time=now - timedelta(seconds=ts_offset),
                update_time=now - timedelta(seconds=ts_offset),
            )
            session.add(bp)
            beacons.append(bp)
        session.commit()

        print(f"Inserted: {len(devices)} devices, {len(wifis)} wifis, {len(associations)} associations, {len(beacons)} beacon packages")


if __name__ == "__main__":
    main()