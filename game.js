'use strict';

const ROUND_SECONDS = 45;
const HEIGHT = 500;
const GROUND = 448;
const BASKET_HALF = 43;
const MAX_LIVES = 3;
const STORAGE_KEY = 'yuzu-express';
const MOVEMENT_KEYS = new Set(['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD']);

const PALETTE = {
  d: '#784719', o: '#e78527', y: '#ffbe42', l: '#ffe68a', w: '#fff7d1',
  g: '#417340', h: '#77a24a', p: '#483c5c', m: '#7d7089', s: '#b6a9c0',
};

const SPRITES = {
  yuzu: {
    points: 1, radius: 14, color: '#603809',
    pixels: [
      '.......hh...', '......hgg...', '.....ggg....', '...ddgdd....',
      '..dyyyyod...', '.dylllyood..', '.dyllyyyod..', '.dyyyyyyod..',
      '.dyyyyyood..', '..dyyyood...', '...doood....', '....ddd.....',
    ],
  },
  gold: {
    points: 3, radius: 15, color: '#68430b',
    pixels: [
      '..w....hh...', '.www..hgg...', '..w..ggg....', '...ddgdd....',
      '..dllllod...', '.dllllllyd..', '.dllwlllydw.', '.dlwwwllywww',
      '.dllwlllydw.', '..dylloyd...', '...dyyod....', '....ddd.....',
    ],
  },
  stone: {
    points: 0, radius: 14, color: '#672551',
    pixels: [
      '............', '............', '.....pp.....', '...ppsspp...',
      '..pssssmp...', '..psssmmmp..', '.psssmmmmmp.', '.pmsmmmmmmp.',
      '.pmmmmmmpp..', '..ppppppp...', '............', '............',
    ],
  },
};

const byId = id => document.getElementById(id);
const canvas = byId('game-canvas');
const context = canvas.getContext('2d');
const overlay = byId('overlay');
const scoreDisplay = byId('score');
const timerDisplay = byId('timer');
const livesDisplay = byId('lives');
const bestDisplay = byId('best-score');
const timeFill = byId('time-fill');
const primaryButton = byId('primary-button');
const pauseButton = byId('pause-button');
const soundButton = byId('sound-button');
const statusLight = byId('status-light');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

const keys = new Set();
let phase = 'ready';
let width = 750;
let basketX = width / 2;
let pointerId = null;
let score = 0;
let lives = MAX_LIVES;
let remaining = ROUND_SECONDS;
let spawnIn = 0.3;
let lastDropX = null;
let drops = [];
let popups = [];
let hitFlash = 0;
let deadline = 0;
let lastFrame = 0;
let frameId = 0;
let clockText = '';
let audio;
let best = Math.max(0, parseInt(readSetting('best'), 10) || 0);
let soundOn = readSetting('sound') !== 'off';

function readSetting(name) {
  try { return localStorage.getItem(`${STORAGE_KEY}:${name}`); }
  catch { return null; }
}

function storeSetting(name, value) {
  try { localStorage.setItem(`${STORAGE_KEY}:${name}`, String(value)); }
  catch { /* The game can still run with storage disabled. */ }
}

function updateSoundButton() {
  soundButton.setAttribute('aria-pressed', String(soundOn));
  soundButton.setAttribute('aria-label', soundOn ? '关闭音效' : '开启音效');
  byId('sound-label').textContent = soundOn ? '音效开启' : '音效关闭';
}

function enableAudio() {
  if (!soundOn || !window.AudioContext) return;
  try {
    audio ??= new window.AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch { /* Audio is optional. */ }
}

function playSound(type) {
  if (!soundOn || audio?.state !== 'running') return;
  const notes = type === 'gold' ? [660, 880, 1047] : type === 'stone' ? [180, 110] : [523, 659];
  for (const [index, frequency] of notes.entries()) {
    const at = audio.currentTime + index * 0.065;
    const oscillator = audio.createOscillator();
    const volume = audio.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = frequency;
    volume.gain.setValueAtTime(0.085, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    oscillator.connect(volume).connect(audio.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.125);
  }
}

function paintSprite(target, type, x, y, pixel) {
  for (const [row, cells] of SPRITES[type].pixels.entries()) {
    for (const [column, color] of Array.from(cells).entries()) {
      if (color === '.') continue;
      target.fillStyle = PALETTE[color];
      target.fillRect(x + column * pixel, y + row * pixel, pixel, pixel);
    }
  }
}

function drawDrop(type, x, y, size = 36) {
  paintSprite(context, type, Math.round(x - size / 2), Math.round(y - size / 2), size / 12);
}

function drawBasket() {
  const x = Math.round(basketX);
  context.fillStyle = '#394a4850';
  context.beginPath();
  context.ellipse(x, GROUND + 39, 49, 7, 0, 0, 2 * Math.PI);
  context.fill();

  context.fillStyle = hitFlash > 0 ? '#812d55' : '#4f2d67';
  context.fillRect(x - 45, GROUND, 90, 13);
  context.fillRect(x - 39, GROUND + 13, 78, 12);
  context.fillRect(x - 33, GROUND + 25, 66, 12);
  context.fillStyle = hitFlash > 0 ? '#df7c94' : '#a877ce';
  context.fillRect(x - 41, GROUND + 3, 82, 6);
  context.fillRect(x - 35, GROUND + 13, 70, 10);
  context.fillRect(x - 29, GROUND + 23, 58, 9);
  context.fillStyle = '#f5d78b';
  for (const offset of [-24, -12, 0, 12, 24]) {
    context.fillRect(x + offset - 2, GROUND + 15, 4, 13);
  }
}

function draw() {
  context.clearRect(0, 0, width, HEIGHT);
  if (phase === 'ready') {
    drawDrop('yuzu', width * 0.19, 130);
    drawDrop('gold', width * 0.75, 103, 42);
    drawDrop('stone', width * 0.83, 335);
  }
  for (const drop of drops) drawDrop(drop.type, drop.x, drop.y);
  drawBasket();

  for (const popup of popups) {
    context.globalAlpha = Math.min(1, popup.life * 4);
    context.font = 'bold 23px monospace';
    context.textAlign = 'center';
    context.lineWidth = 5;
    context.strokeStyle = '#fffdf2';
    context.strokeText(popup.text, popup.x, popup.y);
    context.fillStyle = popup.color;
    context.fillText(popup.text, popup.x, popup.y);
  }
  context.globalAlpha = 1;
}

function resizeGame() {
  const bounds = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const newWidth = HEIGHT * bounds.width / bounds.height;
  const ratio = newWidth / width;
  width = newWidth;
  basketX = clampBasket(basketX * ratio);
  for (const drop of drops) drop.x *= ratio;
  for (const popup of popups) popup.x *= ratio;
  if (lastDropX !== null) lastDropX *= ratio;

  const resolution = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(bounds.width * resolution);
  canvas.height = Math.round(bounds.height * resolution);
  context.setTransform(canvas.width / width, 0, 0, canvas.height / HEIGHT, 0, 0);
  draw();
}

function clampBasket(x) {
  return Math.max(BASKET_HALF + 5, Math.min(width - BASKET_HALF - 5, x));
}

function updateClock() {
  const seconds = Math.ceil(remaining);
  const text = `00:${String(seconds).padStart(2, '0')}`;
  if (text !== clockText) {
    timerDisplay.textContent = text;
    timerDisplay.classList.toggle('urgent', seconds <= 8);
    clockText = text;
  }
  timeFill.style.transform = `scaleX(${remaining / ROUND_SECONDS})`;
}

function updateScore() {
  scoreDisplay.textContent = String(score);
  bestDisplay.textContent = String(best);
  livesDisplay.setAttribute('aria-label', `${lives} 条生命`);
  livesDisplay.innerHTML = `<span aria-hidden="true">${'♥'.repeat(lives)}<span class="lost">${'♥'.repeat(MAX_LIVES - lives)}</span></span>`;
}

function setPhase(next, status) {
  phase = next;
  statusLight.dataset.phase = next;
  byId('round-status').textContent = status;
  pauseButton.disabled = next !== 'playing';
  overlay.hidden = next === 'playing';
}

function showMessage(title, detail, button) {
  byId('message-title').textContent = title;
  byId('message-detail').textContent = detail;
  byId('primary-label').textContent = button;
  primaryButton.focus({ preventScroll: true });
}

function resetRound() {
  score = 0;
  lives = MAX_LIVES;
  remaining = ROUND_SECONDS;
  spawnIn = 0.3;
  lastDropX = null;
  drops = [];
  popups = [];
  hitFlash = 0;
  basketX = width / 2;
  updateScore();
  updateClock();
}

function startOrResume() {
  if (phase === 'playing') return;
  if (phase !== 'paused') resetRound();
  enableAudio();
  lastFrame = performance.now();
  deadline = lastFrame + remaining * 1000;
  setPhase('playing', '游戏进行中');
  canvas.focus({ preventScroll: true });
  draw();
  frameId = requestAnimationFrame(frame);
}

function stopInput() {
  cancelAnimationFrame(frameId);
  keys.clear();
  if (pointerId !== null && canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
  pointerId = null;
}

function pause(focusButton = true) {
  if (phase !== 'playing') return;
  stopInput();
  setPhase('paused', '已暂停');
  byId('message-title').textContent = '果园休息中';
  byId('message-detail').textContent = '准备好后，继续接柚子。';
  byId('primary-label').textContent = '继续游戏';
  if (focusButton) primaryButton.focus({ preventScroll: true });
}

function finish() {
  stopInput();
  const newBest = score > best;
  if (newBest) {
    best = score;
    storeSetting('best', best);
  }
  updateScore();
  setPhase('finished', '本局结束');
  const detail = lives === 0 ? `篮子接到 3 颗石头，本局得分 ${score}。` : `时间到，本局得分 ${score}。`;
  showMessage(newBest ? '刷新最高分！' : '本局收工', detail, '再来一局');
}

function spawn(difficulty) {
  const roll = Math.random();
  const type = lastDropX === null ? 'yuzu' : roll < 0.18 ? 'stone' : roll < 0.34 ? 'gold' : 'yuzu';
  const reach = width * 0.46;
  const previous = lastDropX ?? width / 2;
  const left = Math.max(25, previous - reach);
  const right = Math.min(width - 25, previous + reach);
  const x = left + Math.random() * (right - left);
  drops.push({ type, x, y: -20, speed: 225 + 200 * difficulty + Math.random() * 50 });
  lastDropX = x;
}

function collect(drop) {
  const sprite = SPRITES[drop.type];
  score += sprite.points;
  if (drop.type === 'stone') {
    lives -= 1;
    if (!reducedMotion.matches) hitFlash = 0.22;
  }
  popups.push({
    x: Math.min(width - 26, Math.max(26, drop.x)),
    y: GROUND - 27,
    text: sprite.points ? `+${sprite.points}` : '−1 ♥',
    color: sprite.color,
    life: 0.6,
  });
  playSound(drop.type);
  updateScore();
}

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  remaining = Math.max(0, (deadline - now) / 1000);
  updateClock();
  if (remaining === 0) {
    finish();
    return;
  }

  const left = keys.has('ArrowLeft') || keys.has('KeyA');
  const right = keys.has('ArrowRight') || keys.has('KeyD');
  const basketSpeed = Math.max(565, width * 0.75);
  basketX = clampBasket(basketX + (Number(right) - Number(left)) * dt * basketSpeed);
  const difficulty = 1 - remaining / ROUND_SECONDS;
  spawnIn -= dt;
  if (spawnIn <= 0) {
    spawn(difficulty);
    spawnIn += 0.81 - 0.42 * difficulty;
  }

  hitFlash = Math.max(0, hitFlash - dt);
  for (const popup of popups) {
    popup.life -= dt;
    if (!reducedMotion.matches) popup.y -= dt * 46;
  }
  popups = popups.filter(popup => popup.life > 0);

  const falling = [];
  for (const drop of drops) {
    const previousBottom = drop.y + SPRITES[drop.type].radius;
    drop.y += drop.speed * dt;
    const crossesRim = previousBottom < GROUND && drop.y + SPRITES[drop.type].radius >= GROUND;
    if (crossesRim && Math.abs(drop.x - basketX) <= BASKET_HALF + 7) {
      collect(drop);
      if (lives === 0) {
        drops = falling;
        draw();
        finish();
        return;
      }
    } else if (drop.y < HEIGHT + 24) {
      falling.push(drop);
    }
  }
  drops = falling;
  draw();
  frameId = requestAnimationFrame(frame);
}

function movePointer(event) {
  const bounds = canvas.getBoundingClientRect();
  basketX = clampBasket((event.clientX - bounds.left) * width / bounds.width);
}

canvas.addEventListener('pointerdown', event => {
  if (phase !== 'playing' || pointerId !== null || event.button !== 0) return;
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  movePointer(event);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointerId) movePointer(event);
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (pointerId === event.pointerId) pointerId = null;
  });
}

window.addEventListener('keydown', event => {
  if (phase === 'playing' && MOVEMENT_KEYS.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (event.code === 'Escape' && !event.repeat) {
    if (phase === 'playing') pause();
    else if (phase === 'paused') startOrResume();
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => pause(false));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause(false);
});
pauseButton.addEventListener('click', () => pause());
primaryButton.addEventListener('click', startOrResume);
soundButton.addEventListener('click', () => {
  soundOn = !soundOn;
  storeSetting('sound', soundOn ? 'on' : 'off');
  updateSoundButton();
  enableAudio();
});

for (const icon of document.querySelectorAll('canvas[data-sprite]')) {
  const pixel = Math.floor(icon.width / 12);
  const padding = Math.floor((icon.width - pixel * 12) / 2);
  paintSprite(icon.getContext('2d'), icon.dataset.sprite, padding, padding, pixel);
}
updateScore();
updateClock();
updateSoundButton();
resizeGame();
new ResizeObserver(resizeGame).observe(canvas);
