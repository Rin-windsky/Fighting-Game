import type { ClientMessage, ServerMessage } from '../shared/types.js';

export type ConnectionStatus = 'connecting' | 'waking' | 'connected' | 'reconnecting';

export interface NetCallbacks {
  onStatus: (status: ConnectionStatus) => void;
  onMessage: (msg: ServerMessage) => void;
  onPing: (ms: number) => void;
}

export class NetClient {
  private ws: WebSocket | null = null;
  private reconnectDelay = 900;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeHintTimer: ReturnType<typeof setTimeout> | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private everConnected = false;
  private inputSeq = 0;

  constructor(private callbacks: NetCallbacks) {}

  public connect(): void {
    this.clearTimers();
    this.callbacks.onStatus(this.everConnected ? 'reconnecting' : 'connecting');

    // Friendly hint for free cloud hosts waking up from cold sleep
    this.wakeHintTimer = setTimeout(() => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        this.callbacks.onStatus('waking');
      }
    }, 3200);

    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${location.host}/ws`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.clearWakeTimer();
      this.everConnected = true;
      this.reconnectDelay = 900;
      this.callbacks.onStatus('connected');
      this.startPing();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as ServerMessage;
        if (msg.type === 'pong') {
          const rtt = Math.max(1, Math.round(performance.now() - msg.t));
          this.callbacks.onPing(rtt);
          return;
        }
        this.callbacks.onMessage(msg);
      } catch {
        // ignore malformed frame
      }
    };

    ws.onclose = () => {
      this.stopPing();
      this.clearWakeTimer();
      this.ws = null;
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose handles retry
    };
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public send(msg: ClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    if (msg.type === 'input') {
      msg.seq = ++this.inputSeq;
    }
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  private startPing(): void {
    this.stopPing();
    this.send({ type: 'ping', t: performance.now() });
    this.pingInterval = setInterval(() => {
      this.send({ type: 'ping', t: performance.now() });
    }, 3000);
  }

  private stopPing(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private clearWakeTimer(): void {
    if (this.wakeHintTimer) {
      clearTimeout(this.wakeHintTimer);
      this.wakeHintTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearWakeTimer();
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(): void {
    this.callbacks.onStatus(this.everConnected ? 'reconnecting' : 'waking');
    const delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(4000, Math.floor(this.reconnectDelay * 1.4));
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }
}
