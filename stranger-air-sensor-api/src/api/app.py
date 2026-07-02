#!/usr/bin/env python3
# -*- coding: utf-8 -*-
from flask import Flask
from flask_cors import CORS
from flask_socketio import SocketIO

from src.api.alert_routes import register_alert_routes
from src.api.ble_routes import register_ble_routes
from src.api.cellular_routes import register_cellular_routes
from src.api.routes import register_routes
from src.api.sensor_mgmt_routes import register_sensor_mgmt_routes
from src.api.sensor_routes import register_sensor_routes
from src.api.ws import register_socketio

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

register_routes(app)
register_sensor_routes(app)
register_ble_routes(app)
register_cellular_routes(app)
register_sensor_mgmt_routes(app)
register_alert_routes(app)
register_socketio(socketio)

if __name__ == '__main__':
    socketio.run(app, debug=True, host='0.0.0.0', port=48297, allow_unsafe_werkzeug=True)
