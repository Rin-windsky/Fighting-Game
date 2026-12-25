import { describe, expect, it } from 'vitest';
import { GameEngine } from '../src/shared/engine.js';
import {
  GROUND_Y,
  InputBit,
  ROUND_FRAMES,
  STAGE_LEFT,
  STAGE_RIGHT,
} from '../src/shared/types.js';

function skipCountdown(engine: GameEngine): void {
  for (let i = 0; i < 160; i++) {
    if (engine.getPhase() === 'fighting') break;
    engine.step();
  }
  expect(engine.getPhase()).toBe('fighting');
}

function advance(engine: GameEngine, ticks: number): void {
  for (let i = 0; i < ticks; i++) {
    engine.step();
  }
}

function walkClose(engine: GameEngine, maxTicks = 120): void {
  engine.setInput(0, InputBit.RIGHT);
  engine.setInput(1, InputBit.LEFT);
  for (let i = 0; i < maxTicks; i++) {
    engine.step();
    const s = engine.getSnapshot(false);
    if (Math.abs(s.fighters[1].x - s.fighters[0].x) <= 72) break;
  }
  engine.setInput(0, 0);
  engine.setInput(1, 0);
}

describe('GameEngine core combat rules', () => {
  it('moves fighters within stage boundaries and supports jumping', () => {
    const engine = new GameEngine('qingying', 'jinxuan');
    skipCountdown(engine);

    // Move P0 to left edge and verify clamp
    engine.setInput(0, InputBit.LEFT);
    advance(engine, 120);
    let snap = engine.getSnapshot(true);
    expect(snap.fighters[0].x).toBe(STAGE_LEFT);

    // Move P1 to right edge and verify clamp
    engine.setInput(1, InputBit.RIGHT);
    advance(engine, 120);
    snap = engine.getSnapshot(true);
    expect(snap.fighters[1].x).toBe(STAGE_RIGHT);

    // Jump and land
    engine.setInput(0, InputBit.JUMP);
    engine.step();
    engine.setInput(0, 0);
    advance(engine, 8);
    snap = engine.getSnapshot(true);
    expect(snap.fighters[0].y).toBeLessThan(GROUND_Y);
    expect(snap.fighters[0].grounded).toBe(false);

    advance(engine, 80);
    snap = engine.getSnapshot(true);
    expect(snap.fighters[0].y).toBe(GROUND_Y);
    expect(snap.fighters[0].grounded).toBe(true);
  });

  it('deals melee damage, builds energy, and reduces damage by ~80% when blocking', () => {
    const engine = new GameEngine('qingying', 'jinxuan');
    skipCountdown(engine);
    walkClose(engine);

    // Unblocked attack from P0
    engine.setInput(0, InputBit.ATTACK);
    engine.step();
    engine.setInput(0, 0);
    advance(engine, 15);
    const snapHit = engine.getSnapshot(true);
    expect(snapHit.fighters[1].hp).toBe(91); // 100 - 9
    expect(snapHit.fighters[0].energy).toBeGreaterThan(0);
    expect(snapHit.fighters[1].energy).toBeGreaterThan(0);

    // Wait recovery & walk back close, then P1 holds BLOCK
    advance(engine, 25);
    walkClose(engine);
    const hpBeforeBlock = engine.getSnapshot(false).fighters[1].hp;

    engine.setInput(1, InputBit.BLOCK);
    advance(engine, 3);
    engine.setInput(0, InputBit.ATTACK);
    engine.step();
    engine.setInput(0, 0);
    advance(engine, 16);

    const snapBlock = engine.getSnapshot(true);
    const dmgTaken = hpBeforeBlock - snapBlock.fighters[1].hp;
    expect(dmgTaken).toBeGreaterThanOrEqual(1);
    expect(dmgTaken).toBeLessThanOrEqual(3); // ~80% reduction
    expect(snapBlock.events.some((e) => e.type === 'hit' && e.blocked)).toBe(true);
  });

  it('grants dodge invulnerability and respects dodge cooldown', () => {
    const engine = new GameEngine('qingying', 'jinxuan');
    skipCountdown(engine);
    walkClose(engine);

    // P1 dodges right as P0 attacks
    engine.setInput(1, InputBit.DODGE);
    engine.setInput(0, InputBit.ATTACK);
    engine.step();
    engine.setInput(0, 0);
    engine.setInput(1, 0);
    advance(engine, 12);

    const snap = engine.getSnapshot(true);
    expect(snap.fighters[1].hp).toBe(100);
    expect(snap.fighters[1].dodgeCd).toBeGreaterThan(100);
  });

  it('fires Jinxuan lightning projectile skill and hits opponent', () => {
    const engine = new GameEngine('qingying', 'jinxuan');
    skipCountdown(engine);

    engine.setInput(1, InputBit.SKILL);
    engine.step();
    engine.setInput(1, 0);
    advance(engine, 10);

    const midSnap = engine.getSnapshot(false);
    expect(midSnap.projectiles.length).toBe(1);
    expect(midSnap.fighters[1].skillCd).toBeGreaterThan(200);

    advance(engine, 45);
    const afterSnap = engine.getSnapshot(true);
    expect(afterSnap.fighters[0].hp).toBe(83); // 100 - 17
    expect(afterSnap.projectiles.length).toBe(0);
  });

  it('triggers ultimate at 100 energy and completes BO3 match on 2 round wins', () => {
    const engine = new GameEngine('qingying', 'jinxuan');
    skipCountdown(engine);

    // Repeatedly attack and use skill/ult until P0 wins 2 rounds
    let ultUsed = false;
    for (let step = 0; step < 3000; step++) {
      const snap = engine.getSnapshot(false);
      if (snap.phase === 'match_over') break;

      if (snap.phase === 'fighting') {
        const dist = snap.fighters[1].x - snap.fighters[0].x;
        if (snap.fighters[0].energy >= 100 && Math.abs(dist) < 200) {
          ultUsed = true;
          engine.setInput(0, step % 2 === 0 ? InputBit.ULT : 0);
        } else if (Math.abs(dist) > 78) {
          engine.setInput(0, dist > 0 ? InputBit.RIGHT : InputBit.LEFT);
        } else if (snap.fighters[0].skillCd === 0) {
          engine.setInput(0, step % 2 === 0 ? InputBit.SKILL : 0);
        } else {
          engine.setInput(0, step % 2 === 0 ? InputBit.ATTACK : 0);
        }
      } else {
        engine.setInput(0, 0);
      }

      engine.step();
    }

    const finalSnap = engine.getSnapshot(true);
    expect(ultUsed).toBe(true);
    expect(finalSnap.phase).toBe('match_over');
    expect(finalSnap.matchWinner).toBe(0);
    expect(finalSnap.fighters[0].wins).toBe(2);
  });

  it('resolves round by higher HP on timeout', () => {
    const engine = new GameEngine('qingying', 'jinxuan');
    skipCountdown(engine);
    walkClose(engine);

    // P0 lands one hit so P0 has 100 HP and P1 has 91 HP
    engine.setInput(0, InputBit.ATTACK);
    engine.step();
    engine.setInput(0, 0);
    advance(engine, 20);
    expect(engine.getSnapshot(false).fighters[1].hp).toBeLessThan(100);

    // Fast-forward to round timeout
    advance(engine, ROUND_FRAMES);
    const snap = engine.getSnapshot(true);
    expect(snap.phase).toBe('round_over');
    expect(snap.roundReason).toBe('timeout');
    expect(snap.roundWinner).toBe(0);
    expect(snap.fighters[0].wins).toBe(1);
  });
});
