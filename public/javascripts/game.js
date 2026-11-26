'use strict';
/* =====================================================================
   SortRush — an event-driven categorization race
   ---------------------------------------------------------------------
   Everything in this game happens in response to EVENTS:
     • DOM events      (click, pointerdown/move/up, storage, beforeunload)
     • Timer events    (requestAnimationFrame, setTimeout, setInterval)
     • Message events  (BroadcastChannel / localStorage between windows)
     • Custom events   (our own EventBus: item:sorted, progress:me, ...)
   Modules never call each other directly – they emit events on the bus
   and other modules subscribe (publish / subscribe pattern).
   ===================================================================== */

/* ===================== 1. EVENT BUS ===================== */
class EventBus {
  constructor() { this.handlers = new Map(); }

  on(type, handler) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(handler);
    return () => this.off(type, handler);          // returns an "unsubscribe" function
  }

  off(type, handler) {
    const set = this.handlers.get(type);
    if (set) set.delete(handler);
  }

  emit(type, payload = {}) {
    const set = this.handlers.get(type);
    if (set) [...set].forEach(fn => fn(payload));
    const any = this.handlers.get('*');            // wildcard listeners (used by the event log)
    if (any) [...any].forEach(fn => fn(type, payload));
  }
}
const bus = new EventBus();

/* ===================== 2. CONFIG ===================== */
const TARGET = 20;          // correct sorts needed to reach 100%
const ITEM_W = 90;

const MODES = {
  recycle: {
    name: 'Recycling vs Trash',
    bins: [
      { id: 'recycle', label: 'Recycle', icon: '♻️', color: '#1f9d55' },
      { id: 'trash',   label: 'Trash',   icon: '🗑️', color: '#5c5f73' },
    ],
    items: [
      { e: '🥫', n: 'Tin can',        bin: 'recycle' },
      { e: '📰', n: 'Newspaper',      bin: 'recycle' },
      { e: '🍾', n: 'Glass bottle',   bin: 'recycle' },
      { e: '📦', n: 'Cardboard',      bin: 'recycle' },
      { e: '🧴', n: 'Plastic bottle', bin: 'recycle' },
      { e: '📄', n: 'Paper',          bin: 'recycle' },
      { e: '🍕', n: 'Greasy pizza',   bin: 'trash' },
      { e: '🧻', n: 'Used tissue',    bin: 'trash' },
      { e: '🍬', n: 'Candy wrapper',  bin: 'trash' },
      { e: '🪥', n: 'Toothbrush',     bin: 'trash' },
      { e: '🧽', n: 'Dirty sponge',   bin: 'trash' },
      { e: '🩹', n: 'Bandage',        bin: 'trash' },
    ],
  },
  shapes: {
    name: 'Red vs Blue Shapes',
    bins: [
      { id: 'red',  label: 'Red',  icon: '🟥', color: '#c0392b' },
      { id: 'blue', label: 'Blue', icon: '🟦', color: '#2468c0' },
    ],
    items: [
      { e: '🔴', n: 'Circle',   bin: 'red' },
      { e: '🟥', n: 'Square',   bin: 'red' },
      { e: '🔺', n: 'Triangle', bin: 'red' },
      { e: '❤️', n: 'Heart',    bin: 'red' },
      { e: '🔻', n: 'Arrow',    bin: 'red' },
      { e: '🔵', n: 'Circle',   bin: 'blue' },
      { e: '🟦', n: 'Square',   bin: 'blue' },
      { e: '🔷', n: 'Diamond',  bin: 'blue' },
      { e: '💙', n: 'Heart',    bin: 'blue' },
      { e: '🔹', n: 'Gem',      bin: 'blue' },
    ],
  },
  food: {
    name: 'Fruit vs Veggie',
    bins: [
      { id: 'fruit', label: 'Fruit',  icon: '🧺', color: '#d35400' },
      { id: 'veg',   label: 'Veggie', icon: '🥗', color: '#27ae60' },
    ],
    items: [
      { e: '🍎', n: 'Apple',      bin: 'fruit' },
      { e: '🍌', n: 'Banana',     bin: 'fruit' },
      { e: '🍇', n: 'Grapes',     bin: 'fruit' },
      { e: '🍓', n: 'Strawberry', bin: 'fruit' },
      { e: '🍍', n: 'Pineapple',  bin: 'fruit' },
      { e: '🍉', n: 'Watermelon', bin: 'fruit' },
      { e: '🥕', n: 'Carrot',     bin: 'veg' },
      { e: '🥦', n: 'Broccoli',   bin: 'veg' },
      { e: '🥒', n: 'Cucumber',   bin: 'veg' },
      { e: '🧅', n: 'Onion',      bin: 'veg' },
      { e: '🥔', n: 'Potato',     bin: 'veg' },
      { e: '🥬', n: 'Lettuce',    bin: 'veg' },
    ],
  },
};

const DIFFICULTY = {
  easy:   { label: 'Easy',   factor: 1.8,  acc: 0.80 },
  medium: { label: 'Medium', factor: 1.3,  acc: 0.90 },
  hard:   { label: 'Hard',   factor: 1.0,  acc: 0.96 },
};

// The game speeds up over time (t = seconds since start)
const spawnInterval = t => Math.max(0.45, 1.1 - t * 0.015);   // seconds between new items
const crossTime     = t => Math.max(3.0, 6.5 - t * 0.07);     // seconds to cross the belt

/* ===================== 3. STATE ===================== */
const state = {
  screen: 'menu',
  name: 'Player',
  mode: 'recycle',
  opponentType: 'cpu',
  difficulty: 'medium',
  oppName: 'Opponent',
  running: false,
  rng: Math.random,
  items: new Map(),
  itemSeq: 0,
  myScore: 0, oppScore: 0,
  correct: 0, wrong: 0, missed: 0,
  startTime: 0, lastFrame: 0, spawnTimer: 0,
  drag: null,
  bot: null,
  link: null, peer: null, isHost: false,
};

/* ===================== 4. HELPERS ===================== */
const $ = sel => document.querySelector(sel);

function mulberry32(seed) {            // seeded RNG → both players get the same item sequence
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const newSeed = () => Math.floor(Math.random() * 1e9);
const elapsed = () => (performance.now() - state.startTime) / 1000;

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
  state.screen = id;
  bus.emit('screen:changed', { screen: id });
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

/* ---- tiny sound effects (Web Audio) ---- */
let audioCtx = null;
function beep(freq, dur = 0.08, type = 'sine', vol = 0.12) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(); o.stop(audioCtx.currentTime + dur);
  } catch (_) { /* audio not available */ }
}

/* ===================== 5. MENU (DOM event handlers) ===================== */
function selectChoice(container, btn) {
  container.querySelectorAll('.choice').forEach(b => b.classList.toggle('selected', b === btn));
}

$('#modeChoices').addEventListener('click', e => {
  const btn = e.target.closest('[data-mode]');
  if (!btn) return;
  selectChoice($('#modeChoices'), btn);
  state.mode = btn.dataset.mode;
  bus.emit('menu:modeSelected', { mode: state.mode });
});

$('#oppChoices').addEventListener('click', e => {
  const btn = e.target.closest('[data-opp]');
  if (!btn) return;
  selectChoice($('#oppChoices'), btn);
  state.opponentType = btn.dataset.opp;
  bus.emit('menu:opponentSelected', { opponent: state.opponentType });
});

bus.on('menu:opponentSelected', ({ opponent }) => {
  $('#cpuOpts').hidden = opponent !== 'cpu';
  $('#linkOpts').hidden = opponent !== 'link';
});

$('#difficultySelect').addEventListener('change', e => { state.difficulty = e.target.value; });

$('#playBtn').addEventListener('click', () => {
  state.name = $('#nameInput').value.trim() || 'Player';
  beep(660);
  if (state.opponentType === 'cpu') {
    state.oppName = `CPU (${DIFFICULTY[state.difficulty].label})`;
    state.bot = new Bot(state.difficulty);
    beginMatch(newSeed());
  } else {
    openLobby(($('#roomInput').value.trim() || 'ROOM1').toUpperCase());
  }
});

/* ===================== 6. OPPONENTS ===================== */

/* ---- CPU opponent: driven by setTimeout timer events ---- */
class Bot {
  constructor(difficulty) { this.cfg = DIFFICULTY[difficulty]; this.score = 0; this.timer = null; }

  start() { this.score = 0; this.scheduleNext(); }

  scheduleNext() {
    const base = spawnInterval(elapsed()) * this.cfg.factor * 1000;
    const delay = base * (0.7 + Math.random() * 0.6);
    this.timer = setTimeout(() => this.act(), delay);
  }

  act() {
    if (!state.running) return;
    const correct = Math.random() < this.cfg.acc;
    this.score = correct ? this.score + 1 : Math.max(0, this.score - 1);
    bus.emit('opponent:progress', { score: this.score, correct });
    this.scheduleNext();
  }

  stop() { clearTimeout(this.timer); }
}
bus.on('game:start', () => { if (state.opponentType === 'cpu' && state.bot) state.bot.start(); });
bus.on('game:over',  () => { if (state.bot) state.bot.stop(); });

/* ---- Online opponent via Socket.IO (Node.js + Express server) ----
   Every Socket.IO event coming from the server is re-emitted on our own
   bus as "net:<event>", so the rest of the game just subscribes to the bus. */
const NET_EVENTS = ['disconnect', 'room:joined', 'room:full', 'peer:joined', 'peer:left',
                    'match:start', 'opponent:progress', 'match:over'];

class NetLink {
  constructor() {
    this.socket = io();                       // connects to the server that served this page
    NET_EVENTS.forEach(evt => this.socket.on(evt, data =>
      bus.emit('net:' + evt, data && typeof data === 'object' ? data : { reason: data })));
  }
  get id() { return this.socket.id; }
  send(evt, data = {}) { this.socket.emit(evt, data); }
  close() { this.socket.emit('room:leave'); this.socket.disconnect(); }
}

function closeLink() {
  const link = state.link;
  state.link = null; state.peer = null; state.isHost = false;
  if (link) link.close();
}

function openLobby(room) {
  if (typeof io === 'undefined') {
    toast('Online play needs the Node server: run "npm start" and open http://localhost:3000');
    return;
  }
  closeLink();
  state.link = new NetLink();
  $('#lobbyRoom').textContent = room;
  showScreen('lobby');
  updateLobby();
  $('#lobbyStatus').textContent = 'Connecting to server…';
  state.link.send('room:join', { room, name: state.name, mode: state.mode });
}

function updateLobby() {
  const connected = !!state.peer;
  $('#lobbySpinner').hidden = connected;
  $('#lobbyStartBtn').hidden = !(connected && state.isHost);
  if (!connected) {
    $('#lobbyStatus').textContent = 'Waiting for an opponent to join…';
    $('#lobbyMode').textContent = `Your opponent opens ${location.host} and enters the same room code.`;
  } else if (state.isHost) {
    $('#lobbyStatus').textContent = `${state.peer.name} joined! You are the host.`;
    $('#lobbyMode').textContent = `Category: ${MODES[state.mode].name}`;
  } else {
    $('#lobbyStatus').textContent = `Connected to ${state.peer.name}.`;
    $('#lobbyMode').textContent = 'Waiting for the host to start the race…';
  }
}

/* ---- lobby events from the server ---- */
bus.on('net:room:joined', d => {
  state.isHost = d.isHost;
  $('#lobbyRoom').textContent = d.room;
  if (d.peer) { state.peer = d.peer; bus.emit('peer:connected', d.peer); }
  else updateLobby();
});
bus.on('net:room:full', d => {
  $('#lobbySpinner').hidden = true;
  $('#lobbyStatus').textContent = `Room ${d.room} is full. Go back and try another code.`;
});
bus.on('net:peer:joined', d => { state.peer = d; bus.emit('peer:connected', d); });
bus.on('peer:connected', () => { beep(880); updateLobby(); });

bus.on('net:peer:left', d => {
  state.peer = null;
  state.isHost = d.isHost;                    // the remaining player becomes host
  bus.emit('peer:disconnected');
});
bus.on('peer:disconnected', () => {
  if (state.screen === 'lobby') updateLobby();
  else if (!state.running) {                  // (during a match the server sends match:over instead)
    toast('Your opponent left the room.');
    $('#againBtn').disabled = true;
    $('#againBtn').textContent = 'Opponent left';
  }
});

bus.on('net:disconnect', ({ reason }) => {
  if (!state.link || reason === 'io client disconnect') return;   // we closed it ourselves
  toast('Lost connection to the server.');
  state.running = false;
  clearItems();
  $('#results').hidden = true;
  cancelCountdown();
  closeLink();
  showScreen('menu');
});

/* ---- match events ---- */
function hostStart() {
  if (!state.link || !state.peer || !state.isHost) return;
  state.link.send('match:start', { mode: state.mode });   // server replies to BOTH players with match:start
}
$('#lobbyStartBtn').addEventListener('click', hostStart);
$('#lobbyBackBtn').addEventListener('click', () => { closeLink(); showScreen('menu'); });

bus.on('net:match:start', d => {
  state.mode = d.mode;
  state.oppName = state.peer ? state.peer.name : 'Player 2';
  beginMatch(d.seed);
});
bus.on('net:opponent:progress', d => {
  if (state.running) bus.emit('opponent:progress', { score: d.score, correct: d.correct });
});
bus.on('net:match:over', d => {                // the server decides who won
  if (d.reason === 'forfeit') toast('Opponent left. You win by forfeit!');
  endGame(state.link && d.winner === state.link.id ? 'me' : 'opp');
});

// Send my progress to the server every time it changes
bus.on('progress:me', ({ score, correct }) => {
  if (state.link && state.peer && state.running) state.link.send('progress', { score, correct });
});

/* ===================== 7. MATCH FLOW ===================== */
function setupBins() {
  const binsEl = $('#bins');
  binsEl.innerHTML = '';
  MODES[state.mode].bins.forEach(b => {
    const d = document.createElement('div');
    d.className = 'bin';
    d.dataset.bin = b.id;
    d.style.setProperty('--c', b.color);
    d.innerHTML = `<div class="bin-icon">${b.icon}</div><div class="bin-label">${b.label}</div>`;
    binsEl.appendChild(d);
  });
}

function clearItems() {
  state.items.forEach(it => it.el.remove());
  state.items.clear();
  if (state.drag) { state.drag.item.el.remove(); endDragListeners(); state.drag = null; }
}

function beginMatch(seed) {
  $('#results').hidden = true;
  clearItems();
  Object.assign(state, { myScore: 0, oppScore: 0, correct: 0, wrong: 0, missed: 0, running: false });
  state.rng = mulberry32(seed);
  $('#meName').textContent = state.name + ' (You)';
  $('#oppName').textContent = state.oppName;
  $('#eventLog').innerHTML = '';
  setupBins();
  renderBar('me', 0); renderBar('opp', 0);
  $('#timer').textContent = '0.0s';
  showScreen('game');
  bus.emit('match:ready', { seed, mode: state.mode });
  runCountdown(3);
}

function runCountdown(from) {
  const overlay = $('#countdown'), num = $('#countdownNum');
  let n = from;
  overlay.hidden = false;
  const tickCount = () => {
    num.textContent = n > 0 ? n : 'GO!';
    num.style.animation = 'none'; void num.offsetWidth; num.style.animation = '';  // restart animation
    bus.emit('countdown:tick', { n });
    beep(n > 0 ? 520 : 1040, 0.15, 'square', 0.08);
  };
  tickCount();
  clearInterval(state.countdownId);
  state.countdownId = setInterval(() => {
    n--;
    if (n < 0) { cancelCountdown(); startGame(); return; }
    tickCount();
  }, 800);
}

function cancelCountdown() {
  clearInterval(state.countdownId);
  state.countdownId = null;
  $('#countdown').hidden = true;
}

function startGame() {
  state.running = true;
  state.startTime = state.lastFrame = performance.now();
  state.spawnTimer = 0;
  bus.emit('game:start', { mode: state.mode });
  requestAnimationFrame(gameLoop);
}

/* ---- game loop: fires on every animation-frame event ---- */
function gameLoop(now) {
  if (!state.running) return;
  const dt = Math.min(0.05, (now - state.lastFrame) / 1000);
  state.lastFrame = now;
  const t = (now - state.startTime) / 1000;

  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0) { spawnItem(); state.spawnTimer = spawnInterval(t); }

  const beltW = $('#belt').clientWidth;
  const speed = (beltW + ITEM_W) / crossTime(t);
  state.items.forEach(it => {
    if (it.dragging) return;
    it.x += speed * dt;
    it.el.style.transform = `translateX(${it.x}px)`;
    if (it.x > beltW) {
      removeItem(it);
      bus.emit('item:missed', { item: it });
    }
  });

  $('#timer').textContent = t.toFixed(1) + 's';
  requestAnimationFrame(gameLoop);
}

function spawnItem() {
  const mode = MODES[state.mode];
  const def = mode.items[Math.floor(state.rng() * mode.items.length)];
  const id = ++state.itemSeq;
  const el = document.createElement('div');
  el.className = 'item';
  el.dataset.id = id;
  el.innerHTML = `<span class="emoji">${def.e}</span><span class="name">${def.n}</span>`;
  const item = { id, def, el, x: -ITEM_W, dragging: false };
  el.style.transform = `translateX(${item.x}px)`;
  $('#belt').appendChild(el);
  state.items.set(id, item);
  bus.emit('item:spawned', { item });
}

function removeItem(item) {
  item.el.remove();
  state.items.delete(item.id);
}

/* ===================== 8. DRAG & DROP (pointer events) ===================== */
$('#belt').addEventListener('pointerdown', e => {          // event delegation on the belt
  const el = e.target.closest('.item');
  if (!el || !state.running || state.drag) return;
  const item = state.items.get(Number(el.dataset.id));
  if (!item) return;
  e.preventDefault();

  const r = el.getBoundingClientRect();
  item.dragging = true;
  state.drag = { item, offX: e.clientX - r.left, offY: e.clientY - r.top, overBin: null };
  el.classList.add('dragging');
  $('#dragLayer').appendChild(el);
  moveDrag(e);

  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragEnd);
  bus.emit('drag:start', { item });
});

function moveDrag(e) {
  const d = state.drag;
  d.item.el.style.left = (e.clientX - d.offX) + 'px';
  d.item.el.style.top = (e.clientY - d.offY) + 'px';
}

function binAt(x, y) {
  return [...document.querySelectorAll('.bin')].find(b => {
    const r = b.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }) || null;
}

function onDragMove(e) {
  if (!state.drag) return;
  moveDrag(e);
  const bin = binAt(e.clientX, e.clientY);
  if (bin !== state.drag.overBin) {
    if (state.drag.overBin) state.drag.overBin.classList.remove('hover');
    if (bin) { bin.classList.add('hover'); bus.emit('bin:hover', { bin: bin.dataset.bin }); }
    state.drag.overBin = bin;
  }
}

function endDragListeners() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
}

function onDragEnd(e) {
  const d = state.drag;
  if (!d) return;
  endDragListeners();
  state.drag = null;
  if (d.overBin) d.overBin.classList.remove('hover');

  const bin = e.type === 'pointerup' ? binAt(e.clientX, e.clientY) : null;
  if (bin && state.running) {
    removeItem(d.item);
    bus.emit('item:dropped', { item: d.item, bin: bin.dataset.bin, binEl: bin });
  } else {
    // Not dropped on a bin → put it back on the belt
    const el = d.item.el;
    el.classList.remove('dragging');
    el.style.left = el.style.top = '';
    d.item.dragging = false;
    $('#belt').appendChild(el);
    bus.emit('drag:cancel', { item: d.item });
  }
}

/* ===================== 9. GAME RULES (bus subscribers) ===================== */
bus.on('item:dropped', ({ item, bin, binEl }) => {
  const correct = item.def.bin === bin;
  bus.emit('item:sorted', { item, bin, binEl, correct });
});

// Rule: correct = +1, wrong = -1 (never below 0)
bus.on('item:sorted', ({ correct }) => {
  if (correct) { state.myScore++; state.correct++; }
  else { state.myScore = Math.max(0, state.myScore - 1); state.wrong++; }
  bus.emit('progress:me', { score: state.myScore, correct });
});

bus.on('item:missed', () => { state.missed++; beep(200, 0.06, 'triangle', 0.05); });

// vs CPU the browser decides the winner; online, the server does (net:match:over)
bus.on('progress:me', ({ score }) => {
  renderBar('me', score);
  if (score >= TARGET && state.opponentType === 'cpu') endGame('me');
});

bus.on('opponent:progress', ({ score }) => {
  if (!state.running) return;
  state.oppScore = score;
  renderBar('opp', score);
  if (score >= TARGET && state.opponentType === 'cpu') endGame('opp');
});

/* ---- visual & audio feedback ---- */
bus.on('item:sorted', ({ binEl, correct }) => {
  binEl.classList.remove('good', 'bad'); void binEl.offsetWidth;
  binEl.classList.add(correct ? 'good' : 'bad');
  const f = document.createElement('div');
  f.className = 'floater ' + (correct ? 'plus' : 'minus');
  f.textContent = correct ? '+1' : '−1';
  binEl.appendChild(f);
  f.addEventListener('animationend', () => f.remove());
  correct ? beep(880, 0.09) : beep(150, 0.2, 'sawtooth', 0.08);
});

function renderBar(who, score) {
  const pct = Math.min(100, Math.round(score / TARGET * 100));
  $(`#${who}Fill`).style.width = pct + '%';
  $(`#${who}Pct`).textContent = pct + '%';
  $(`#${who}Count`).textContent = `${Math.min(score, TARGET)} / ${TARGET}`;
  const racer = $(`.racer.${who}`);
  racer.classList.remove('pulse'); void racer.offsetWidth; racer.classList.add('pulse');
}

/* ===================== 10. GAME OVER ===================== */
function endGame(winner) {
  if (!state.running && !state.countdownId) return;   // already over
  const time = state.running ? elapsed() : 0;
  state.running = false;
  cancelCountdown();
  clearItems();
  bus.emit('game:over', { winner, time });
}

bus.on('game:over', ({ winner, time }) => {
  const title = $('#resultTitle');
  title.textContent = winner === 'me' ? '🏆 You win!' : `😵 ${state.oppName} wins!`;
  title.className = winner === 'me' ? 'win' : 'lose';
  const attempts = state.correct + state.wrong;
  $('#statTime').textContent = time.toFixed(1) + 's';
  $('#statCorrect').textContent = state.correct;
  $('#statWrong').textContent = state.wrong;
  $('#statMissed').textContent = state.missed;
  $('#statAcc').textContent = attempts ? Math.round(state.correct / attempts * 100) + '%' : '—';

  const again = $('#againBtn');
  if (state.opponentType === 'link') {
    again.disabled = !state.peer || !state.isHost;
    again.textContent = !state.peer ? 'Opponent left' : state.isHost ? 'Rematch' : 'Waiting for host…';
  } else {
    again.disabled = false;
    again.textContent = 'Play again';
  }
  $('#results').hidden = false;
  winner === 'me' ? [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.15), i * 120))
                  : [400, 300, 200].forEach((f, i) => setTimeout(() => beep(f, 0.2, 'triangle'), i * 150));
});

$('#againBtn').addEventListener('click', () => {
  if (state.opponentType === 'link') hostStart();
  else beginMatch(newSeed());
});
$('#menuBtn').addEventListener('click', () => {
  $('#results').hidden = true;
  closeLink();
  showScreen('menu');
});

/* ===================== 11. EVENT LOG (wildcard subscriber) ===================== */
function describe(type, p) {
  if (p.item) return `${p.item.def.e} ${p.item.def.n}` + (p.bin ? ` → ${p.bin}` : '') +
                     (p.correct !== undefined ? (p.correct ? ' ✔' : ' ✘') : '');
  if (p.score !== undefined) return `score ${p.score}/${TARGET}`;
  if (p.winner && p.time !== undefined) return `winner: ${p.winner} in ${p.time.toFixed(1)}s`;
  if (p.winner) return `winner: ${p.winner === (state.link && state.link.id) ? 'me' : 'opponent'} (${p.reason})`;
  if (p.room) return `room ${p.room}`;
  if (p.reason) return p.reason;
  if (p.n !== undefined) return p.n > 0 ? String(p.n) : 'GO';
  if (p.bin) return p.bin;
  if (p.name) return p.name;
  if (p.mode) return p.mode;
  if (p.screen) return p.screen;
  return '';
}

bus.on('*', (type, payload) => {
  if (type === 'net:opponent:progress') return;   // duplicate of opponent:progress, keep log readable
  const log = $('#eventLog');
  const li = document.createElement('li');
  const t = state.running ? elapsed().toFixed(2) + 's' : '—';
  li.innerHTML = `<span class="t">${t}</span><span class="ev">${type}</span>`;
  li.appendChild(document.createTextNode(describe(type, payload)));
  log.prepend(li);
  while (log.children.length > 60) log.lastChild.remove();
});
