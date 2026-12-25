import { CHARACTERS, type CharacterConfig } from './characters.js';
import {
  DT,
  GROUND_Y,
  InputBit,
  ROUND_FRAMES,
  STAGE_LEFT,
  STAGE_RIGHT,
  WINS_REQUIRED,
  type CharacterId,
  type CombatEvent,
  type FighterState,
  type MatchPhase,
  type MatchSnapshot,
  type PlayerSlot,
  type ProjectileState,
} from './types.js';

const COUNTDOWN_FRAMES = 144; // 2.4s
const ROUND_OVER_FRAMES = 132; // 2.2s
const BODY_HALF_W = 28;
const BODY_HEIGHT = 108;
const BLOCK_DAMAGE_MULTIPLIER = 0.2; // 80% damage reduction

interface InternalFighter extends FighterState {
  hitDone: boolean;
  projectileSpawned: boolean;
  dodgeDir: 1 | -1;
  comboResetTimer: number;
  prevMask: number;
  latchedPresses: number;
  bufferedAttack: number;
  bufferedDodge: number;
  bufferedSkill: number;
  bufferedUlt: number;
}

interface InternalProjectile extends ProjectileState {
  damage: number;
  knockback: number;
  energyGain: number;
}

export class GameEngine {
  private tick = 0;
  private phase: MatchPhase = 'countdown';
  private round = 1;
  private timerFrames = COUNTDOWN_FRAMES;
  private hitstopFrames = 0;
  private ultFreezeFrames = 0;
  private ultCaster: PlayerSlot | -1 = -1;
  private roundWinner: PlayerSlot | -1 = -1;
  private roundReason: 'ko' | 'timeout' | null = null;
  private matchWinner: PlayerSlot | -1 = -1;

  private fighters: [InternalFighter, InternalFighter];
  private projectiles: InternalProjectile[] = [];
  private nextProjectileId = 1;
  private pendingEvents: CombatEvent[] = [];
  private inputMasks: [number, number] = [0, 0];

  constructor(char0: CharacterId = 'qingying', char1: CharacterId = 'jinxuan') {
    this.fighters = [
      this.createFighter(0, char0),
      this.createFighter(1, char1),
    ];
    this.startRound(1, false);
  }

  private createFighter(slot: PlayerSlot, charId: CharacterId): InternalFighter {
    const cfg = CHARACTERS[charId];
    return {
      slot,
      charId,
      x: slot === 0 ? 310 : 650,
      y: GROUND_Y,
      vx: 0,
      vy: 0,
      facing: slot === 0 ? 1 : -1,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      energy: 0,
      maxEnergy: cfg.maxEnergy,
      action: 'idle',
      actionFrame: 0,
      actionTotal: 0,
      attackStep: 0,
      dodgeCd: 0,
      dodgeMaxCd: cfg.dodge.cooldown,
      skillCd: 0,
      skillMaxCd: cfg.skill.cooldown,
      invulnFrames: 0,
      wins: 0,
      grounded: true,
      hitDone: false,
      projectileSpawned: false,
      dodgeDir: slot === 0 ? 1 : -1,
      comboResetTimer: 0,
      prevMask: 0,
      latchedPresses: 0,
      bufferedAttack: 0,
      bufferedDodge: 0,
      bufferedSkill: 0,
      bufferedUlt: 0,
    };
  }

  private startRound(roundNum: number, keepEnergy = true): void {
    this.round = roundNum;
    this.phase = 'countdown';
    this.timerFrames = COUNTDOWN_FRAMES;
    this.hitstopFrames = 0;
    this.ultFreezeFrames = 0;
    this.ultCaster = -1;
    this.roundWinner = -1;
    this.roundReason = null;
    this.projectiles = [];

    for (const f of this.fighters) {
      const cfg = CHARACTERS[f.charId];
      f.x = f.slot === 0 ? 310 : 650;
      f.y = GROUND_Y;
      f.vx = 0;
      f.vy = 0;
      f.facing = f.slot === 0 ? 1 : -1;
      f.hp = cfg.maxHp;
      f.energy = keepEnergy ? Math.min(cfg.maxEnergy, Math.floor(f.energy * 0.5)) : 0;
      f.action = 'idle';
      f.actionFrame = 0;
      f.actionTotal = 0;
      f.attackStep = 0;
      f.dodgeCd = 0;
      f.skillCd = 0;
      f.invulnFrames = 0;
      f.grounded = true;
      f.hitDone = false;
      f.projectileSpawned = false;
      f.comboResetTimer = 0;
      f.latchedPresses = 0;
      f.bufferedAttack = 0;
      f.bufferedDodge = 0;
      f.bufferedSkill = 0;
      f.bufferedUlt = 0;
    }

    this.pendingEvents.push({ type: 'round_start', round: roundNum });
  }

  public resetMatch(char0?: CharacterId, char1?: CharacterId): void {
    const c0 = char0 ?? this.fighters[0].charId;
    const c1 = char1 ?? this.fighters[1].charId;
    this.tick = 0;
    this.matchWinner = -1;
    this.pendingEvents = [];
    this.inputMasks = [0, 0];
    this.fighters = [this.createFighter(0, c0), this.createFighter(1, c1)];
    this.startRound(1, false);
  }

  /**
   * Queue player input state. Rising-edge presses are latched so brief mobile
   * taps between 60Hz ticks are never missed.
   */
  public setInput(slot: PlayerSlot, mask: number): void {
    const clean = mask & 0xff;
    const prev = this.inputMasks[slot];
    const rising = clean & ~prev;
    this.inputMasks[slot] = clean;
    this.fighters[slot].latchedPresses |= rising;
  }

  public step(): void {
    this.tick++;

    // Handle hitstop (impact freeze)
    if (this.hitstopFrames > 0) {
      this.hitstopFrames--;
      return;
    }

    // Handle ultimate dramatic flash freeze
    if (this.ultFreezeFrames > 0) {
      this.ultFreezeFrames--;
      if (this.ultFreezeFrames === 0) {
        this.ultCaster = -1;
      }
      return;
    }

    if (this.phase === 'countdown') {
      this.timerFrames--;
      // Consume stray inputs during countdown so queued presses don't fire on frame 1 unexpectedly
      this.fighters[0].latchedPresses = 0;
      this.fighters[1].latchedPresses = 0;
      if (this.timerFrames <= 0) {
        this.phase = 'fighting';
        this.timerFrames = ROUND_FRAMES;
      }
      return;
    }

    if (this.phase === 'round_over') {
      this.timerFrames--;
      this.applyPassivePhysics(this.fighters[0]);
      this.applyPassivePhysics(this.fighters[1]);
      if (this.timerFrames <= 0) {
        if (this.matchWinner !== -1) {
          this.phase = 'match_over';
        } else {
          this.startRound(this.round + 1, true);
        }
      }
      return;
    }

    if (this.phase === 'match_over') {
      this.applyPassivePhysics(this.fighters[0]);
      this.applyPassivePhysics(this.fighters[1]);
      return;
    }

    // Fighting phase
    this.updateFighter(this.fighters[0], this.fighters[1]);
    this.updateFighter(this.fighters[1], this.fighters[0]);

    // Resolve body pushbox so fighters don't overlap while standing
    this.resolvePushbox();

    // Update projectiles and check hits
    this.updateProjectiles();

    // Check melee / skill / ult hits
    this.checkOffensiveHit(this.fighters[0], this.fighters[1]);
    this.checkOffensiveHit(this.fighters[1], this.fighters[0]);

    // Check KO or timeout
    this.checkRoundOutcome();
  }

  private updateFighter(f: InternalFighter, opp: InternalFighter): void {
    const cfg = CHARACTERS[f.charId];
    const mask = this.inputMasks[f.slot];
    const pressed = f.latchedPresses | (mask & ~f.prevMask);
    f.latchedPresses = 0;
    f.prevMask = mask;

    if (f.dodgeCd > 0) f.dodgeCd--;
    if (f.skillCd > 0) f.skillCd--;
    if (f.invulnFrames > 0) f.invulnFrames--;
    if (f.comboResetTimer > 0) {
      f.comboResetTimer--;
      if (f.comboResetTimer === 0) f.attackStep = 0;
    }
    if (f.bufferedAttack > 0) f.bufferedAttack--;
    if (f.bufferedDodge > 0) f.bufferedDodge--;
    if (f.bufferedSkill > 0) f.bufferedSkill--;
    if (f.bufferedUlt > 0) f.bufferedUlt--;
    if (pressed & InputBit.ATTACK) f.bufferedAttack = 6;
    if (pressed & InputBit.DODGE) f.bufferedDodge = 6;
    if (pressed & InputBit.SKILL) f.bufferedSkill = 6;
    if (pressed & InputBit.ULT) f.bufferedUlt = 6;

    // Update active action timers
    if (
      f.action === 'attack' ||
      f.action === 'dodge' ||
      f.action === 'skill' ||
      f.action === 'ult' ||
      f.action === 'hit'
    ) {
      f.actionFrame++;

      // Allow canceling attack recovery into Ult / Dodge / Skill for snappy mobile feel
      if (
        f.action === 'attack' &&
        f.actionFrame >= cfg.attack.startup + cfg.attack.active
      ) {
        if (Math.abs(opp.x - f.x) > 4) {
          f.facing = opp.x >= f.x ? 1 : -1;
        }
        if (f.bufferedUlt > 0 && f.energy >= cfg.maxEnergy) {
          f.bufferedUlt = 0;
          this.startUlt(f, cfg);
          this.integrateMovement(f, cfg);
          return;
        }
        if (f.bufferedDodge > 0 && f.dodgeCd === 0) {
          f.bufferedDodge = 0;
          this.startDodge(f, cfg, mask);
          this.integrateMovement(f, cfg);
          return;
        }
        if (f.bufferedSkill > 0 && f.skillCd === 0) {
          f.bufferedSkill = 0;
          this.startSkill(f, cfg);
          this.integrateMovement(f, cfg);
          return;
        }
      }

      // Allow dodging out of late hitstun so players never feel locked forever
      if (
        f.action === 'hit' &&
        f.actionFrame >= Math.max(4, f.actionTotal - 5) &&
        f.bufferedDodge > 0 &&
        f.dodgeCd === 0
      ) {
        f.bufferedDodge = 0;
        this.startDodge(f, cfg, mask);
        this.integrateMovement(f, cfg);
        return;
      }

      if (f.action === 'skill' && cfg.skill.kind === 'dash_slash') {
        if (
          f.actionFrame > cfg.skill.startup &&
          f.actionFrame <= cfg.skill.startup + cfg.skill.active
        ) {
          f.vx = f.facing * cfg.skill.speed;
        } else {
          f.vx *= 0.72;
        }
      } else if (f.action === 'skill' && cfg.skill.kind === 'projectile') {
        f.vx *= 0.75;
        if (f.actionFrame === cfg.skill.startup && !f.projectileSpawned) {
          f.projectileSpawned = true;
          this.spawnSkillProjectile(f, cfg);
        }
      } else if (f.action === 'ult') {
        if (cfg.ult.kind === 'spiral_rush') {
          if (f.actionFrame <= cfg.ult.active) {
            f.vx = f.facing * cfg.ult.speed;
            f.vy = 0;
          } else {
            f.vx *= 0.72;
          }
        } else {
          f.vx *= 0.75;
        }
      } else if (f.action === 'dodge') {
        f.vx = f.dodgeDir * cfg.dodge.speed;
        f.vy = 0;
      } else if (f.action === 'attack') {
        if (f.grounded) f.vx *= 0.72;
      } else if (f.action === 'hit') {
        f.vx *= 0.86;
      }

      if (f.actionFrame >= f.actionTotal) {
        f.action = f.grounded ? 'idle' : 'jump';
        f.actionFrame = 0;
        f.actionTotal = 0;
        f.hitDone = false;
        f.projectileSpawned = false;
      } else {
        this.integrateMovement(f, cfg);
        return;
      }
    }

    // Auto-face opponent when free or blocking
    if (Math.abs(opp.x - f.x) > 4) {
      f.facing = opp.x >= f.x ? 1 : -1;
    }

    // Priority of actions (simple & intuitive)
    // 1. Ultimate (when energy full)
    if (f.bufferedUlt > 0 && f.energy >= cfg.maxEnergy) {
      f.bufferedUlt = 0;
      this.startUlt(f, cfg);
      this.integrateMovement(f, cfg);
      return;
    }

    // 2. Dodge (invulnerable quick step)
    if (f.bufferedDodge > 0 && f.dodgeCd === 0) {
      f.bufferedDodge = 0;
      this.startDodge(f, cfg, mask);
      this.integrateMovement(f, cfg);
      return;
    }

    // 3. Skill (character signature move)
    if (f.bufferedSkill > 0 && f.skillCd === 0) {
      f.bufferedSkill = 0;
      this.startSkill(f, cfg);
      this.integrateMovement(f, cfg);
      return;
    }

    // 4. Basic Attack (supports quick tap buffer)
    if (f.bufferedAttack > 0) {
      f.bufferedAttack = 0;
      this.startAttack(f, cfg);
      this.integrateMovement(f, cfg);
      return;
    }

    // 5. Block (hold while grounded)
    if ((mask & InputBit.BLOCK) && f.grounded) {
      f.action = 'block';
      f.actionFrame++;
      f.actionTotal = 0;
      f.vx *= 0.65;
      this.integrateMovement(f, cfg);
      return;
    }

    // 6. Jump
    if ((pressed & InputBit.JUMP) && f.grounded) {
      f.vy = cfg.jumpVel;
      f.grounded = false;
      f.action = 'jump';
      f.actionFrame = 0;
      this.pendingEvents.push({ type: 'jump', slot: f.slot, x: f.x, y: f.y });
    }

    // 7. Horizontal movement
    const left = (mask & InputBit.LEFT) !== 0;
    const right = (mask & InputBit.RIGHT) !== 0;
    if (left && !right) {
      f.vx = -cfg.moveSpeed;
      if (f.grounded) f.action = 'move';
    } else if (right && !left) {
      f.vx = cfg.moveSpeed;
      if (f.grounded) f.action = 'move';
    } else {
      f.vx = 0;
      if (f.grounded) f.action = 'idle';
    }

    if (!f.grounded) {
      f.action = 'jump';
    }

    this.integrateMovement(f, cfg);
  }

  private startAttack(f: InternalFighter, cfg: CharacterConfig): void {
    f.action = 'attack';
    f.actionFrame = 0;
    f.actionTotal = cfg.attack.startup + cfg.attack.active + cfg.attack.recovery;
    f.hitDone = false;
    if (f.comboResetTimer > 0) {
      f.attackStep = ((f.attackStep + 1) % 3) as 0 | 1 | 2;
    } else {
      f.attackStep = 0;
    }
    f.comboResetTimer = 36;
    if (f.grounded) {
      f.vx = f.facing * 95;
    }
  }

  private startDodge(
    f: InternalFighter,
    cfg: CharacterConfig,
    mask: number,
  ): void {
    const left = (mask & InputBit.LEFT) !== 0;
    const right = (mask & InputBit.RIGHT) !== 0;
    let dir: 1 | -1 = f.facing;
    if (left && !right) dir = -1;
    else if (right && !left) dir = 1;

    f.action = 'dodge';
    f.actionFrame = 0;
    f.actionTotal = cfg.dodge.duration;
    f.dodgeDir = dir;
    f.facing = dir;
    f.dodgeCd = cfg.dodge.cooldown;
    f.invulnFrames = cfg.dodge.invuln;
    f.hitDone = false;
    f.vx = dir * cfg.dodge.speed;
    f.vy = 0;

    this.pendingEvents.push({
      type: 'dodge',
      slot: f.slot,
      x: f.x,
      y: f.y,
      facing: dir,
    });
  }

  private startSkill(f: InternalFighter, cfg: CharacterConfig): void {
    f.action = 'skill';
    f.actionFrame = 0;
    f.actionTotal = cfg.skill.startup + cfg.skill.active + cfg.skill.recovery;
    f.skillCd = cfg.skill.cooldown;
    f.hitDone = false;
    f.projectileSpawned = false;
    if (f.grounded) f.vx = 0;

    this.pendingEvents.push({
      type: 'skill',
      slot: f.slot,
      charId: f.charId,
      x: f.x,
      y: f.y,
      facing: f.facing,
    });
  }

  private startUlt(f: InternalFighter, cfg: CharacterConfig): void {
    f.energy = 0;
    f.action = 'ult';
    f.actionFrame = 0;
    f.actionTotal = cfg.ult.active + cfg.ult.recovery;
    f.hitDone = false;
    f.invulnFrames = cfg.ult.active + 4;
    f.vx = 0;
    f.vy = 0;

    this.ultFreezeFrames = cfg.ult.freeze;
    this.ultCaster = f.slot;

    this.pendingEvents.push({
      type: 'ult',
      slot: f.slot,
      charId: f.charId,
      x: f.x,
      y: f.y,
      facing: f.facing,
    });
  }

  private spawnSkillProjectile(f: InternalFighter, cfg: CharacterConfig): void {
    this.projectiles.push({
      id: this.nextProjectileId++,
      owner: f.slot,
      charId: f.charId,
      x: f.x + f.facing * 46,
      y: f.y - 58,
      vx: f.facing * cfg.skill.speed,
      radius: cfg.skill.range,
      life: 52,
      maxLife: 52,
      damage: cfg.skill.damage,
      knockback: cfg.skill.knockback,
      energyGain: cfg.skill.energyGain,
    });
  }

  private integrateMovement(f: InternalFighter, cfg: CharacterConfig): void {
    if (!f.grounded && f.action !== 'dodge' && !(f.action === 'ult' && cfg.ult.kind === 'spiral_rush')) {
      f.vy += cfg.gravity * DT;
    }

    f.x += f.vx * DT;
    f.y += f.vy * DT;

    if (f.y >= GROUND_Y) {
      f.y = GROUND_Y;
      f.vy = 0;
      f.grounded = true;
    } else {
      f.grounded = false;
    }

    if (f.x < STAGE_LEFT) f.x = STAGE_LEFT;
    if (f.x > STAGE_RIGHT) f.x = STAGE_RIGHT;
  }

  private applyPassivePhysics(f: InternalFighter): void {
    const cfg = CHARACTERS[f.charId];
    f.vx *= 0.85;
    if (!f.grounded) {
      f.vy += cfg.gravity * DT;
    }
    f.x += f.vx * DT;
    f.y += f.vy * DT;
    if (f.y >= GROUND_Y) {
      f.y = GROUND_Y;
      f.vy = 0;
      f.grounded = true;
    }
    if (f.x < STAGE_LEFT) f.x = STAGE_LEFT;
    if (f.x > STAGE_RIGHT) f.x = STAGE_RIGHT;
  }

  private resolvePushbox(): void {
    const a = this.fighters[0];
    const b = this.fighters[1];
    if (
      a.action === 'dodge' ||
      b.action === 'dodge' ||
      (a.action === 'skill' && CHARACTERS[a.charId].skill.kind === 'dash_slash') ||
      (b.action === 'skill' && CHARACTERS[b.charId].skill.kind === 'dash_slash') ||
      (a.action === 'ult' && CHARACTERS[a.charId].ult.kind === 'spiral_rush') ||
      (b.action === 'ult' && CHARACTERS[b.charId].ult.kind === 'spiral_rush')
    ) {
      return;
    }

    if (Math.abs(a.y - b.y) >= BODY_HEIGHT * 0.78) return;

    const minDist = BODY_HALF_W * 1.9;
    const dx = b.x - a.x;
    const dist = Math.abs(dx);
    if (dist < minDist) {
      const overlap = (minDist - dist) * 0.5;
      const dir = dx >= 0 ? 1 : -1;
      a.x = Math.max(STAGE_LEFT, Math.min(STAGE_RIGHT, a.x - dir * overlap));
      b.x = Math.max(STAGE_LEFT, Math.min(STAGE_RIGHT, b.x + dir * overlap));
    }
  }

  private updateProjectiles(): void {
    const remaining: InternalProjectile[] = [];
    for (const p of this.projectiles) {
      p.x += p.vx * DT;
      p.life--;

      if (p.life <= 0 || p.x < -60 || p.x > STAGE_RIGHT + 120) {
        continue;
      }

      const target = this.fighters[p.owner === 0 ? 1 : 0];
      const attacker = this.fighters[p.owner];
      if (this.circleHitsFighter(p.x, p.y, p.radius, target)) {
        this.applyHit(attacker, target, {
          damage: p.damage,
          chipDamage: Math.max(1, Math.floor(p.damage * BLOCK_DAMAGE_MULTIPLIER)),
          knockback: p.knockback,
          energyGain: p.energyGain,
          hitstun: 15,
          hitstop: 4,
          heavy: true,
          move: 'skill',
          impactX: p.x,
          impactY: p.y,
        });
        continue;
      }

      remaining.push(p);
    }
    this.projectiles = remaining;
  }

  private checkOffensiveHit(
    att: InternalFighter,
    def: InternalFighter,
  ): void {
    if (att.hitDone) return;
    const cfg = CHARACTERS[att.charId];

    // Basic Attack
    if (att.action === 'attack') {
      const start = cfg.attack.startup;
      const end = start + cfg.attack.active;
      if (att.actionFrame >= start && att.actionFrame < end) {
        const box = this.makeFrontBox(att, -10, cfg.attack.range, 96, 10);
        if (this.boxHitsFighter(box, def)) {
          att.hitDone = true;
          const isFinisher = att.attackStep === 2;
          const dmg = isFinisher ? cfg.attack.finisherDamage : cfg.attack.damage;
          this.applyHit(att, def, {
            damage: dmg,
            chipDamage: Math.max(1, Math.floor(dmg * BLOCK_DAMAGE_MULTIPLIER)),
            knockback: isFinisher ? cfg.attack.knockback * 1.45 : cfg.attack.knockback,
            energyGain: cfg.attack.energyGain,
            hitstun: isFinisher ? 15 : 10,
            hitstop: isFinisher ? 4 : 3,
            heavy: isFinisher,
            move: 'attack',
            impactX: (att.x + def.x) * 0.5,
            impactY: def.y - 62,
          });
        }
      }
      return;
    }

    // Dash Slash Skill
    if (att.action === 'skill' && cfg.skill.kind === 'dash_slash') {
      const start = cfg.skill.startup;
      const end = start + cfg.skill.active;
      if (att.actionFrame >= start && att.actionFrame < end) {
        const box = this.makeFrontBox(att, -26, cfg.skill.range, 104, 6);
        if (this.boxHitsFighter(box, def)) {
          att.hitDone = true;
          this.applyHit(att, def, {
            damage: cfg.skill.damage,
            chipDamage: Math.max(1, Math.floor(cfg.skill.damage * BLOCK_DAMAGE_MULTIPLIER)),
            knockback: cfg.skill.knockback,
            energyGain: cfg.skill.energyGain,
            hitstun: 16,
            hitstop: 5,
            heavy: true,
            move: 'skill',
            impactX: def.x,
            impactY: def.y - 62,
          });
        }
      }
      return;
    }

    // Ultimate Hits
    if (att.action === 'ult' && att.actionFrame >= 2 && att.actionFrame <= cfg.ult.active) {
      let box: { x1: number; x2: number; y1: number; y2: number };
      if (cfg.ult.kind === 'spiral_rush') {
        box = this.makeFrontBox(att, -30, cfg.ult.range, 128, 0);
      } else {
        // Heavenly thunder pillars span ahead of Jinxuan
        box = this.makeFrontBox(att, 10, cfg.ult.range, 320, 0);
      }

      if (this.boxHitsFighter(box, def)) {
        att.hitDone = true;
        this.applyHit(att, def, {
          damage: cfg.ult.damage,
          chipDamage: cfg.ult.chipDamage,
          knockback: cfg.ult.knockback,
          energyGain: 0,
          hitstun: 22,
          hitstop: 8,
          heavy: true,
          move: 'ult',
          impactX: def.x,
          impactY: def.y - 66,
        });
      }
    }
  }

  private applyHit(
    att: InternalFighter,
    def: InternalFighter,
    params: {
      damage: number;
      chipDamage: number;
      knockback: number;
      energyGain: number;
      hitstun: number;
      hitstop: number;
      heavy: boolean;
      move: 'attack' | 'skill' | 'ult';
      impactX: number;
      impactY: number;
    },
  ): void {
    if (def.invulnFrames > 0 || def.action === 'ko') return;

    const blocked = def.action === 'block';
    const actualDamage = blocked ? params.chipDamage : params.damage;
    const pushDir: 1 | -1 = def.x >= att.x ? 1 : -1;

    def.hp = Math.max(0, def.hp - actualDamage);

    // Energy gain for both players (defender builds comeback meter!)
    const attCfg = CHARACTERS[att.charId];
    const defCfg = CHARACTERS[def.charId];
    att.energy = Math.min(attCfg.maxEnergy, att.energy + (blocked ? Math.floor(params.energyGain * 0.5) : params.energyGain));
    def.energy = Math.min(defCfg.maxEnergy, def.energy + (blocked ? 6 : 9));

    if (blocked) {
      def.vx = pushDir * params.knockback * 0.4;
      this.hitstopFrames = Math.max(this.hitstopFrames, 2);
    } else {
      def.vx = pushDir * params.knockback;
      if (params.heavy && def.grounded) {
        def.vy = -210;
        def.grounded = false;
      }
      def.action = def.hp <= 0 ? 'ko' : 'hit';
      def.actionFrame = 0;
      def.actionTotal = params.hitstun;
      def.hitDone = false;
      this.hitstopFrames = Math.max(this.hitstopFrames, params.hitstop);
    }

    if (def.hp <= 0) {
      def.action = 'ko';
      def.actionFrame = 0;
      def.actionTotal = 999;
    }

    this.pendingEvents.push({
      type: 'hit',
      attacker: att.slot,
      defender: def.slot,
      x: params.impactX,
      y: params.impactY,
      damage: actualDamage,
      blocked,
      heavy: params.heavy,
      move: params.move,
    });
  }

  private checkRoundOutcome(): void {
    const f0 = this.fighters[0];
    const f1 = this.fighters[1];

    if (f0.hp <= 0 || f1.hp <= 0) {
      let winner: PlayerSlot | -1 = -1;
      if (f0.hp > 0 && f1.hp <= 0) winner = 0;
      else if (f1.hp > 0 && f0.hp <= 0) winner = 1;
      this.finishRound(winner, 'ko');
      return;
    }

    this.timerFrames--;
    if (this.timerFrames <= 0) {
      let winner: PlayerSlot | -1 = -1;
      if (f0.hp > f1.hp) winner = 0;
      else if (f1.hp > f0.hp) winner = 1;
      this.finishRound(winner, 'timeout');
    }
  }

  private finishRound(winner: PlayerSlot | -1, reason: 'ko' | 'timeout'): void {
    this.phase = 'round_over';
    this.timerFrames = ROUND_OVER_FRAMES;
    this.roundWinner = winner;
    this.roundReason = reason;
    this.projectiles = [];

    if (winner !== -1) {
      this.fighters[winner].wins++;
      if (this.fighters[winner].wins >= WINS_REQUIRED) {
        this.matchWinner = winner;
      }
    }

    this.pendingEvents.push({ type: 'ko', winner, reason });
  }

  private makeFrontBox(
    f: InternalFighter,
    backOffset: number,
    frontReach: number,
    topOffset: number,
    bottomOffset: number,
  ): { x1: number; x2: number; y1: number; y2: number } {
    const a = f.x + f.facing * backOffset;
    const b = f.x + f.facing * frontReach;
    return {
      x1: Math.min(a, b),
      x2: Math.max(a, b),
      y1: f.y - topOffset,
      y2: f.y - bottomOffset,
    };
  }

  private boxHitsFighter(
    box: { x1: number; x2: number; y1: number; y2: number },
    def: InternalFighter,
  ): boolean {
    if (def.invulnFrames > 0 || def.action === 'ko') return false;
    const fx1 = def.x - BODY_HALF_W;
    const fx2 = def.x + BODY_HALF_W;
    const fy1 = def.y - BODY_HEIGHT;
    const fy2 = def.y;
    return box.x1 <= fx2 && box.x2 >= fx1 && box.y1 <= fy2 && box.y2 >= fy1;
  }

  private circleHitsFighter(
    cx: number,
    cy: number,
    r: number,
    def: InternalFighter,
  ): boolean {
    if (def.invulnFrames > 0 || def.action === 'ko') return false;
    const fx1 = def.x - BODY_HALF_W;
    const fx2 = def.x + BODY_HALF_W;
    const fy1 = def.y - BODY_HEIGHT;
    const fy2 = def.y;
    const nearestX = Math.max(fx1, Math.min(cx, fx2));
    const nearestY = Math.max(fy1, Math.min(cy, fy2));
    const dx = cx - nearestX;
    const dy = cy - nearestY;
    return dx * dx + dy * dy <= r * r;
  }

  public getPhase(): MatchPhase {
    return this.phase;
  }

  /**
   * Capture a compact snapshot. When consumeEvents is true (default for server broadcast),
   * clears accumulated combat events after returning them.
   */
  public getSnapshot(consumeEvents = true): MatchSnapshot {
    const events = consumeEvents ? this.pendingEvents.splice(0) : [...this.pendingEvents];
    return {
      tick: this.tick,
      phase: this.phase,
      round: this.round,
      timerFrames: this.timerFrames,
      ultFreezeFrames: this.ultFreezeFrames,
      ultCaster: this.ultCaster,
      roundWinner: this.roundWinner,
      roundReason: this.roundReason,
      matchWinner: this.matchWinner,
      fighters: [
        this.stripFighter(this.fighters[0]),
        this.stripFighter(this.fighters[1]),
      ],
      projectiles: this.projectiles.map((p) => ({
        id: p.id,
        owner: p.owner,
        charId: p.charId,
        x: Math.round(p.x * 10) / 10,
        y: Math.round(p.y * 10) / 10,
        vx: p.vx,
        radius: p.radius,
        life: p.life,
        maxLife: p.maxLife,
      })),
      events,
    };
  }

  private stripFighter(f: InternalFighter): FighterState {
    return {
      slot: f.slot,
      charId: f.charId,
      x: Math.round(f.x * 10) / 10,
      y: Math.round(f.y * 10) / 10,
      vx: Math.round(f.vx * 10) / 10,
      vy: Math.round(f.vy * 10) / 10,
      facing: f.facing,
      hp: f.hp,
      maxHp: f.maxHp,
      energy: f.energy,
      maxEnergy: f.maxEnergy,
      action: f.action,
      actionFrame: f.actionFrame,
      actionTotal: f.actionTotal,
      attackStep: f.attackStep,
      dodgeCd: f.dodgeCd,
      dodgeMaxCd: f.dodgeMaxCd,
      skillCd: f.skillCd,
      skillMaxCd: f.skillMaxCd,
      invulnFrames: f.invulnFrames,
      wins: f.wins,
      grounded: f.grounded,
    };
  }
}
