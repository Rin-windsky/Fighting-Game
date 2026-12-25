import { randomBytes } from 'node:crypto';
import type { WebSocket } from 'ws';
import { isValidCharacterId } from '../shared/characters.js';
import { GameEngine } from '../shared/engine.js';
import {
  TICK_RATE,
  type CharacterId,
  type ClientMessage,
  type MatchPhase,
  type PlayerSlot,
  type RoomPhase,
  type RoomPlayerInfo,
  type RoomStatePayload,
  type ServerMessage,
} from '../shared/types.js';

const RECONNECT_GRACE_MS = 15_000;
const ROOM_IDLE_TTL_MS = 15 * 60_000;
const STEP_MS = 1000 / TICK_RATE;

interface RoomPlayer {
  slot: PlayerSlot;
  token: string;
  ws: WebSocket | null;
  connected: boolean;
  charId: CharacterId;
  ready: boolean;
  rematch: boolean;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
}

interface Room {
  code: string;
  phase: RoomPhase;
  players: [RoomPlayer | null, RoomPlayer | null];
  engine: GameEngine | null;
  loopTimer: ReturnType<typeof setInterval> | null;
  lastStepTime: number;
  accumulatorMs: number;
  broadcastCounter: number;
  lastMatchPhase: MatchPhase | null;
  lastActivityAt: number;
}

interface SocketMeta {
  roomCode: string | null;
  slot: PlayerSlot | null;
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  private socketMeta = new WeakMap<WebSocket, SocketMeta>();
  private cleanupInterval: ReturnType<typeof setInterval>;

  constructor() {
    this.cleanupInterval = setInterval(() => this.cleanupIdleRooms(), 60_000);
    this.cleanupInterval.unref?.();
  }

  public getRoomCount(): number {
    return this.rooms.size;
  }

  public handleConnection(ws: WebSocket): void {
    this.socketMeta.set(ws, { roomCode: null, slot: null });

    ws.on('message', (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        this.send(ws, { type: 'error', message: '消息格式无效' });
        return;
      }
      this.handleMessage(ws, msg);
    });

    ws.on('close', () => {
      this.handleDisconnect(ws);
    });
  }

  private handleMessage(ws: WebSocket, msg: ClientMessage): void {
    if (!msg || typeof msg.type !== 'string') return;

    switch (msg.type) {
      case 'ping':
        this.send(ws, { type: 'pong', t: msg.t });
        return;
      case 'create_room':
        this.createRoom(ws, isValidCharacterId(msg.charId) ? msg.charId : 'qingying');
        return;
      case 'join_room':
        this.joinRoom(
          ws,
          typeof msg.code === 'string' ? msg.code.trim() : '',
          isValidCharacterId(msg.charId) ? msg.charId : undefined,
          typeof msg.token === 'string' ? msg.token : undefined,
        );
        return;
      case 'select_char':
        if (isValidCharacterId(msg.charId)) {
          this.selectChar(ws, msg.charId);
        }
        return;
      case 'set_ready':
        this.setReady(ws, Boolean(msg.ready));
        return;
      case 'input':
        if (typeof msg.mask === 'number') {
          this.handleInput(ws, msg.mask);
        }
        return;
      case 'rematch':
        this.handleRematch(ws);
        return;
      case 'leave_room':
        this.leaveRoom(ws);
        return;
    }
  }

  private createRoom(ws: WebSocket, charId: CharacterId): void {
    this.leaveRoom(ws);

    const code = this.generateRoomCode();
    const token = this.generateToken();
    const player: RoomPlayer = {
      slot: 0,
      token,
      ws,
      connected: true,
      charId,
      ready: false,
      rematch: false,
      disconnectTimer: null,
    };

    const room: Room = {
      code,
      phase: 'waiting',
      players: [player, null],
      engine: null,
      loopTimer: null,
      lastStepTime: 0,
      accumulatorMs: 0,
      broadcastCounter: 0,
      lastMatchPhase: null,
      lastActivityAt: Date.now(),
    };

    this.rooms.set(code, room);
    this.socketMeta.set(ws, { roomCode: code, slot: 0 });
    this.broadcastRoomState(room);
  }

  private joinRoom(
    ws: WebSocket,
    code: string,
    charId?: CharacterId,
    token?: string,
  ): void {
    const room = this.rooms.get(code);
    if (!room) {
      this.send(ws, {
        type: 'error',
        code: 'ROOM_NOT_FOUND',
        message: '房间不存在或已关闭，请确认房间号',
      });
      return;
    }

    room.lastActivityAt = Date.now();

    // Reconnect check via token
    if (token) {
      for (const p of room.players) {
        if (p && p.token === token) {
          if (p.disconnectTimer) {
            clearTimeout(p.disconnectTimer);
            p.disconnectTimer = null;
          }
          if (p.ws && p.ws !== ws) {
            this.socketMeta.set(p.ws, { roomCode: null, slot: null });
            try {
              p.ws.close(1000, 'Reconnected elsewhere');
            } catch {
              // ignore
            }
          }
          p.ws = ws;
          p.connected = true;
          this.socketMeta.set(ws, { roomCode: code, slot: p.slot });
          this.broadcastRoomState(room);
          this.notifyOpponentStatus(room, p.slot, true);
          if (room.engine) {
            this.send(ws, {
              type: 'snapshot',
              snapshot: room.engine.getSnapshot(false),
            });
          }
          return;
        }
      }
    }

    // Leave any previous room this socket was in
    this.leaveRoom(ws);

    // Find open slot
    const openSlot: PlayerSlot | null =
      room.players[0] === null ? 0 : room.players[1] === null ? 1 : null;

    if (openSlot === null) {
      this.send(ws, {
        type: 'error',
        code: 'ROOM_FULL',
        message: '该房间已满（2/2 人）',
      });
      return;
    }

    if (room.phase === 'playing') {
      this.send(ws, {
        type: 'error',
        code: 'MATCH_IN_PROGRESS',
        message: '该房间正在对战中，无法加入',
      });
      return;
    }

    const defaultChar: CharacterId =
      charId ?? (openSlot === 1 ? 'jinxuan' : 'qingying');
    const newPlayer: RoomPlayer = {
      slot: openSlot,
      token: this.generateToken(),
      ws,
      connected: true,
      charId: defaultChar,
      ready: false,
      rematch: false,
      disconnectTimer: null,
    };

    room.players[openSlot] = newPlayer;
    this.socketMeta.set(ws, { roomCode: code, slot: openSlot });
    this.broadcastRoomState(room);
  }

  private selectChar(ws: WebSocket, charId: CharacterId): void {
    const ctx = this.getPlayerContext(ws);
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase === 'playing') return;

    player.charId = charId;
    room.lastActivityAt = Date.now();
    this.broadcastRoomState(room);
  }

  private setReady(ws: WebSocket, ready: boolean): void {
    const ctx = this.getPlayerContext(ws);
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'waiting') return;

    player.ready = ready;
    room.lastActivityAt = Date.now();
    this.broadcastRoomState(room);

    const p0 = room.players[0];
    const p1 = room.players[1];
    if (p0 && p1 && p0.connected && p1.connected && p0.ready && p1.ready) {
      this.startMatch(room);
    }
  }

  private handleRematch(ws: WebSocket): void {
    const ctx = this.getPlayerContext(ws);
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'finished') return;

    player.rematch = true;
    room.lastActivityAt = Date.now();
    this.broadcastRoomState(room);

    const p0 = room.players[0];
    const p1 = room.players[1];
    if (p0 && p1 && p0.connected && p1.connected && p0.rematch && p1.rematch) {
      this.startMatch(room);
    }
  }

  private handleInput(ws: WebSocket, mask: number): void {
    const ctx = this.getPlayerContext(ws);
    if (!ctx) return;
    const { room, player } = ctx;
    if (room.phase !== 'playing' || !room.engine) return;

    room.lastActivityAt = Date.now();
    room.engine.setInput(player.slot, mask);
  }

  private startMatch(room: Room): void {
    const p0 = room.players[0];
    const p1 = room.players[1];
    if (!p0 || !p1) return;

    this.stopRoomLoop(room);
    room.phase = 'playing';
    p0.ready = false;
    p1.ready = false;
    p0.rematch = false;
    p1.rematch = false;
    room.lastActivityAt = Date.now();

    room.engine = new GameEngine(p0.charId, p1.charId);
    room.lastStepTime = performance.now();
    room.accumulatorMs = 0;
    room.broadcastCounter = 0;
    room.lastMatchPhase = room.engine.getPhase();

    this.broadcastRoomState(room);
    this.broadcastSnapshot(room, room.engine.getSnapshot(true));

    room.loopTimer = setInterval(() => this.tickRoom(room), 16);
  }

  private tickRoom(room: Room): void {
    if (room.phase !== 'playing' || !room.engine) {
      this.stopRoomLoop(room);
      return;
    }

    const now = performance.now();
    const elapsed = Math.min(100, now - room.lastStepTime);
    room.lastStepTime = now;
    room.accumulatorMs += elapsed;

    let stepped = false;
    let phaseChanged = false;
    while (room.accumulatorMs >= STEP_MS) {
      room.engine.step();
      room.accumulatorMs -= STEP_MS;
      stepped = true;
      room.broadcastCounter++;

      const currentPhase = room.engine.getPhase();
      if (currentPhase !== room.lastMatchPhase) {
        room.lastMatchPhase = currentPhase;
        phaseChanged = true;
      }

      if (currentPhase === 'match_over') {
        break;
      }
    }

    if (!stepped) return;

    const preview = room.engine.getSnapshot(false);
    const hasEvents = preview.events.length > 0;
    const isOver = preview.phase === 'match_over';

    if (room.broadcastCounter >= 2 || hasEvents || phaseChanged || isOver) {
      room.broadcastCounter = 0;
      const snap = room.engine.getSnapshot(true);
      this.broadcastSnapshot(room, snap);

      if (isOver) {
        this.stopRoomLoop(room);
        room.phase = 'finished';
        room.lastActivityAt = Date.now();
        this.broadcastRoomState(room);
      }
    }
  }

  private leaveRoom(ws: WebSocket): void {
    const meta = this.socketMeta.get(ws);
    if (!meta || !meta.roomCode || meta.slot === null) return;

    const room = this.rooms.get(meta.roomCode);
    this.socketMeta.set(ws, { roomCode: null, slot: null });
    if (!room) return;

    const player = room.players[meta.slot];
    if (!player || player.ws !== ws) return;

    if (player.disconnectTimer) {
      clearTimeout(player.disconnectTimer);
      player.disconnectTimer = null;
    }

    room.players[meta.slot] = null;
    this.stopRoomLoop(room);
    room.engine = null;
    room.phase = 'waiting';

    const remaining = room.players[0] ?? room.players[1];
    if (!remaining) {
      this.rooms.delete(room.code);
      return;
    }

    remaining.ready = false;
    remaining.rematch = false;
    this.broadcastRoomState(room);
    this.notifyOpponentStatus(room, meta.slot, false);
  }

  private handleDisconnect(ws: WebSocket): void {
    const meta = this.socketMeta.get(ws);
    if (!meta || !meta.roomCode || meta.slot === null) return;

    const room = this.rooms.get(meta.roomCode);
    this.socketMeta.set(ws, { roomCode: null, slot: null });
    if (!room) return;

    const player = room.players[meta.slot];
    if (!player || player.ws !== ws) return;

    player.ws = null;
    player.connected = false;
    if (room.engine) {
      room.engine.setInput(player.slot, 0);
    }

    this.broadcastRoomState(room);
    this.notifyOpponentStatus(room, player.slot, false);

    // Grace period so mobile users switching apps briefly can reconnect
    player.disconnectTimer = setTimeout(() => {
      if (player.connected) return;
      room.players[player.slot] = null;

      const otherSlot: PlayerSlot = player.slot === 0 ? 1 : 0;
      const other = room.players[otherSlot];

      if (!other || !other.connected) {
        this.destroyRoom(room);
        return;
      }

      if (room.phase === 'playing') {
        this.stopRoomLoop(room);
        room.engine = null;
        room.phase = 'waiting';
        other.ready = false;
        other.rematch = false;
        if (other.ws) {
          this.send(other.ws, {
            type: 'error',
            code: 'OPPONENT_LEFT',
            message: '对手断线超时，已返回房间等待重新加入',
          });
        }
      } else {
        other.ready = false;
        other.rematch = false;
      }

      this.broadcastRoomState(room);
    }, RECONNECT_GRACE_MS);
    player.disconnectTimer.unref?.();
  }

  private getPlayerContext(
    ws: WebSocket,
  ): { room: Room; player: RoomPlayer } | null {
    const meta = this.socketMeta.get(ws);
    if (!meta || !meta.roomCode || meta.slot === null) return null;
    const room = this.rooms.get(meta.roomCode);
    if (!room) return null;
    const player = room.players[meta.slot];
    if (!player || player.ws !== ws) return null;
    return { room, player };
  }

  private broadcastRoomState(room: Room): void {
    const toInfo = (p: RoomPlayer | null): RoomPlayerInfo | null =>
      p
        ? {
            slot: p.slot,
            connected: p.connected,
            charId: p.charId,
            ready: p.ready,
            rematch: p.rematch,
          }
        : null;

    const playersInfo: [RoomPlayerInfo | null, RoomPlayerInfo | null] = [
      toInfo(room.players[0]),
      toInfo(room.players[1]),
    ];

    for (const p of room.players) {
      if (p && p.connected && p.ws) {
        const payload: RoomStatePayload = {
          code: room.code,
          phase: room.phase,
          yourSlot: p.slot,
          token: p.token,
          players: playersInfo,
        };
        this.send(p.ws, { type: 'room_state', room: payload });
      }
    }
  }

  private broadcastSnapshot(room: Room, snapshot: ReturnType<GameEngine['getSnapshot']>): void {
    const payload = JSON.stringify({ type: 'snapshot', snapshot } satisfies ServerMessage);
    for (const p of room.players) {
      if (p && p.connected && p.ws && p.ws.readyState === 1) {
        p.ws.send(payload);
      }
    }
  }

  private notifyOpponentStatus(
    room: Room,
    changedSlot: PlayerSlot,
    connected: boolean,
  ): void {
    const other = room.players[changedSlot === 0 ? 1 : 0];
    if (other && other.connected && other.ws) {
      this.send(other.ws, { type: 'opponent_status', connected });
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    if (ws.readyState === 1) {
      ws.send(JSON.stringify(msg));
    }
  }

  private stopRoomLoop(room: Room): void {
    if (room.loopTimer) {
      clearInterval(room.loopTimer);
      room.loopTimer = null;
    }
  }

  private destroyRoom(room: Room): void {
    this.stopRoomLoop(room);
    for (const p of room.players) {
      if (p?.disconnectTimer) {
        clearTimeout(p.disconnectTimer);
        p.disconnectTimer = null;
      }
    }
    this.rooms.delete(room.code);
  }

  private cleanupIdleRooms(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      const anyConnected = room.players.some((p) => p?.connected);
      const anyPending = room.players.some((p) => p?.disconnectTimer !== null);
      if (
        (!anyConnected && !anyPending) ||
        now - room.lastActivityAt > ROOM_IDLE_TTL_MS
      ) {
        this.destroyRoom(room);
      }
    }
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 50; attempt++) {
      const num = 1000 + Math.floor(Math.random() * 9000);
      const code = String(num);
      if (!this.rooms.has(code)) return code;
    }
    return String(10000 + Math.floor(Math.random() * 90000));
  }

  private generateToken(): string {
    return randomBytes(12).toString('hex');
  }

  public dispose(): void {
    clearInterval(this.cleanupInterval);
    for (const room of this.rooms.values()) {
      this.destroyRoom(room);
    }
  }
}
