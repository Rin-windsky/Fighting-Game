export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const STAGE_WIDTH = 960;
export const STAGE_HEIGHT = 540;
export const GROUND_Y = 392;
export const STAGE_LEFT = 90;
export const STAGE_RIGHT = STAGE_WIDTH - 90;

export const ROUND_SECONDS = 60;
export const ROUND_FRAMES = ROUND_SECONDS * TICK_RATE;
export const WINS_REQUIRED = 2;

export const InputBit = {
  LEFT: 1 << 0,
  RIGHT: 1 << 1,
  JUMP: 1 << 2,
  ATTACK: 1 << 3,
  BLOCK: 1 << 4,
  DODGE: 1 << 5,
  SKILL: 1 << 6,
  ULT: 1 << 7,
} as const;

export type CharacterId = 'qingying' | 'jinxuan';
export type PlayerSlot = 0 | 1;

export type FighterAction =
  | 'idle'
  | 'move'
  | 'jump'
  | 'attack'
  | 'block'
  | 'dodge'
  | 'skill'
  | 'ult'
  | 'hit'
  | 'ko';

export interface FighterState {
  slot: PlayerSlot;
  charId: CharacterId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  action: FighterAction;
  actionFrame: number;
  actionTotal: number;
  attackStep: 0 | 1 | 2;
  dodgeCd: number;
  dodgeMaxCd: number;
  skillCd: number;
  skillMaxCd: number;
  invulnFrames: number;
  wins: number;
  grounded: boolean;
}

export interface ProjectileState {
  id: number;
  owner: PlayerSlot;
  charId: CharacterId;
  x: number;
  y: number;
  vx: number;
  radius: number;
  life: number;
  maxLife: number;
}

export type CombatEvent =
  | {
      type: 'hit';
      attacker: PlayerSlot;
      defender: PlayerSlot;
      x: number;
      y: number;
      damage: number;
      blocked: boolean;
      heavy: boolean;
      move: 'attack' | 'skill' | 'ult';
    }
  | {
      type: 'dodge';
      slot: PlayerSlot;
      x: number;
      y: number;
      facing: 1 | -1;
    }
  | {
      type: 'skill';
      slot: PlayerSlot;
      charId: CharacterId;
      x: number;
      y: number;
      facing: 1 | -1;
    }
  | {
      type: 'ult';
      slot: PlayerSlot;
      charId: CharacterId;
      x: number;
      y: number;
      facing: 1 | -1;
    }
  | {
      type: 'jump';
      slot: PlayerSlot;
      x: number;
      y: number;
    }
  | {
      type: 'round_start';
      round: number;
    }
  | {
      type: 'ko';
      winner: PlayerSlot | -1;
      reason: 'ko' | 'timeout';
    };

export type MatchPhase = 'countdown' | 'fighting' | 'round_over' | 'match_over';

export interface MatchSnapshot {
  tick: number;
  phase: MatchPhase;
  round: number;
  timerFrames: number;
  ultFreezeFrames: number;
  ultCaster: PlayerSlot | -1;
  roundWinner: PlayerSlot | -1;
  roundReason: 'ko' | 'timeout' | null;
  matchWinner: PlayerSlot | -1;
  fighters: [FighterState, FighterState];
  projectiles: ProjectileState[];
  events: CombatEvent[];
}

export type RoomPhase = 'waiting' | 'playing' | 'finished';

export interface RoomPlayerInfo {
  slot: PlayerSlot;
  connected: boolean;
  charId: CharacterId;
  ready: boolean;
  rematch: boolean;
}

export interface RoomStatePayload {
  code: string;
  phase: RoomPhase;
  yourSlot: PlayerSlot;
  token: string;
  players: [RoomPlayerInfo | null, RoomPlayerInfo | null];
}

export type ClientMessage =
  | { type: 'create_room'; charId?: CharacterId }
  | { type: 'join_room'; code: string; charId?: CharacterId; token?: string }
  | { type: 'select_char'; charId: CharacterId }
  | { type: 'set_ready'; ready: boolean }
  | { type: 'input'; mask: number; seq?: number }
  | { type: 'rematch' }
  | { type: 'leave_room' }
  | { type: 'ping'; t: number };

export type ServerMessage =
  | { type: 'room_state'; room: RoomStatePayload }
  | { type: 'snapshot'; snapshot: MatchSnapshot }
  | { type: 'opponent_status'; connected: boolean }
  | { type: 'error'; message: string; code?: string }
  | { type: 'pong'; t: number };
