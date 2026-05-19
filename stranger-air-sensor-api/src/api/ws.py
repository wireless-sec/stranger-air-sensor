# stranger-air-sensor-api/src/api/ws.py
import redis

from src.config import REDIS_URL


def register_socketio(socketio):
    @socketio.on('connect')
    def handle_connect():
        pass

    @socketio.on('disconnect')
    def handle_disconnect():
        pass

    @socketio.on('subscribe')
    def handle_subscribe(data):
        channels = data.get('channels', ['beacons', 'devices'])
        redis_client = redis.from_url(REDIS_URL)
        pubsub = redis_client.pubsub()
        pubsub.subscribe(*channels)

        def redis_listener():
            for message in pubsub.listen():
                if message['type'] == 'message':
                    channel = message['channel']
                    if isinstance(channel, bytes):
                        channel = channel.decode()
                    payload = message['data']
                    if isinstance(payload, bytes):
                        payload = payload.decode()
                    socketio.emit(f'ws:{channel}', payload)

        socketio.start_background_task(redis_listener)
