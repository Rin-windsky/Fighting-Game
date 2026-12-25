import type { CharacterId } from './types.js';

export interface CharacterConfig {
  id: CharacterId;
  name: string;
  title: string;
  tagline: string;
  skillName: string;
  ultName: string;
  colors: {
    primary: string;
    secondary: string;
    accent: string;
    glow: string;
  };
  maxHp: number;
  maxEnergy: number;
  moveSpeed: number;
  jumpVel: number;
  gravity: number;
  attack: {
    startup: number;
    active: number;
    recovery: number;
    range: number;
    damage: number;
    finisherDamage: number;
    knockback: number;
    energyGain: number;
  };
  dodge: {
    duration: number;
    invuln: number;
    speed: number;
    cooldown: number;
  };
  skill: {
    kind: 'dash_slash' | 'projectile';
    startup: number;
    active: number;
    recovery: number;
    cooldown: number;
    damage: number;
    knockback: number;
    energyGain: number;
    speed: number;
    range: number;
  };
  ult: {
    kind: 'spiral_rush' | 'thunder_pillars';
    freeze: number;
    active: number;
    recovery: number;
    damage: number;
    chipDamage: number;
    knockback: number;
    speed: number;
    range: number;
  };
}

export const CHARACTERS: Record<CharacterId, CharacterConfig> = {
  qingying: {
    id: 'qingying',
    name: '青影',
    title: '疾风忍影',
    tagline: '突进斩击 · 灵动快攻',
    skillName: '疾风瞬斩',
    ultName: '风雷螺旋冲击',
    colors: {
      primary: '#162847',
      secondary: '#2563eb',
      accent: '#38bdf8',
      glow: '#e11d48',
    },
    maxHp: 100,
    maxEnergy: 100,
    moveSpeed: 355,
    jumpVel: -710,
    gravity: 1960,
    attack: {
      startup: 5,
      active: 5,
      recovery: 8,
      range: 86,
      damage: 9,
      finisherDamage: 12,
      knockback: 220,
      energyGain: 12,
    },
    dodge: {
      duration: 12,
      invuln: 14,
      speed: 780,
      cooldown: 150, // 2.5s
    },
    skill: {
      kind: 'dash_slash',
      startup: 6,
      active: 11,
      recovery: 11,
      cooldown: 240, // 4.0s
      damage: 18,
      knockback: 390,
      energyGain: 18,
      speed: 780,
      range: 92,
    },
    ult: {
      kind: 'spiral_rush',
      freeze: 22,
      active: 18,
      recovery: 16,
      damage: 34,
      chipDamage: 10,
      knockback: 560,
      speed: 880,
      range: 120,
    },
  },
  jinxuan: {
    id: 'jinxuan',
    name: '金玄',
    title: '雷法异人',
    tagline: '远程雷波 · 稳健爆发',
    skillName: '掌心雷光波',
    ultName: '天罡落雷爆发',
    colors: {
      primary: '#1f1d2b',
      secondary: '#d97706',
      accent: '#fbbf24',
      glow: '#fde047',
    },
    maxHp: 100,
    maxEnergy: 100,
    moveSpeed: 335,
    jumpVel: -700,
    gravity: 1960,
    attack: {
      startup: 6,
      active: 5,
      recovery: 8,
      range: 90,
      damage: 10,
      finisherDamage: 13,
      knockback: 235,
      energyGain: 12,
    },
    dodge: {
      duration: 12,
      invuln: 14,
      speed: 760,
      cooldown: 150, // 2.5s
    },
    skill: {
      kind: 'projectile',
      startup: 8,
      active: 4,
      recovery: 13,
      cooldown: 240, // 4.0s
      damage: 17,
      knockback: 340,
      energyGain: 18,
      speed: 740,
      range: 24,
    },
    ult: {
      kind: 'thunder_pillars',
      freeze: 22,
      active: 16,
      recovery: 18,
      damage: 34,
      chipDamage: 10,
      knockback: 520,
      speed: 0,
      range: 390,
    },
  },
};

export const CHARACTER_LIST: CharacterConfig[] = [
  CHARACTERS.qingying,
  CHARACTERS.jinxuan,
];

export function isValidCharacterId(value: unknown): value is CharacterId {
  return value === 'qingying' || value === 'jinxuan';
}
