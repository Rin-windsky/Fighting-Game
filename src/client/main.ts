import './style.css';
import { CHARACTERS } from '../shared/characters.js';
import {
  TICK_RATE,
  type CharacterId,
  type MatchSnapshot,
  type RoomStatePayload,
  type ServerMessage,
} from '../shared/types.js';
import { SoundFX } from './audio.js';
import { TouchControls } from './controls.js';
import { NetClient, type ConnectionStatus } from './net.js';
import { FightRenderer } from './renderer.js';

const SESSION_KEY = 'shadow_clash_session';

interface SavedSession {
  code: string;
  token: string;
}

// DOM References
const screenLobby = document.getElementById('screen-lobby')!;
const screenRoom = document.getElementById('screen-room')!;
const screenBattle = document.getElementById('screen-battle')!;
const toastEl = document.getElementById('toast')!;
const rotateHint = document.getElementById('rotate-hint')!;

const connPill = document.getElementById('conn-pill')!;
const connText = document.getElementById('conn-text')!;
const btnCreateRoom = document.getElementById('btn-create-room') as HTMLButtonElement;
const roomCodeInput = document.getElementById('room-code-input') as HTMLInputElement;
const btnJoinRoom = document.getElementById('btn-join-room') as HTMLButtonElement;

const roomCodeDisplay = document.getElementById('room-code-display')!;
const btnCopyLink = document.getElementById('btn-copy-link') as HTMLButtonElement;
const btnLeaveRoom = document.getElementById('btn-leave-room') as HTMLButtonElement;
const btnReady = document.getElementById('btn-ready') as HTMLButtonElement;
const roomHint = document.getElementById('room-hint')!;
const charCards = Array.from(document.querySelectorAll<HTMLButtonElement>('.char-card'));

const hudRound = document.getElementById('hud-round')!;
const hudTimer = document.getElementById('hud-timer')!;
const hudPing = document.getElementById('hud-ping')!;
const battleBanner = document.getElementById('battle-banner')!;
const opponentBanner = document.getElementById('opponent-banner')!;
const btnMute = document.getElementById('btn-mute') as HTMLButtonElement;
const btnFullscreen = document.getElementById('btn-fullscreen') as HTMLButtonElement;
const btnFullscreenHint = document.getElementById('btn-fullscreen-hint') as HTMLButtonElement;

const btnUlt = document.getElementById('btn-ult') as HTMLButtonElement;
const ultSub = document.getElementById('ult-sub')!;
const cdDodge = document.getElementById('cd-dodge')!;
const cdSkill = document.getElementById('cd-skill')!;

const overlayResult = document.getElementById('overlay-result')!;
const resultTitle = document.getElementById('result-title')!;
const resultScore = document.getElementById('result-score')!;
const resultSub = document.getElementById('result-sub')!;
const btnRematch = document.getElementById('btn-rematch') as HTMLButtonElement;
const btnResultLeave = document.getElementById('btn-result-leave') as HTMLButtonElement;
const rematchHint = document.getElementById('rematch-hint')!;
const resultCharBtns = Array.from(
  document.querySelectorAll<HTMLButtonElement>('[data-result-char]'),
);

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;

// App State
const sound = new SoundFX();
const renderer = new FightRenderer(canvas);
let currentRoom: RoomStatePayload | null = null;
let lastSnapshot: MatchSnapshot | null = null;
let lastBannerText = '';
let lastCountdownStep = -1;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let pendingUrlRoomCode: string | null = extractRoomFromUrl();

const controls = new TouchControls(
  (mask) => {
    if (currentRoom?.phase === 'playing') {
      net.send({ type: 'input', mask });
    }
  },
  () => {
    sound.unlock();
  },
);

const net = new NetClient({
  onStatus: handleConnStatus,
  onMessage: handleServerMessage,
  onPing: (ms) => {
    hudPing.textContent = `${ms}ms`;
    hudPing.classList.remove('warn', 'bad');
    if (ms > 180) hudPing.classList.add('bad');
    else if (ms > 90) hudPing.classList.add('warn');
  },
});

// ==================== EVENT BINDINGS ====================

btnCreateRoom.addEventListener('click', () => {
  sound.unlock();
  net.send({ type: 'create_room', charId: 'qingying' });
});

btnJoinRoom.addEventListener('click', () => {
  sound.unlock();
  const code = roomCodeInput.value.replace(/\D/g, '').trim();
  if (code.length < 4) {
    showToast('请输入 4 位数字房间号', 'error');
    return;
  }
  joinRoomByCode(code);
});

roomCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    btnJoinRoom.click();
  }
});

btnCopyLink.addEventListener('click', async () => {
  if (!currentRoom) return;
  const inviteUrl = `${location.origin}/?room=${currentRoom.code}`;
  const ok = await copyTextToClipboard(inviteUrl);
  if (ok) {
    btnCopyLink.textContent = '✓ 已复制链接！发给好友吧';
    btnCopyLink.classList.add('copied');
    showToast(`邀请链接已复制（房间 ${currentRoom.code}）`, 'success');
    setTimeout(() => {
      btnCopyLink.textContent = '🔗 复制邀请链接';
      btnCopyLink.classList.remove('copied');
    }, 2200);
  } else {
    showToast(`请手动发送房号：${currentRoom.code}`, 'info');
  }
});

btnLeaveRoom.addEventListener('click', leaveCurrentRoom);
btnResultLeave.addEventListener('click', leaveCurrentRoom);

for (const card of charCards) {
  card.addEventListener('click', () => {
    sound.unlock();
    const charId = card.dataset.char as CharacterId;
    net.send({ type: 'select_char', charId });
  });
}

for (const btn of resultCharBtns) {
  btn.addEventListener('click', () => {
    sound.unlock();
    const charId = btn.dataset.resultChar as CharacterId;
    net.send({ type: 'select_char', charId });
  });
}

btnReady.addEventListener('click', () => {
  sound.unlock();
  if (!currentRoom) return;
  const me = currentRoom.players[currentRoom.yourSlot];
  if (!me) return;
  requestLandscapeFullscreen();
  net.send({ type: 'set_ready', ready: !me.ready });
});

btnRematch.addEventListener('click', () => {
  sound.unlock();
  if (!currentRoom) return;
  net.send({ type: 'rematch' });
});

btnMute.addEventListener('click', () => {
  const muted = sound.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
});

btnFullscreen.addEventListener('click', requestLandscapeFullscreen);
btnFullscreenHint.addEventListener('click', requestLandscapeFullscreen);

window.addEventListener('resize', updateOrientationHint);
window.addEventListener('orientationchange', updateOrientationHint);

// ==================== NETWORK HANDLERS ====================

function handleConnStatus(status: ConnectionStatus): void {
  connPill.classList.remove('connecting', 'connected');

  if (status === 'connected') {
    connPill.classList.add('connected');
    connText.textContent = '服务器已连接，随时开打';
    btnCreateRoom.disabled = false;
    btnJoinRoom.disabled = false;

    // 1. Reconnect to active room if we had a session
    const active = currentRoom
      ? { code: currentRoom.code, token: currentRoom.token }
      : loadSession();

    if (pendingUrlRoomCode) {
      const code = pendingUrlRoomCode;
      pendingUrlRoomCode = null;
      const matchingToken = active && active.code === code ? active.token : undefined;
      net.send({ type: 'join_room', code, token: matchingToken });
    } else if (active) {
      net.send({ type: 'join_room', code: active.code, token: active.token });
    }
    return;
  }

  btnCreateRoom.disabled = true;
  btnJoinRoom.disabled = true;
  connPill.classList.add('connecting');

  if (status === 'waking') {
    connText.textContent = '免费云端服务器唤醒中（首次约需 20-40 秒）…';
    showToast('服务器正在唤醒中，请稍等片刻…', 'info', 4500);
  } else if (status === 'reconnecting') {
    connText.textContent = '网络波动，正在自动重连…';
    if (currentRoom) {
      showToast('连接中断，正在尝试重连房间…', 'error', 3000);
    }
  } else {
    connText.textContent = '正在连接服务器…';
  }
}

function handleServerMessage(msg: ServerMessage): void {
  switch (msg.type) {
    case 'room_state':
      applyRoomState(msg.room);
      return;
    case 'snapshot':
      applySnapshot(msg.snapshot);
      return;
    case 'opponent_status':
      opponentBanner.classList.toggle('hidden', msg.connected);
      return;
    case 'error':
      showToast(msg.message, 'error', 3600);
      if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL') {
        clearSession();
        if (!currentRoom) {
          syncUrlRoomCode(null);
        }
      }
      return;
  }
}

// ==================== UI STATE RENDERING ====================

function applyRoomState(room: RoomStatePayload): void {
  const prevPhase = currentRoom?.phase;
  currentRoom = room;
  saveSession({ code: room.code, token: room.token });
  syncUrlRoomCode(room.code);
  renderer.setMySlot(room.yourSlot);

  if (room.phase === 'waiting') {
    controls.setEnabled(false);
    renderer.stop();
    overlayResult.classList.add('hidden');
    opponentBanner.classList.add('hidden');
    showScreen('room');
    renderRoomLobby(room);
    return;
  }

  if (room.phase === 'playing') {
    if (prevPhase !== 'playing') {
      renderer.reset();
      renderer.resize();
      renderer.start();
      lastBannerText = '';
      lastCountdownStep = -1;
      opponentBanner.classList.add('hidden');
    }
    overlayResult.classList.add('hidden');
    showScreen('battle');
    controls.setEnabled(true);
    return;
  }

  if (room.phase === 'finished') {
    controls.setEnabled(false);
    showScreen('battle');
    renderResultOverlay(room);
  }
}

function renderRoomLobby(room: RoomStatePayload): void {
  roomCodeDisplay.textContent = room.code;
  const me = room.players[room.yourSlot];
  const opp = room.players[room.yourSlot === 0 ? 1 : 0];

  for (const slot of [0, 1] as const) {
    const p = room.players[slot];
    const card = document.getElementById(`slot-card-${slot}`)!;
    const nameEl = document.getElementById(`slot-name-${slot}`)!;
    const charEl = document.getElementById(`slot-char-${slot}`)!;
    const statusEl = document.getElementById(`slot-status-${slot}`)!;

    card.classList.toggle('is-me', slot === room.yourSlot);
    card.classList.toggle('is-ready', Boolean(p?.ready));

    if (!p) {
      nameEl.textContent = '等待好友点链接加入…';
      charEl.textContent = '—';
      statusEl.textContent = '空位';
    } else {
      nameEl.textContent = slot === room.yourSlot ? '你' : '好友';
      const cfg = CHARACTERS[p.charId];
      charEl.textContent = `${cfg.name} · ${cfg.title}`;
      statusEl.textContent = !p.connected
        ? '重连中…'
        : p.ready
          ? '✓ 已准备'
          : '选角中…';
    }
  }

  // Highlight selected character
  for (const card of charCards) {
    card.classList.toggle('selected', card.dataset.char === me?.charId);
  }

  if (!opp) {
    btnReady.textContent = me?.ready ? '已准备（等好友进房）' : '先点准备';
    roomHint.textContent = '点上方「复制邀请链接」发到微信/QQ，好友点开即可进房';
  } else if (me?.ready) {
    btnReady.textContent = '取消准备';
    roomHint.textContent = opp.ready ? '即将开打！' : '已准备，等待好友点击准备…';
  } else {
    btnReady.textContent = '准备开打';
    roomHint.textContent = opp.ready ? '好友已准备，点「准备开打」马上开始！' : '选好角色后，双方点准备立即开打';
  }
}

function applySnapshot(snap: MatchSnapshot): void {
  lastSnapshot = snap;
  renderer.pushSnapshot(snap);

  // Trigger Sound FX from authoritative events
  for (const ev of snap.events) {
    switch (ev.type) {
      case 'hit':
        sound.playHit(ev.heavy, ev.blocked);
        break;
      case 'dodge':
        sound.playDodge();
        break;
      case 'jump':
        sound.playJump();
        break;
      case 'skill':
        sound.playSkill(ev.charId);
        break;
      case 'ult':
        sound.playUlt();
        break;
      case 'ko':
        sound.playKO();
        break;
    }
  }

  // Update HUD Bars for both fighters
  const mySlot = currentRoom?.yourSlot ?? 0;
  for (const slot of [0, 1] as const) {
    const f = snap.fighters[slot];
    const cfg = CHARACTERS[f.charId];
    const nameEl = document.getElementById(`hud-name-${slot}`)!;
    const hpEl = document.getElementById(`hud-hp-${slot}`)!;
    const hpTrailEl = document.getElementById(`hud-hp-trail-${slot}`)!;
    const enEl = document.getElementById(`hud-en-${slot}`)!;
    const enTextEl = document.getElementById(`hud-en-text-${slot}`)!;
    const winsContainer = document.getElementById(`hud-wins-${slot}`)!;

    nameEl.textContent = slot === mySlot ? `${cfg.name} (你)` : `${cfg.name} (好友)`;
    const hpPct = Math.max(0, Math.min(100, (f.hp / f.maxHp) * 100));
    hpEl.style.width = `${hpPct}%`;
    hpTrailEl.style.width = `${hpPct}%`;
    hpEl.classList.toggle('low', hpPct <= 25);

    const enPct = Math.max(0, Math.min(100, Math.floor((f.energy / f.maxEnergy) * 100)));
    enEl.style.width = `${enPct}%`;
    enTextEl.textContent = enPct >= 100 ? '大招就绪!' : `${enPct}%`;
    enEl.parentElement?.classList.toggle('full', enPct >= 100);

    const dots = winsContainer.querySelectorAll('.win-dot');
    dots.forEach((dot, idx) => {
      dot.classList.toggle('filled', idx < f.wins);
    });
  }

  // Update Round & Timer
  hudRound.textContent = `第 ${snap.round} 局`;
  if (snap.phase === 'fighting') {
    hudTimer.textContent = String(Math.max(0, Math.ceil(snap.timerFrames / TICK_RATE)));
  } else if (snap.phase === 'countdown') {
    hudTimer.textContent = '60';
  }

  // Update local player's touch cooldown badges & ult glow
  const me = snap.fighters[mySlot];
  updateCooldownBadge(cdDodge, me.dodgeCd);
  updateCooldownBadge(cdSkill, me.skillCd);

  const myEn = Math.floor((me.energy / me.maxEnergy) * 100);
  const ultReady = myEn >= 100;
  btnUlt.classList.toggle('ready', ultReady);
  ultSub.textContent = ultReady ? '满!' : `${myEn}%`;

  // Update center dramatic banner
  if (snap.phase === 'countdown') {
    const secLeft = Math.ceil(snap.timerFrames / 36);
    const label =
      secLeft >= 4
        ? `第 ${snap.round} 局`
        : secLeft > 1
          ? String(secLeft - 1)
          : '开打!';
    if (secLeft !== lastCountdownStep) {
      lastCountdownStep = secLeft;
      if (secLeft <= 3 && secLeft >= 1) {
        sound.playRoundChime(secLeft === 1);
      }
    }
    setBanner(label);
  } else if (snap.phase === 'round_over') {
    const label = snap.roundReason === 'timeout' ? '时间到!' : 'K.O.!';
    setBanner(label);
  } else {
    setBanner('');
  }

  if (snap.phase === 'match_over' && currentRoom) {
    updateResultScores(snap, currentRoom.yourSlot);
  }
}

function updateCooldownBadge(el: HTMLElement, framesLeft: number): void {
  if (framesLeft > 0) {
    el.classList.add('cooling');
    el.textContent = (framesLeft / TICK_RATE).toFixed(1);
  } else {
    el.classList.remove('cooling');
    el.textContent = '';
  }
}

function setBanner(text: string): void {
  if (text === lastBannerText) return;
  lastBannerText = text;
  if (!text) {
    battleBanner.classList.add('hidden');
    battleBanner.textContent = '';
  } else {
    battleBanner.textContent = text;
    battleBanner.classList.remove('hidden');
  }
}

function updateResultScores(snap: MatchSnapshot, mySlot: 0 | 1): void {
  const myWins = snap.fighters[mySlot].wins;
  const oppWins = snap.fighters[mySlot === 0 ? 1 : 0].wins;
  resultScore.textContent = `${myWins} : ${oppWins}`;

  if (snap.matchWinner === mySlot) {
    resultTitle.textContent = '胜利！';
    resultTitle.classList.remove('lose');
    resultSub.textContent = '漂亮！拿下本场对决';
  } else if (snap.matchWinner === -1) {
    resultTitle.textContent = '平局';
    resultTitle.classList.remove('lose');
    resultSub.textContent = '旗鼓相当！';
  } else {
    resultTitle.textContent = '惜败';
    resultTitle.classList.add('lose');
    resultSub.textContent = '再来一局找回场子！';
  }
}

function renderResultOverlay(room: RoomStatePayload): void {
  overlayResult.classList.remove('hidden');
  setBanner('');
  if (lastSnapshot) {
    updateResultScores(lastSnapshot, room.yourSlot);
  }

  const me = room.players[room.yourSlot];
  const opp = room.players[room.yourSlot === 0 ? 1 : 0];

  for (const btn of resultCharBtns) {
    btn.classList.toggle('selected', btn.dataset.resultChar === me?.charId);
  }

  if (!opp || !opp.connected) {
    btnRematch.disabled = true;
    rematchHint.textContent = '好友已离开房间';
  } else if (me?.rematch) {
    btnRematch.disabled = true;
    btnRematch.textContent = '已点击再来一局';
    rematchHint.textContent = '等待好友确认再来一局…';
  } else {
    btnRematch.disabled = false;
    btnRematch.textContent = '再来一局';
    rematchHint.textContent = opp.rematch ? '好友想再打一局，点上方立刻重开！' : '';
  }
}

// ==================== HELPERS ====================

function joinRoomByCode(code: string): void {
  const saved = loadSession();
  const token = saved && saved.code === code ? saved.token : undefined;
  net.send({ type: 'join_room', code, token });
}

function leaveCurrentRoom(): void {
  net.send({ type: 'leave_room' });
  currentRoom = null;
  clearSession();
  syncUrlRoomCode(null);
  controls.setEnabled(false);
  renderer.stop();
  overlayResult.classList.add('hidden');
  opponentBanner.classList.add('hidden');
  showScreen('lobby');
}

function showScreen(target: 'lobby' | 'room' | 'battle'): void {
  screenLobby.classList.toggle('hidden', target !== 'lobby');
  screenRoom.classList.toggle('hidden', target !== 'room');
  screenBattle.classList.toggle('hidden', target !== 'battle');
  updateOrientationHint();
}

function updateOrientationHint(): void {
  const isPortraitPhone =
    window.innerHeight > window.innerWidth && window.innerWidth <= 650;
  const inLobby = !screenLobby.classList.contains('hidden');
  rotateHint.classList.toggle('hidden', !(isPortraitPhone && !inLobby));
}

function requestLandscapeFullscreen(): void {
  const docEl = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void>;
  };
  const req = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
  if (req) {
    req.call(docEl).catch(() => {});
  }
  const orient = screen.orientation as ScreenOrientation & {
    lock?: (o: string) => Promise<void>;
  };
  if (orient?.lock) {
    orient.lock('landscape').catch(() => {});
  }
}

function showToast(
  message: string,
  kind: 'info' | 'error' | 'success' = 'info',
  durationMs = 2600,
): void {
  toastEl.textContent = message;
  toastEl.className = `toast ${kind}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, durationMs);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function extractRoomFromUrl(): string | null {
  const params = new URLSearchParams(location.search);
  const raw = params.get('room');
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 4 ? digits : null;
}

function syncUrlRoomCode(code: string | null): void {
  const url = new URL(location.href);
  if (code) {
    url.searchParams.set('room', code);
  } else {
    url.searchParams.delete('room');
  }
  history.replaceState(null, '', url.toString());
}

function saveSession(session: SavedSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore private browsing quota errors
  }
}

function loadSession(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (typeof parsed.code === 'string' && typeof parsed.token === 'string') {
      return { code: parsed.code, token: parsed.token };
    }
    return null;
  } catch {
    return null;
  }
}

function clearSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
}

// Boot!
updateOrientationHint();
net.connect();
