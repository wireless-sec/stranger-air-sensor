import { useEffect, useRef, useCallback, useState } from 'react';
import { io, Socket } from 'socket.io-client';

const WS_URL = import.meta.env.VITE_WS_URL || `${window.location.protocol}//${window.location.host}`;

interface WsMessage {
  channel: string;
  data: unknown;
}

export function useWebSocket(channels: string[] = ['beacons', 'devices']) {
  const socketRef = useRef<Socket | null>(null);
  const [messages, setMessages] = useState<WsMessage[]>([]);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const socket = io(WS_URL, { transports: ['websocket'] });
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      socket.emit('subscribe', { channels });
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));

    channels.forEach((ch) => {
      socket.on(`ws:${ch}`, (data: unknown) => {
        setMessages((prev) => [...prev.slice(-99), { channel: ch, data }]);
      });
    });

    return () => { socket.disconnect(); };
  }, [channels.join(',')]);

  const clear = useCallback(() => setMessages([]), []);

  return { messages, connected, clear };
}
