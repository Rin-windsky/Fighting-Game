import { CHARACTERS } from '../shared/characters.js';
import {
  GROUND_Y,
  STAGE_HEIGHT,
  STAGE_LEFT,
  STAGE_RIGHT,
  STAGE_WIDTH,
  type CharacterId,
  type CombatEvent,
  type FighterState,
  type MatchSnapshot,
  type PlayerSlot,
  type ProjectileState,
} from '../shared/types.js';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  gravity: number;
}

interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  scale: number;
  life: number;
  maxLife: number;
}

interface Afterimage {
  x: number;
  y: number;
  facing: 1 | -1;
  charId: CharacterId;
  life: number;
  maxLife: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  maxLife: number;
}

export class FightRenderer {
  private ctx: CanvasRenderingContext2D;
  private prevSnap: MatchSnapshot | null = null;
  private currSnap: MatchSnapshot | null = null;
  private snapArrivalMs = 0;
  private mySlot: PlayerSlot = 0;

  private particles: Particle[] = [];
  private texts: FloatingText[] = [];
  private afterimages: Afterimage[] = [];
  private shockwaves: Shockwave[] = [];
  private shakeMag = 0;
  private hitFlash: [number, number] = [0, 0];
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = ctx;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  public setMySlot(slot: PlayerSlot): void {
    this.mySlot = slot;
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(window.innerWidth));
    const h = Math.max(1, Math.floor(window.innerHeight));
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  public reset(): void {
    this.prevSnap = null;
    this.currSnap = null;
    this.particles = [];
    this.texts = [];
    this.afterimages = [];
    this.shockwaves = [];
    this.shakeMag = 0;
    this.hitFlash = [0, 0];
  }

  public pushSnapshot(snap: MatchSnapshot): void {
    this.prevSnap = this.currSnap;
    this.currSnap = snap;
    this.snapArrivalMs = performance.now();

    for (const ev of snap.events) {
      this.spawnEventVfx(ev);
    }

    // Spawn periodic afterimages during dashes/skills/ult rush
    for (const f of snap.fighters) {
      if (
        f.action === 'dodge' ||
        (f.action === 'skill' && f.charId === 'qingying') ||
        (f.action === 'ult' && f.charId === 'qingying')
      ) {
        this.afterimages.push({
          x: f.x,
          y: f.y,
          facing: f.facing,
          charId: f.charId,
          life: 10,
          maxLife: 10,
        });
      }
    }
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastFrameMs) / 1000);
      this.lastFrameMs = now;
      this.elapsedSec += dt;
      this.updateEffects(dt);
      this.render(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private spawnEventVfx(ev: CombatEvent): void {
    if (ev.type === 'hit') {
      this.hitFlash[ev.defender] = ev.blocked ? 0.1 : 0.22;
      this.shakeMag = Math.max(
        this.shakeMag,
        ev.move === 'ult' ? 18 : ev.heavy ? 10 : ev.blocked ? 3 : 5.5,
      );

      const sparkColor = ev.blocked
        ? '#93c5fd'
        : ev.move === 'ult'
          ? '#fde047'
          : ev.heavy
            ? '#fb923c'
            : '#fef08a';

      const count = ev.move === 'ult' ? 28 : ev.heavy ? 16 : 10;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = (ev.move === 'ult' ? 240 : 140) + Math.random() * 260;
        this.particles.push({
          x: ev.x,
          y: ev.y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 60,
          size: ev.move === 'ult' ? 4 + Math.random() * 4 : 2.5 + Math.random() * 3,
          color: sparkColor,
          life: 0.25 + Math.random() * 0.22,
          maxLife: 0.45,
          gravity: 520,
        });
      }

      this.shockwaves.push({
        x: ev.x,
        y: ev.y,
        radius: 10,
        maxRadius: ev.move === 'ult' ? 140 : ev.heavy ? 76 : 44,
        color: sparkColor,
        life: 0.22,
        maxLife: 0.22,
      });

      this.texts.push({
        x: ev.x + (Math.random() - 0.5) * 20,
        y: ev.y - 18,
        vy: -75,
        text: ev.blocked ? `格挡 -${ev.damage}` : `-${ev.damage}`,
        color: ev.blocked ? '#93c5fd' : ev.move === 'ult' ? '#fde047' : '#fb7185',
        scale: ev.move === 'ult' ? 1.45 : ev.heavy ? 1.2 : 1,
        life: 0.65,
        maxLife: 0.65,
      });
      return;
    }

    if (ev.type === 'dodge') {
      for (let i = 0; i < 10; i++) {
        this.particles.push({
          x: ev.x,
          y: ev.y - 30 - Math.random() * 50,
          vx: -ev.facing * (80 + Math.random() * 140),
          vy: (Math.random() - 0.5) * 70,
          size: 3 + Math.random() * 4,
          color: '#c084fc',
          life: 0.28,
          maxLife: 0.28,
          gravity: 0,
        });
      }
      return;
    }

    if (ev.type === 'jump') {
      for (let i = 0; i < 7; i++) {
        this.particles.push({
          x: ev.x + (Math.random() - 0.5) * 32,
          y: ev.y - 2,
          vx: (Math.random() - 0.5) * 120,
          vy: -30 - Math.random() * 60,
          size: 3 + Math.random() * 3,
          color: 'rgba(203,213,225,0.75)',
          life: 0.25,
          maxLife: 0.25,
          gravity: 160,
        });
      }
      return;
    }

    if (ev.type === 'skill') {
      const col = CHARACTERS[ev.charId].colors.accent;
      this.shockwaves.push({
        x: ev.x,
        y: ev.y - 54,
        radius: 12,
        maxRadius: 84,
        color: col,
        life: 0.25,
        maxLife: 0.25,
      });
      return;
    }

    if (ev.type === 'ult') {
      this.shakeMag = Math.max(this.shakeMag, 12);
      const col = CHARACTERS[ev.charId].colors.accent;
      this.shockwaves.push({
        x: ev.x,
        y: ev.y - 58,
        radius: 16,
        maxRadius: 190,
        color: col,
        life: 0.4,
        maxLife: 0.4,
      });
      return;
    }

    if (ev.type === 'ko') {
      this.shakeMag = Math.max(this.shakeMag, 16);
    }
  }

  private updateEffects(dt: number): void {
    this.shakeMag = Math.max(0, this.shakeMag - dt * 42);
    this.hitFlash[0] = Math.max(0, this.hitFlash[0] - dt);
    this.hitFlash[1] = Math.max(0, this.hitFlash[1] - dt);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }

    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.y += t.vy * dt;
      t.vy *= 0.94;
      t.life -= dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }

    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      const a = this.afterimages[i];
      a.life -= dt * 60;
      if (a.life <= 0) this.afterimages.splice(i, 1);
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.life -= dt;
      if (s.life <= 0) this.shockwaves.splice(i, 1);
    }
  }

  private render(nowMs: number): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.save();
    ctx.clearRect(0, 0, cw, ch);

    // Paint full-bleed night sky across entire screen (zero black bars on ultra-wide phones!)
    const bgGrad = ctx.createLinearGradient(0, 0, 0, ch);
    bgGrad.addColorStop(0, '#060a16');
    bgGrad.addColorStop(0.62, '#101d39');
    bgGrad.addColorStop(0.84, '#132238');
    bgGrad.addColorStop(1, '#070b14');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cw, ch);

    // Fit 960x540 arena neatly inside viewport
    const scale = Math.min(cw / STAGE_WIDTH, ch / STAGE_HEIGHT);
    const offsetX = (cw - STAGE_WIDTH * scale) * 0.5;
    const offsetY = (ch - STAGE_HEIGHT * scale) * 0.5;

    const shakeX = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag : 0;
    const shakeY = this.shakeMag > 0.2 ? (Math.random() - 0.5) * this.shakeMag : 0;

    ctx.translate(offsetX + shakeX * scale, offsetY + shakeY * scale);
    ctx.scale(scale, scale);

    this.drawArenaBackground(ctx);

    const snap = this.currSnap;
    if (snap) {
      const interp = Math.min(1, Math.max(0, (nowMs - this.snapArrivalMs) / 34));
      const f0 = this.interpolateFighter(this.prevSnap?.fighters[0], snap.fighters[0], interp);
      const f1 = this.interpolateFighter(this.prevSnap?.fighters[1], snap.fighters[1], interp);

      // Ultimate dark backdrop flash
      if (snap.ultFreezeFrames > 0) {
        this.drawUltCutInBackdrop(ctx, snap.ultCaster === 0 ? f0 : f1);
      }

      // Draw afterimages
      for (const a of this.afterimages) {
        const alpha = Math.max(0, a.life / a.maxLife) * 0.35;
        this.drawAfterimage(ctx, a, alpha);
      }

      // Draw fighters
      this.drawFighter(ctx, f0, this.hitFlash[0] > 0);
      this.drawFighter(ctx, f1, this.hitFlash[1] > 0);

      // Draw active ult environmental effects (thunder pillars / spiral surge)
      this.drawActiveUltOverlay(ctx, f0);
      this.drawActiveUltOverlay(ctx, f1);

      // Draw projectiles
      for (const proj of snap.projectiles) {
        this.drawProjectile(ctx, proj);
      }
    }

    // Draw shockwaves, particles & damage numbers
    this.drawShockwaves(ctx);
    this.drawParticles(ctx);
    this.drawFloatingTexts(ctx);

    ctx.restore();
  }

  private interpolateFighter(
    prev: FighterState | undefined,
    curr: FighterState,
    t: number,
  ): FighterState {
    if (!prev) return curr;
    const dist = Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (dist > 180) return curr;
    return {
      ...curr,
      x: prev.x + (curr.x - prev.x) * t,
      y: prev.y + (curr.y - prev.y) * t,
    };
  }

  private drawArenaBackground(ctx: CanvasRenderingContext2D): void {
    // Full moon with soft halo
    const moonX = STAGE_WIDTH * 0.5;
    const moonY = 128;
    const halo = ctx.createRadialGradient(moonX, moonY, 18, moonX, moonY, 175);
    halo.addColorStop(0, 'rgba(254, 243, 199, 0.34)');
    halo.addColorStop(0.45, 'rgba(125, 211, 252, 0.12)');
    halo.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(moonX, moonY, 175, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 46, 0, Math.PI * 2);
    ctx.fill();

    // Distant ink mountains
    ctx.fillStyle = '#0c162b';
    ctx.beginPath();
    ctx.moveTo(-240, GROUND_Y);
    ctx.lineTo(40, 245);
    ctx.lineTo(220, 310);
    ctx.lineTo(430, 225);
    ctx.lineTo(660, 300);
    ctx.lineTo(860, 235);
    ctx.lineTo(1200, GROUND_Y);
    ctx.closePath();
    ctx.fill();

    // Swaying bamboo silhouettes
    const sway = Math.sin(this.elapsedSec * 1.1) * 8;
    const stalks = [85, 130, 165, 795, 840, 882];
    ctx.strokeStyle = 'rgba(15, 28, 48, 0.78)';
    ctx.lineWidth = 6;
    for (let i = 0; i < stalks.length; i++) {
      const bx = stalks[i];
      const topX = bx + sway * (i % 2 === 0 ? 1 : 0.7);
      ctx.beginPath();
      ctx.moveTo(bx, GROUND_Y);
      ctx.quadraticCurveTo(bx + sway * 0.35, 290, topX, 90 + (i % 3) * 30);
      ctx.stroke();
    }

    // Subtle mist band near ground
    const mist = ctx.createLinearGradient(0, GROUND_Y - 75, 0, GROUND_Y);
    mist.addColorStop(0, 'rgba(56, 189, 248, 0)');
    mist.addColorStop(1, 'rgba(56, 189, 248, 0.11)');
    ctx.fillStyle = mist;
    ctx.fillRect(-200, GROUND_Y - 75, STAGE_WIDTH + 400, 75);

    // Stone dojo stage floor (extended generously beyond 960 for ultra-wide screens)
    const floorGrad = ctx.createLinearGradient(0, GROUND_Y, 0, STAGE_HEIGHT + 40);
    floorGrad.addColorStop(0, '#1e293b');
    floorGrad.addColorStop(0.18, '#111827');
    floorGrad.addColorStop(1, '#060911');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(-300, GROUND_Y, STAGE_WIDTH + 600, STAGE_HEIGHT - GROUND_Y + 80);

    // Glowing arena top rim
    const rim = ctx.createLinearGradient(STAGE_LEFT, 0, STAGE_RIGHT, 0);
    rim.addColorStop(0, 'rgba(56, 189, 248, 0.15)');
    rim.addColorStop(0.5, 'rgba(251, 191, 36, 0.55)');
    rim.addColorStop(1, 'rgba(56, 189, 248, 0.15)');
    ctx.fillStyle = rim;
    ctx.fillRect(STAGE_LEFT - 18, GROUND_Y, STAGE_RIGHT - STAGE_LEFT + 36, 3);

    // Perspective stone tile lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1.5;
    for (let x = STAGE_LEFT; x <= STAGE_RIGHT; x += 80) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y + 3);
      ctx.lineTo(x + (x - STAGE_WIDTH * 0.5) * 0.25, STAGE_HEIGHT + 30);
      ctx.stroke();
    }

    // Subtle boundary markers at STAGE_LEFT and STAGE_RIGHT
    for (const bx of [STAGE_LEFT - 20, STAGE_RIGHT + 20]) {
      ctx.fillStyle = 'rgba(251, 191, 36, 0.22)';
      ctx.fillRect(bx - 3, GROUND_Y - 38, 6, 38);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.75)';
      ctx.beginPath();
      ctx.arc(bx, GROUND_Y - 40, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawUltCutInBackdrop(
    ctx: CanvasRenderingContext2D,
    caster: FighterState,
  ): void {
    const cfg = CHARACTERS[caster.charId];
    ctx.save();
    ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
    ctx.fillRect(-300, -100, STAGE_WIDTH + 600, STAGE_HEIGHT + 200);

    // Dramatic speedlines radiating from caster
    ctx.strokeStyle = cfg.colors.accent;
    ctx.globalAlpha = 0.32;
    ctx.lineWidth = 2;
    const cx = caster.x;
    const cy = caster.y - 60;
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2 + this.elapsedSec * 4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 50, cy + Math.sin(a) * 50);
      ctx.lineTo(cx + Math.cos(a) * 520, cy + Math.sin(a) * 520);
      ctx.stroke();
    }

    // Bold calligraphy skill name
    ctx.globalAlpha = 1;
    ctx.font = '900 42px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff';
    ctx.shadowColor = cfg.colors.accent;
    ctx.shadowBlur = 24;
    ctx.fillText(`${cfg.ultName}！`, STAGE_WIDTH * 0.5, 190);
    ctx.restore();
  }

  private drawAfterimage(
    ctx: CanvasRenderingContext2D,
    a: Afterimage,
    alpha: number,
  ): void {
    const cfg = CHARACTERS[a.charId];
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.scale(a.facing, 1);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = cfg.colors.accent;
    ctx.beginPath();
    ctx.roundRect(-16, -92, 32, 86, 12);
    ctx.fill();
    ctx.restore();
  }

  private drawFighter(
    ctx: CanvasRenderingContext2D,
    f: FighterState,
    flashing: boolean,
  ): void {
    const cfg = CHARACTERS[f.charId];
    const progress = f.actionTotal > 0 ? Math.min(1, f.actionFrame / f.actionTotal) : 0;

    // Ground shadow
    const airRatio = Math.max(0.35, 1 - (GROUND_Y - f.y) / 260);
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.ellipse(f.x, GROUND_Y + 4, 30 * airRatio, 8 * airRatio, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(f.facing, 1);

    // Dodge transparency flicker
    if (f.action === 'dodge') {
      ctx.globalAlpha = 0.58;
    }

    // Body tilt & bob
    let bodyTilt = 0;
    let bobY = Math.sin(this.elapsedSec * 5 + f.slot) * 2.5;
    if (f.action === 'move') {
      bodyTilt = 0.14;
      bobY = Math.abs(Math.sin(this.elapsedSec * 15)) * -6;
    } else if (f.action === 'attack') {
      bodyTilt = 0.22;
      bobY = -2;
    } else if (f.action === 'skill' || f.action === 'ult') {
      bodyTilt = 0.28;
      bobY = -4;
    } else if (f.action === 'hit') {
      bodyTilt = -0.32;
      bobY = -4;
    } else if (f.action === 'ko') {
      ctx.translate(0, -18);
      ctx.rotate(-Math.PI * 0.48);
      bobY = 0;
    } else if (f.action === 'block') {
      bodyTilt = -0.06;
      bobY = 3;
    }

    // Subtle energy aura when Ult is ready (100%)
    if (f.energy >= f.maxEnergy && f.action !== 'ko') {
      ctx.save();
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsedSec * 10);
      const aura = ctx.createRadialGradient(0, -56, 12, 0, -56, 62 + pulse * 10);
      aura.addColorStop(0, `${cfg.colors.accent}55`);
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, -56, 68, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const bodyCol = flashing ? '#ffffff' : cfg.colors.primary;
    const trimCol = flashing ? '#ffffff' : cfg.colors.secondary;
    const accentCol = flashing ? '#ffffff' : cfg.colors.accent;
    const scarfCol = flashing ? '#ffffff' : cfg.colors.glow;

    // Legs
    const stride =
      f.action === 'move'
        ? Math.sin(this.elapsedSec * 16) * 18
        : f.action === 'jump'
          ? 12
          : f.action === 'attack' || f.action === 'skill'
            ? 16
            : 8;

    ctx.lineCap = 'round';
    ctx.lineWidth = 11;
    // Back leg
    ctx.strokeStyle = '#0b1120';
    ctx.beginPath();
    ctx.moveTo(-4, -44 + bobY);
    ctx.lineTo(-10 - stride * 0.6, -20 + bobY * 0.5);
    ctx.lineTo(-12 - stride, -4);
    ctx.stroke();

    // Front leg
    ctx.strokeStyle = bodyCol;
    ctx.beginPath();
    ctx.moveTo(4, -44 + bobY);
    ctx.lineTo(10 + stride * 0.6, -20 + bobY * 0.5);
    ctx.lineTo(12 + stride, -4);
    ctx.stroke();

    // Torso group
    ctx.save();
    ctx.translate(0, -44 + bobY);
    ctx.rotate(bodyTilt);

    // Flowing scarf / ribbon behind back
    const wave = Math.sin(this.elapsedSec * 11 + f.slot * 2) * 8;
    ctx.strokeStyle = scarfCol;
    ctx.lineWidth = f.charId === 'qingying' ? 7 : 5;
    ctx.beginPath();
    ctx.moveTo(-4, -34);
    ctx.quadraticCurveTo(-28, -30 + wave, -48, -18 - wave * 0.6);
    ctx.stroke();

    // Coat / Tunic torso
    ctx.fillStyle = bodyCol;
    ctx.beginPath();
    ctx.roundRect(-15, -38, 30, 42, 9);
    ctx.fill();

    // Martial sash / vest accent
    ctx.fillStyle = trimCol;
    ctx.fillRect(-15, -10, 30, 8);
    ctx.beginPath();
    ctx.moveTo(-12, -38);
    ctx.lineTo(0, -22);
    ctx.lineTo(12, -38);
    ctx.closePath();
    ctx.fill();

    // Head
    ctx.fillStyle = flashing ? '#ffffff' : '#f1f5f9';
    ctx.beginPath();
    ctx.arc(0, -52, 14, 0, Math.PI * 2);
    ctx.fill();

    // Hair / Headband silhouette
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(-1, -55, 14.5, Math.PI * 0.95, Math.PI * 2.08);
    ctx.fill();

    // Headband or golden brow glow
    ctx.fillStyle = f.charId === 'qingying' ? '#ef4444' : '#fbbf24';
    ctx.fillRect(-13, -57, 26, 4);

    // Glowing fighter eye
    ctx.fillStyle = accentCol;
    ctx.beginPath();
    ctx.ellipse(6, -51, 3.2, 1.8, -0.1, 0, Math.PI * 2);
    ctx.fill();

    // Front Arm & Weapon/Qi Strike Pose
    const isStriking =
      f.action === 'attack' || f.action === 'skill' || f.action === 'ult';
    ctx.strokeStyle = bodyCol;
    ctx.lineWidth = 9;
    ctx.beginPath();
    if (f.action === 'block') {
      ctx.moveTo(4, -28);
      ctx.lineTo(18, -32);
      ctx.lineTo(16, -48);
    } else if (isStriking) {
      const swingReach = 34 + Math.sin(progress * Math.PI) * 14;
      const swingY = f.attackStep === 1 ? -14 : f.attackStep === 2 ? -34 : -26;
      ctx.moveTo(4, -28);
      ctx.lineTo(swingReach, swingY);
    } else {
      ctx.moveTo(4, -28);
      ctx.lineTo(18, -18);
      ctx.lineTo(24, -26);
    }
    ctx.stroke();

    // Weapon / Qi Fist visual
    if (f.charId === 'qingying') {
      // Glowing ninja blade
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 3.5;
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      if (isStriking) {
        ctx.moveTo(28, -24);
        ctx.lineTo(66, f.attackStep === 1 ? -6 : -36);
      } else {
        ctx.moveTo(22, -24);
        ctx.lineTo(44, -40);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    } else {
      // Jinxuan glowing golden Qi palm
      ctx.fillStyle = '#fde047';
      ctx.shadowColor = '#f59e0b';
      ctx.shadowBlur = 14;
      ctx.beginPath();
      const handX = isStriking ? 42 : 24;
      const handY = isStriking ? -26 : -25;
      ctx.arc(handX, handY, isStriking ? 9 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // Attack Slash Arc VFX
    if (f.action === 'attack' && progress >= 0.22 && progress <= 0.72) {
      ctx.save();
      ctx.strokeStyle = accentCol;
      ctx.shadowColor = accentCol;
      ctx.shadowBlur = 16;
      ctx.lineWidth = f.attackStep === 2 ? 10 : 7;
      ctx.globalAlpha = 1 - Math.abs(progress - 0.45) * 2.5;
      ctx.beginPath();
      if (f.attackStep === 0) {
        ctx.arc(18, -24, 58, -1.1, 0.75);
      } else if (f.attackStep === 1) {
        ctx.arc(20, -18, 56, -0.5, 1.15);
      } else {
        ctx.arc(16, -28, 68, -1.4, 1.1);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Dash Slash Skill trail for Qingying
    if (f.action === 'skill' && f.charId === 'qingying' && progress >= 0.18 && progress <= 0.75) {
      ctx.save();
      ctx.strokeStyle = '#38bdf8';
      ctx.shadowColor = '#38bdf8';
      ctx.shadowBlur = 22;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(22, -22, 74, -1.35, 1.15);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.restore();
    }

    // Block Shield VFX
    if (f.action === 'block') {
      ctx.save();
      ctx.strokeStyle = f.charId === 'qingying' ? '#38bdf8' : '#fbbf24';
      ctx.fillStyle =
        f.charId === 'qingying'
          ? 'rgba(56, 189, 248, 0.18)'
          : 'rgba(251, 191, 36, 0.22)';
      ctx.lineWidth = 3.5;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(24, -22, 42, -Math.PI * 0.46, Math.PI * 0.46);
      ctx.lineTo(14, 16);
      ctx.arc(16, -22, 34, Math.PI * 0.42, -Math.PI * 0.42, true);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // end torso
    ctx.restore(); // end fighter

    // "你" indicator floating gently above local player's fighter
    if (f.slot === this.mySlot && f.action !== 'ko') {
      const floatY = f.y - 126 + Math.sin(this.elapsedSec * 6) * 3;
      ctx.save();
      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(f.x - 16, floatY - 16, 32, 18, 9);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#e0f2fe';
      ctx.font = '800 11px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('你', f.x, floatY - 3);

      // tiny downward arrow
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(f.x - 4, floatY + 3);
      ctx.lineTo(f.x + 4, floatY + 3);
      ctx.lineTo(f.x, floatY + 8);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawActiveUltOverlay(
    ctx: CanvasRenderingContext2D,
    f: FighterState,
  ): void {
    if (f.action !== 'ult') return;
    const cfg = CHARACTERS[f.charId];
    if (f.actionFrame > cfg.ult.active + 2) return;

    ctx.save();
    if (cfg.ult.kind === 'spiral_rush') {
      // Giant spiraling wind-lightning vortex in front of Qingying
      const cx = f.x + f.facing * 56;
      const cy = f.y - 58;
      const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 78);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, '#38bdf8');
      grad.addColorStop(0.75, 'rgba(37, 99, 235, 0.45)');
      grad.addColorStop(1, 'rgba(37, 99, 235, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 78, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        const rot = this.elapsedSec * 18 + i * 2.1;
        ctx.beginPath();
        ctx.arc(cx, cy, 24 + i * 16, rot, rot + 2.2);
        ctx.stroke();
      }
    } else {
      // 3 towering golden thunder pillars crashing down ahead of Jinxuan
      const offsets = [90, 210, 330];
      for (let i = 0; i < offsets.length; i++) {
        const px = Math.max(
          STAGE_LEFT,
          Math.min(STAGE_RIGHT, f.x + f.facing * offsets[i]),
        );
        const pillarW = 48 + Math.sin(this.elapsedSec * 40 + i) * 8;
        const grad = ctx.createLinearGradient(px - pillarW, 0, px + pillarW, 0);
        grad.addColorStop(0, 'rgba(251, 191, 36, 0)');
        grad.addColorStop(0.35, 'rgba(251, 191, 36, 0.65)');
        grad.addColorStop(0.5, '#ffffff');
        grad.addColorStop(0.65, 'rgba(251, 191, 36, 0.65)');
        grad.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(px - pillarW, 20, pillarW * 2, GROUND_Y - 20);

        // Jagged inner lightning bolt
        ctx.strokeStyle = '#fef9c3';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(px, 20);
        for (let y = 70; y <= GROUND_Y; y += 52) {
          ctx.lineTo(px + (Math.random() - 0.5) * 28, y);
        }
        ctx.stroke();

        // Ground impact flare
        ctx.fillStyle = 'rgba(254, 240, 138, 0.75)';
        ctx.beginPath();
        ctx.ellipse(px, GROUND_Y, 46, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawProjectile(
    ctx: CanvasRenderingContext2D,
    p: ProjectileState,
  ): void {
    ctx.save();
    const dir = p.vx >= 0 ? 1 : -1;

    // Energy tail
    const tailGrad = ctx.createLinearGradient(p.x - dir * 70, p.y, p.x, p.y);
    tailGrad.addColorStop(0, 'rgba(251, 191, 36, 0)');
    tailGrad.addColorStop(1, 'rgba(251, 191, 36, 0.85)');
    ctx.fillStyle = tailGrad;
    ctx.beginPath();
    ctx.moveTo(p.x - dir * 72, p.y);
    ctx.lineTo(p.x, p.y - p.radius * 0.85);
    ctx.lineTo(p.x, p.y + p.radius * 0.85);
    ctx.closePath();
    ctx.fill();

    // Glowing thunder orb core
    const orbGrad = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.radius * 1.35);
    orbGrad.addColorStop(0, '#ffffff');
    orbGrad.addColorStop(0.45, '#fde047');
    orbGrad.addColorStop(0.85, 'rgba(245, 158, 11, 0.55)');
    orbGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = orbGrad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * 1.35, 0, Math.PI * 2);
    ctx.fill();

    // Crackling sparks around orb
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 2;
    for (let i = 0; i < 3; i++) {
      const a = this.elapsedSec * 22 + i * 2.1;
      ctx.beginPath();
      ctx.moveTo(p.x + Math.cos(a) * 10, p.y + Math.sin(a) * 10);
      ctx.lineTo(p.x + Math.cos(a + 0.4) * 26, p.y + Math.sin(a + 0.4) * 26);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D): void {
    for (const s of this.shockwaves) {
      const progress = 1 - s.life / s.maxLife;
      const r = s.radius + (s.maxRadius - s.radius) * progress;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.globalAlpha = Math.max(0, 1 - progress);
      ctx.lineWidth = Math.max(1.5, 6 * (1 - progress));
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    for (const t of this.texts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (t.life / t.maxLife) * 1.4);
      ctx.font = `900 ${Math.round(22 * t.scale)}px "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.strokeStyle = 'rgba(2, 6, 23, 0.9)';
      ctx.lineWidth = 4;
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }
  }
}
