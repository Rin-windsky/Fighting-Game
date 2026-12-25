import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createFightServer, type FightServerHandle } from '../src/server/index.js';
import { InputBit, type ServerMessage } from '../src/shared/types.js';

class TestClient {
  public ws: WebSocket;
  public messages: ServerMessage[] = [];
  private waiters: Array<{
    pred: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as ServerMessage;
      this.messages.push(msg);
      for (let i = this.waiters.length - 1; i >= 0; i--) {
        const w = this.waiters[i];
        if (w.pred(msg)) {
          clearTimeout(w.timer);
          this.waiters.splice(i, 1);
          w.resolve(msg);
        }
      }
    });
  }

  public async open(): Promise<void> {
    if (this.ws.readyState === WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  public send(data: unknown): void {
    this.ws.send(JSON.stringify(data));
  }

  public waitFor<T extends ServerMessage>(
    pred: (m: ServerMessage) => m is T,
    timeoutMs?: number,
  ): Promise<T>;
  public waitFor(
    pred: (m: ServerMessage) => boolean,
    timeoutMs?: number,
  ): Promise<ServerMessage>;
  public waitFor(
    pred: (m: ServerMessage) => boolean,
    timeoutMs = 3000,
  ): Promise<ServerMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Timed out waiting for WS message'));
      }, timeoutMs);
      this.waiters.push({ pred, resolve, reject, timer });
    });
  }

  public close(): void {
    this.ws.close();
  }
}

describe('FightServer HTTP + WebSocket integration', () => {
  let handle: FightServerHandle;
  let wsUrl: string;

  beforeEach(async () => {
    handle = await createFightServer({ port: 0, host: '127.0.0.1' });
    wsUrl = `ws://127.0.0.1:${handle.port}/ws`;
  });

  afterEach(async () => {
    await handle.close();
  });

  it('serves /health endpoint with room count', async () => {
    const res = await fetch(`http://127.0.0.1:${handle.port}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; rooms: number };
    expect(body.ok).toBe(true);
    expect(body.rooms).toBe(0);
  });

  it('creates room, joins via room code, starts match, syncs inputs, and supports reconnect', async () => {
    const c1 = new TestClient(wsUrl);
    const c2 = new TestClient(wsUrl);
    await Promise.all([c1.open(), c2.open()]);

    // 1. P1 creates room
    const p1CreatedPromise = c1.waitFor(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> => m.type === 'room_state',
    );
    c1.send({ type: 'create_room', charId: 'qingying' });
    const p1Room = (await p1CreatedPromise).room;
    expect(p1Room.code).toMatch(/^\d{4,5}$/);
    expect(p1Room.yourSlot).toBe(0);
    expect(handle.roomManager.getRoomCount()).toBe(1);

    // 2. P2 joins room
    const p2JoinedPromise = c2.waitFor(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> =>
        m.type === 'room_state' && m.room.players[1] !== null,
    );
    c2.send({ type: 'join_room', code: p1Room.code, charId: 'jinxuan' });
    const p2Room = (await p2JoinedPromise).room;
    expect(p2Room.yourSlot).toBe(1);
    expect(p2Room.players[0]?.charId).toBe('qingying');
    expect(p2Room.players[1]?.charId).toBe('jinxuan');

    // 3. Reject 3rd player joining full room
    const c3 = new TestClient(wsUrl);
    await c3.open();
    const fullErrPromise = c3.waitFor(
      (m): m is Extract<ServerMessage, { type: 'error' }> => m.type === 'error',
    );
    c3.send({ type: 'join_room', code: p1Room.code });
    const fullErr = await fullErrPromise;
    expect(fullErr.code).toBe('ROOM_FULL');
    c3.close();

    // 4. Both players ready -> match starts & snapshots flow
    const playingPromise = c1.waitFor(
      (m): m is Extract<ServerMessage, { type: 'room_state' }> =>
        m.type === 'room_state' && m.room.phase === 'playing',
    );
    const snapPromise = c2.waitFor(
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> => m.type === 'snapshot',
    );
    c1.send({ type: 'set_ready', ready: true });
    c2.send({ type: 'set_ready', ready: true });

    await playingPromise;
    const firstSnap = (await snapPromise).snapshot;
    expect(firstSnap.round).toBe(1);
    expect(firstSnap.fighters[0].hp).toBe(100);

    // 5. P2 disconnects briefly and reconnects with saved token
    const oppOffPromise = c1.waitFor(
      (m): m is Extract<ServerMessage, { type: 'opponent_status' }> =>
        m.type === 'opponent_status' && m.connected === false,
    );
    c2.close();
    await oppOffPromise;

    const c2Re = new TestClient(wsUrl);
    await c2Re.open();
    const oppBackPromise = c1.waitFor(
      (m): m is Extract<ServerMessage, { type: 'opponent_status' }> =>
        m.type === 'opponent_status' && m.connected === true,
    );
    const reSnapPromise = c2Re.waitFor(
      (m): m is Extract<ServerMessage, { type: 'snapshot' }> => m.type === 'snapshot',
    );
    c2Re.send({
      type: 'join_room',
      code: p1Room.code,
      token: p2Room.token,
    });

    await oppBackPromise;
    const reSnap = (await reSnapPromise).snapshot;
    expect(reSnap.fighters[1].slot).toBe(1);

    // Send input after reconnect
    c2Re.send({ type: 'input', mask: InputBit.LEFT });
    const nextSnap = (
      await c2Re.waitFor(
        (m): m is Extract<ServerMessage, { type: 'snapshot' }> =>
          m.type === 'snapshot' && m.snapshot.tick > reSnap.tick,
      )
    ).snapshot;
    expect(nextSnap.tick).toBeGreaterThan(reSnap.tick);

    c1.close();
    c2Re.close();
  });
});
