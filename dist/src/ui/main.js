import { MAX_HOUSES, MAX_ROUNDS, MAX_CONSECUTIVE_ROLLS, START_POINTS, PASS_POINTS, HAND_LIMIT, BOMB_STEPS, SPIRIT_TURNS, SPIRITS, CARDS, LANDMARKS, MAPS, CHARACTERS, CHARACTER_IDS, seizeCost, collateral, saleProceeds, MATURE_RENT_TIERS, SEASON_LENGTH, SEASON_CYCLE, SEASONS, WHEEL_PRIZES } from "../data/rules.js";
import { TidebayGame } from "../engine/game.js";
import { ArcadeAudio } from "../audio/arcade.js";
import { MATCH_KEY, RECORDS_KEY, validMatchId, inRange, matchSnapshot, restoreSnapshot } from "../save/match.js";
import { houseModels, miniatureImage } from "./miniatures.js";
import { BoardScenery } from "./scenery.js";
import { MAP_STRATEGY, SKILLS, SPECIALTIES, rebuildCost } from "../data/strategy.js";
import { houseCost, landmarkCost } from "../data/rules.js";
import { strategyControls, skillMarkup, dealMarkup, readDeal, decisionMarkup, negotiationMarkup, specialtyMarkup, updateForecast } from "./strategy-view.js";
import { mapArt, characterArt } from "../data/art.js";

const byId = (id) => document.getElementById(id);
const board = byId('board');
const pieceLayer = byId('piece-layer');
const modal = byId('modal');
const finale = byId('finale');
const turboButton = byId('turbo-button');
const soundButton = byId('sound-button');
const modalBody = byId('modal-body');
const mainAction = byId('main-action');
const secondaryAction = byId('secondary-action');
const diceTray = byId('dice');
const autoEnd = byId('auto-end');
const handButton = byId('hand-button');
const handShelf = byId('hand-shelf');
const inspector = byId('tile-inspector');
const ledgerFx = byId('ledger-fx');
const harborArt = document.querySelector('.harbor-art');
const dialogue = byId('dialogue');

const portraitStyles = document.createElement('style');
portraitStyles.textContent = Object.entries(characterArt).map(([id, source]) => `[data-character="${id}"]{--portrait:url("${source}")}`).join('\n');
document.head.append(portraitStyles);
const harborSource = harborArt.src;
const feedback = byId('feedback');
const stageScene = byId('stage-scene');
const tableFx = byId('table-fx');
const stageOffer = byId('stage-offer');

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SOUND_PREF = 'tidebay.sound.muted';
function savedMute() {
  try { return localStorage.getItem(SOUND_PREF) === '1'; } catch { return false; }
}
const arcade = new ArcadeAudio(window.AudioContext || window.webkitAudioContext, savedMute());
const TIMINGS = {
  normal: { roll: 800, walk: 800, impact: 130, event: 440, flight: 730 },
  turbo: { roll: 160, walk: 160, impact: 40, event: 120, flight: 160 },
};
let turboLocked = false;
let turboHeld = false;
let spaceHeld = false;
let holdTimer;
let finishPendingDice = null;
const turboActive = () => turboLocked || turboHeld;
const tempo = () => turboActive() ? TIMINGS.turbo : TIMINGS.normal;
function gridPosition(index, side) {
  const edge = side - 1;
  if (index <= edge) return [side, side - index];
  if (index <= edge * 2) return [side + edge - index, 1];
  if (index <= edge * 3) return [1, index - edge * 2 + 1];
  return [index - edge * 3 + 1, side];
}
const specialDescriptions = {
  chance: '从保底收益和明码押注中任选一项。',
  jail: '掷骰到此可探访。被送来时跳过下一回合。',
  arrest: '被送往拘留所，跳过下一回合。',
  tax: '到达时向银行缴费。',
  shop: '落地后可用点券买卡，手牌上限取决于角色天赋。',
};
const amountText = (amount) => game.money(amount);
const escapeText = (value) => value.replace(/[&<>]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character]);
const rent = (tile) => game.listedRent(tile);
function describeSpecial(tile) {
  if (tile.type === 'start') return `经过或到达领取 ${amountText(game.payout(tile.amount, 'wage'))} 和 ${game.passPoints} 点券。${game.market.wage ? ' 工资 ×' + game.market.wage + '。' : ''}`;
  if (tile.type === 'vacation') return `休整或押注转盘可获 ${amountText(game.payout(tile.amount, 'vacation'))} 补贴，也可选择黑市补给。${game.market.vacation ? ' 补贴 ×' + game.market.vacation + '。' : ''}`;
  if (tile.type === 'shop' && game.market.shopPoints) return `${specialDescriptions.shop} 商路整顿额外赠 ${game.market.shopPoints} 点券。`;
  if (tile.type === 'chance' && game.market.chancePoints) return `${specialDescriptions.chance} 机会点券 ×${game.market.chancePoints}。`;
  if (tile.type === 'hub') return `经过或到达时，可花 ${amountText(game.hubFare())} 乘${tile.vehicle}前往任一城市圈。`;
  return specialDescriptions[tile.type];
}
const buildingNames = ['空地', '小木屋', '联排洋房', '金色摩天楼'];
const phaseNames = { decision: "落点选择", deal: "资产协议", ready: '待掷骰', moving: '移动中', bonus: '双倍弹射', transport: '选择路线', shop: '逛道具屋', offer: '投资决策', auction: '快拍竞价', wheel: '幸运转盘', debt: '筹款中', end: '已结算', over: '已结束' };
const pipSets = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
const dieFaces = [['front', 2], ['back', 5], ['top', 1], ['bottom', 6], ['right', 3], ['left', 4]];
const dieMarkup = `<span class="die-camera"><span class="die-cube">${dieFaces.map(([side, value]) =>
  `<span class="die-face" data-side="${side}" data-face="${value}">${Array.from({ length: 9 }, (_, index) =>
    `<span class="pip${pipSets[value].includes(index) ? ' visible' : ''}"></span>`).join('')}</span>`).join('')}</span></span>`;
const diceElements = [...diceTray.querySelectorAll('.die')];
for (const die of diceElements) die.innerHTML = dieMarkup;
const dieAngles = [null, [0, 0], [90, 0], [0, -90], [0, 90], [-90, 0], [180, 0]];
const cubePose = (x, yaw, z) => `rotateY(${yaw}deg) rotateX(${x}deg) rotateZ(${z}deg)`;
const dieOrientation = (value, index) => {
  const [x, z] = dieAngles[value];
  return cubePose(x, index ? -11 : 13, z);
};
function createTile(tile, index, side) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tile';
  button.dataset.type = tile.type;
  button.style.gridArea = gridPosition(index, side).join(' / ');
  if (tile.district) button.style.setProperty('--district', game.regions.get(tile.district).color);
  const model = tile.type === 'hub' && tile.icon === '✈' ? 'airport' : tile.type;
  const illustration = tile.type === 'property' ? buildingArt(tile.houses)
    : `<span class="tile-model" aria-hidden="true">${miniatureImage(model)}</span>`;
  button.innerHTML = `${illustration}<span class="tile-name">${tile.label ?? tile.name}</span><span class="tile-value"></span><span class="owner-flag" aria-hidden="true" hidden></span><span class="boost-badge" aria-hidden="true" hidden>×2</span><span class="road-icon" aria-hidden="true" hidden></span><span class="spirit-marker" aria-hidden="true" hidden></span><span class="risk-label" aria-hidden="true" hidden></span>`;
  button.addEventListener('click', (event) => {
    inspectedTile = inspectedTile === index ? null : index;
    renderTileInspector();
    if (event.detail === 0 && inspectedTile !== null) byId('inspector-close').focus();
  });
  board.append(button);
  return button;
}
const tokens = CHARACTER_IDS.map(() => {
  const piece = document.createElement('span');
  piece.className = 'token';
  piece.setAttribute('aria-hidden', 'true');
  const portrait = document.createElement('span');
  portrait.className = 'token-portrait';
  const arrow = document.createElement('span');
  arrow.className = 'token-arrow';
  const jail = document.createElement('span');
  jail.className = 'token-jail';
  jail.textContent = '休';
  const frozen = document.createElement('span');
  frozen.className = 'token-frozen';
  frozen.textContent = '冻';
  const reverse = document.createElement('span');
  reverse.className = 'token-reverse';
  reverse.textContent = '↶';
  const counter = document.createElement('span');
  counter.className = 'spirit-counter';
  counter.hidden = true;
  piece.append(portrait, counter, arrow, jail, reverse, frozen);
  pieceLayer.append(piece);
  return piece;
});

let game;
let awaitingLaunch = false;
let tiles = [];
let aiTimer;
let lastLog;
let modalView;
let inspectedTile = null;
let fastSpectating = false;
let finaleQueued = null;
let confettiFrame = 0;
let announcedOut = 0;
let wheelAnimation = null;
let stampTimer;
let dialogueFrame = 0;
const effectsEnabled = () => !motion.matches && !fastSpectating;

function clearMatchSave() {
  try { localStorage.removeItem(MATCH_KEY); } catch { /* Storage is optional for local play. */ }
}

let recordsCache;
function recordBook() {
  if (recordsCache) return recordsCache;
  const empty = { played: 0, wins: 0, best: { tidebay: 0, china: 0 }, recent: [] };
  try {
    const saved = JSON.parse(localStorage.getItem(RECORDS_KEY));
    if (saved && inRange(saved.played, 0) && inRange(saved.wins, 0, saved.played)
      && inRange(saved.best?.tidebay, 0) && inRange(saved.best?.china, 0) && Array.isArray(saved.recent)) {
      const recent = saved.recent.slice(0, 24).filter((entry) => entry && validMatchId(entry.id)
        && typeof entry.mapId === 'string' && Object.hasOwn(MAPS, entry.mapId)
        && typeof entry.characterId === 'string' && Object.hasOwn(CHARACTERS, entry.characterId)
        && inRange(entry.place, 1, 4) && inRange(entry.worth, 0) && inRange(entry.round, 1, MAX_ROUNDS));
      const { tidebay, china } = saved.best;
      recordsCache = { played: saved.played, wins: saved.wins, best: { tidebay, china },
        recent: recent.map(({ id, mapId, characterId, place, worth, round }) => ({ id, mapId, characterId, place, worth, round })) };
    }
  } catch { /* A blocked or damaged record book starts with an empty local history. */ }
  return recordsCache ??= empty;
}

function recordFinishedMatch(match) {
  const records = recordBook();
  if (records.recent.some((entry) => entry.id === match.matchId)) return;
  const ranking = match.standings();
  const index = ranking.findIndex(({ player }) => player.id === 0);
  const { player, total } = ranking[index];
  records.played += 1;
  if (index === 0) records.wins += 1;
  records.best[match.mapId] = Math.max(records.best[match.mapId], total);
  records.recent.unshift({ id: match.matchId, mapId: match.mapId, characterId: player.characterId,
    place: index + 1, worth: total, round: match.round });
  if (records.recent.length > 24) records.recent.pop();
  try { localStorage.setItem(RECORDS_KEY, JSON.stringify(records)); } catch { /* The current page can still show its local results. */ }
}

function describeRecords() {
  const { played, wins, best, recent } = recordBook();
  if (!played) return '本地战绩 · 完成首局后记录胜场与最高身价';
  const tops = Object.entries(best).map(([id, total]) => `${MAPS[id].name}最高 ${MAPS[id].currency}${total.toLocaleString('en-US')}`);
  const latest = recent[0];
  const last = latest ? ` · 上局第 ${latest.place} 名` : '';
  return `本地战绩 · ${played} 局 ${wins} 胜${last} · ${tops.join(' · ')}`;
}

function saveMatch() {
  if (awaitingLaunch) return;
  if (game.phase === 'over') { recordFinishedMatch(game); clearMatchSave(); return; }
  try { localStorage.setItem(MATCH_KEY, JSON.stringify(matchSnapshot(game, autoEnd.checked))); }
  catch { /* The active match remains playable if storage is unavailable. */ }
}

let preservedSave = null;
function loadSavedMatch() {
  try {
    const raw = localStorage.getItem(MATCH_KEY);
    if (!raw) return null;
    preservedSave = raw;
    const saved = JSON.parse(raw);
    const match = restoreSnapshot(saved);
    if (match) preservedSave = null;
    return match ? { match, autoFinish: saved.autoEnd } : null;
  } catch {
    return null;
  }
}

function updateSoundButton() {
  soundButton.disabled = !arcade.Context;
  soundButton.setAttribute('aria-pressed', arcade.muted);
  const label = !arcade.Context ? '此浏览器不支持合成音效' : arcade.muted ? '开启音效' : '静音';
  soundButton.setAttribute('aria-label', label);
  soundButton.title = label;
  byId('sound-icon').textContent = arcade.muted ? '×' : '♪';
  byId('sound-text').textContent = arcade.muted ? '静音' : '音效';
}

function playCues() {
  for (const sound of game.audioCues.splice(0)) {
    const quick = turboActive() || fastSpectating || (sound === 'wheel' && (game.active !== 0 || motion.matches));
    arcade.play(sound, quick);
  }
}

function updateTempo() {
  const active = turboActive();
  document.body.dataset.turbo = active;
  turboButton.setAttribute('aria-pressed', active);
  if (active) finishPendingDice?.();
  syncScenery();
  if (game) scheduleTurn();
}

function turnDelay(normal) {
  if (fastSpectating) return 16;
  if (turboActive()) return 120;
  return motion.matches ? 210 : normal;
}

const scenery = new BoardScenery(byId('harbor-life'));

function syncScenery() {
  if (!game) return;
  scenery.sync(game.mapId, game.season, effectsEnabled() && !turboActive() && !document.hidden);
}

function loadBoard() {
  const side = 1 + game.tiles.length / 4;
  board.style.setProperty('--board-size', side);
  board.setAttribute('aria-label', `${game.map.name}棋盘，点击格子查看详情`);
  document.body.dataset.map = game.mapId;
  byId('map-title').textContent = game.map.name;
  byId('map-emblem').textContent = game.mapId === 'china' ? '◇' : '⚓';
  harborArt.src = mapArt[game.mapId] ?? harborSource;
  syncScenery();
  tiles.forEach((tile) => tile.remove());
  tiles = game.tiles.map((tile, index) => createTile(tile, index, side));
}

function showDice(values) {
  diceTray.classList.remove('rolling');
  diceTray.setAttribute('aria-label', values ? `骰子点数 ${values.join(' 和 ')}` : '尚未掷骰');
  paintDice(diceElements, values);
  paintStageDice(values);
  byId('dice-total').textContent = values ? `${values.reduce((sum, value) => sum + value, 0)} 点` : '—';
}

function cancelDiceMotion(die, cube) {
  for (const element of [die, cube]) {
    element.getAnimations().find((animation) => animation.id === 'die-roll')?.cancel();
  }
}

function waitForDice(duration) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      if (finishPendingDice === finish) finishPendingDice = null;
      resolve();
    };
    const timer = setTimeout(finish, duration);
    finishPendingDice = finish;
  });
}

function poseDie(die, value, index) {
  const cube = die.querySelector('.die-cube');
  cancelDiceMotion(die, cube);
  cube.style.transform = dieOrientation(value, index);
  die.dataset.value = value;
  for (const face of cube.children) face.classList.toggle('result-face', Number(face.dataset.face) === value);
  return cube;
}

function paintDice(elements, values) {
  for (const [index, die] of elements.entries()) {
    die.hidden = values?.length === 1 && index === 1;
    poseDie(die, values?.[index] ?? 1, index);
  }
}

function rollDiceVisual(values, duration) {
  diceTray.classList.add('rolling');
  diceTray.setAttribute('aria-label', '正在掷骰');
  byId('dice-total').textContent = '—';
  const projection = stageScene.querySelector('.stage-dice');
  const stageDice = projection ? [...projection.querySelectorAll('.die')] : [];
  for (const group of [diceElements, stageDice]) {
    for (const [index, die] of group.entries()) {
      const value = values[index];
      die.hidden = value === undefined;
      if (value === undefined) continue;
      const previous = Number(die.dataset.value) || 1;
      const cube = poseDie(die, value, index);
      const sign = index === 0 ? 1 : -1;
      const [x, z] = dieAngles[value];
      const yaw = index === 0 ? 13 : -11;
      cube.animate([
        { transform: dieOrientation(previous, index), easing: 'cubic-bezier(.21,.28,.74,.93)' },
        { transform: cubePose(x + 254 * sign, yaw + 355 * sign, z + 166 * sign), offset: .44 },
        { transform: cubePose(x + 713 * sign, yaw + 714 * sign, z + 367 * sign), offset: .78, easing: 'ease-out' },
        { transform: cubePose(x + 724 * sign, yaw + 722 * sign, z + 357 * sign), offset: .90 },
        { transform: cubePose(x + 720 * sign, yaw + 720 * sign, z + 360 * sign) },
      ], { duration, id: 'die-roll' });
      die.animate([
        { transform: 'translate(0,0)', easing: 'cubic-bezier(.22,.53,.34,1)' },
        { transform: `translate(${sign * 21}%,-62%)`, offset: .27, easing: 'ease-in' },
        { transform: `translate(${sign * -12}%,8%)`, offset: .61, easing: 'ease-out' },
        { transform: `translate(${sign * -6}%,-12%)`, offset: .78, easing: 'ease-in' },
        { transform: 'translate(0,0)' },
      ], { duration, id: 'die-roll' });
    }
  }
}

function playersOnTile(index) {
  return game.players.filter((seat) => !seat.bankrupt && seat.position === index);
}

function piecePoint(player) {
  const tile = tiles[player.position];
  const token = tokens[player.id];
  if (token.hidden || token.parentElement !== tile) return tileCenter(player.position);
  return [
    tile.offsetLeft + tile.clientLeft + token.offsetLeft,
    tile.offsetTop + tile.clientTop + token.offsetTop,
  ];
}

function renderPositions(jumpingId, hop = 142) {
  tiles.forEach((tile, index) => {
    tile.classList.toggle('current', !game.current.bankrupt && game.phase !== 'over' && game.current.position === index);
    tile.classList.toggle('occupied', game.players.some((seat) => !seat.bankrupt && seat.position === index));
  });
  for (const [id, token] of tokens.entries()) {
    const player = game.players[id];
    token.hidden = !player || player.bankrupt;
    if (token.hidden) {
      if (token.parentElement !== pieceLayer) pieceLayer.append(token);
      continue;
    }
    token.style.setProperty('--player', player.character.color);
    token.dataset.character = player.characterId;
    token.querySelector('.token-jail').hidden = player.position !== game.jailIndex
      || (!player.skip && !(id === game.active && game.phase === 'end' && game.dice === null));
    token.querySelector('.token-frozen').hidden = !player.frozen;
    token.querySelector('.token-reverse').hidden = !player.reverse;
    token.toggleAttribute('data-reverse', player.reverse);
    if (player.bombSteps > 0) token.dataset.bomb = player.bombSteps;
    else delete token.dataset.bomb;
    const counter = token.querySelector('.spirit-counter');
    const spirit = SPIRITS[player.spirit?.id];
    counter.hidden = !spirit;
    if (spirit) {
      counter.dataset.luck = spirit.luck;
      counter.textContent = `${spirit.icon}${player.spirit.turns}`;
    }
    const occupants = playersOnTile(player.position);
    token.dataset.stack = occupants.length;
    const tile = tiles[player.position];
    const from = jumpingId === id && effectsEnabled() ? token.getBoundingClientRect() : null;
    if (token.parentElement !== tile) tile.append(token);
    token.style.left = `${(occupants.indexOf(player) + .5) * 100 / occupants.length}%`;
    if (from) {
      token.getAnimations().find((animation) => animation.id === 'piece-hop')?.cancel();
      const to = token.getBoundingClientRect();
      const dx = from.left + (from.width - to.width) / 2 - to.left;
      const dy = from.top + (from.height - to.height) / 2 - to.top;
      const arc = Math.max(10, Math.min(32, to.width * 1.42));
      token.classList.add('in-flight');
      const flight = token.animate([
        { transform: `translate(${dx}px,${dy}px) translate(-50%,-50%) scale(1.2,.8)` },
        { transform: `translate(${dx * .48}px,${dy * .48 - arc}px) translate(-50%,-50%) scale(.9,1.15)`, offset: .42 },
        { transform: 'translate(-50%,-50%) scale(1.23,.74)', offset: .81 },
        { transform: 'translate(-50%,-50%) scale(1)' },
      ], { id: 'piece-hop', duration: hop, easing: 'ease-out' });
      const clearFlight = () => {
        if (!token.getAnimations().some((animation) => animation.id === 'piece-hop')) token.classList.remove('in-flight');
      };
      flight.finished.then(clearFlight, clearFlight);
    }
    token.classList.toggle('active', game.active === id && game.phase !== 'over');
  }
  positionDialogue();
  if (jumpingId !== undefined && dialogue.childElementCount && effectsEnabled()) trackDialogue(hop);
}

function addEffect(className, text) {
  if (!effectsEnabled()) return null;
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  element.addEventListener('animationend', () => element.remove(), { once: true });
  feedback.append(element);
  return element;
}

function paintStageDice(values) {
  const projection = stageScene.querySelector('.stage-dice');
  if (!projection || !values) return;
  paintDice([...projection.querySelectorAll('.die')], values);
  if (!projection.classList.contains('landed')) {
    projection.classList.replace('rolling', 'landed');
    projection.querySelector('output').textContent = `${values.reduce((sum, value) => sum + value, 0)} 点`;
    projection.addEventListener('animationend', (event) => {
      if (event.target === projection) projection.remove();
    });
  }
}

function chanceOutcome(event) {
  if (event.choice) return "稳健签约 / 联合押注";
  if (event.points) return `获得 ${event.points * (game.market.chancePoints ?? 1)} 点券`;
  if (event.cash) return `领取 ${amountText(event.cash)}`;
  if (event.jail) return '前往拘留所';
  if (event.rest) return '留在原地';
  return `再走 ${event.move} 格`;
}

function placeEffect(element, x, y) {
  element.style.left = `${x}px`;
  element.style.top = `${y}px`;
}

const burstColors = { rent: '#ffc965a8', build: '#f6ca7878', blast: '#f56843b0', bust: '#bc4653ad', jackpot: '#ffcc55bc' };

function stageBurst(kind, label = '') {
  if (!effectsEnabled()) return;
  const quick = turboActive();
  const hot = kind === 'blast' || kind === 'bust';
  const light = document.createElement('span');
  light.className = 'table-shine';
  light.style.setProperty('--shine', burstColors[kind]);
  light.addEventListener('animationend', () => light.remove(), { once: true });
  tableFx.replaceChildren(light);
  const narrow = board.clientWidth < 420;
  const count = quick ? 5 : narrow ? 8 : 14;
  const radius = stageScene.clientWidth * (narrow ? .24 : .32);
  const particles = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    const spark = document.createElement('span');
    const angle = i / count * Math.PI * 2;
    const range = radius * (.58 + (i % 4) * .15);
    spark.className = `stage-spark${hot ? ' hot' : ''}`;
    spark.style.setProperty('--fx-x', `${Math.round(Math.cos(angle) * range)}px`);
    spark.style.setProperty('--fx-y', `${Math.round(Math.sin(angle) * range * .66 - 12)}px`);
    spark.style.setProperty('--fx-turn', `${i * 31 + 75}deg`);
    spark.style.setProperty('--delay', `${quick ? i * 7 : i * 15}ms`);
    spark.addEventListener('animationend', () => spark.remove(), { once: true });
    particles.append(spark);
  }
  stageScene.append(particles);
  if (label) {
    stageScene.querySelector('.table-beat')?.remove();
    const beat = document.createElement('span');
    beat.className = 'table-beat';
    beat.textContent = label;
    beat.addEventListener('animationend', () => beat.remove(), { once: true });
    stageScene.append(beat);
  }
}

function showPayment({ index, creditor, amount }) {
  if (creditor !== null) stageBurst('rent', `租金到账 · ${amountText(amount)}`);
  const [x, y] = tileCenter(index);
  const [toX, toY] = creditor === null ? [board.clientWidth / 2, board.clientHeight / 2]
    : piecePoint(game.players[creditor]);
  const dx = toX - x;
  const dy = toY - y;
  const count = turboActive() ? 4 : board.clientWidth < 420 ? 7 : 13;
  for (let i = 0; i < count; i += 1) {
    const coin = addEffect('payment-coin', '');
    const spread = (i - (count - 1) / 2) * (board.clientWidth < 420 ? 3 : 7);
    placeEffect(coin, x, y);
    coin.style.setProperty('--coin-delay', `${i * 23}ms`);
    coin.style.setProperty('--arc-x', `${dx * .24 + spread}px`);
    coin.style.setProperty('--arc-y', `${dy * .24 - 18}px`);
    coin.style.setProperty('--fly-x', `${dx + spread}px`);
    coin.style.setProperty('--fly-y', `${dy}px`);
  }
}

function showStageEvents() {
  const events = game.stageEvents.splice(0);
  if (!effectsEnabled()) stageScene.replaceChildren();
  for (const scene of events) {
    if (!effectsEnabled() && scene.kind !== 'wheelResult') continue;
    switch (scene.kind) {
      case 'dice': {
        stageScene.querySelector('.stage-dice,.stage-chance')?.remove();
        const projection = document.createElement('div');
        projection.className = 'stage-dice rolling';
        const dice = diceElements.map((die) => die.cloneNode(true));
        for (const [index, die] of dice.entries()) die.hidden = index >= scene.values.length;
        projection.append(...dice, document.createElement('output'));
        stageScene.prepend(projection);
        break;
      }
      case 'chance': {
        stageScene.querySelector('.stage-dice,.stage-chance')?.remove();
        const chance = document.createElement('div');
        chance.className = 'stage-chance';
        chance.innerHTML = `<div class="chance-turn">
          <div class="chance-face chance-back">✦</div>
          <div class="chance-face chance-front"><small>${escapeText(scene.tileName)} · 机会卡</small>
            <strong>${escapeText(scene.event.title)}</strong><small>${chanceOutcome(scene.event)}</small></div>
          </div>`;
        stageScene.prepend(chance);
        setTimeout(() => chance.remove(), turboActive() ? 520 : 1580);
        break;
      }
      case 'build':
      case 'jail': {
        const element = scene.kind === 'build' ? tiles[scene.index].querySelector('.building') : tiles[scene.index];
        const effect = scene.kind === 'build' ? 'build-pop' : 'detain-flash';
        element.classList.add(effect);
        element.addEventListener('animationend', () => element.classList.remove(effect), { once: true });
        if (scene.kind === 'build') {
          const ring = addEffect('build-ripple', '');
          if (ring) placeEffect(ring, ...tileCenter(scene.index));
          stageBurst('build');
        }
        if (scene.kind === 'jail') {
          stageScene.querySelector('.stage-alert')?.remove();
          const alert = document.createElement('div');
          alert.className = 'stage-alert';
          alert.textContent = `拘留通报 · ${scene.name}暂停一回合`;
          alert.addEventListener('animationend', () => alert.remove(), { once: true });
          stageScene.append(alert);
        }
        break;
      }
      case 'payment': showPayment(scene); break;
      case 'season': {
        stageScene.querySelector('.season-flare')?.remove();
        const notice = document.createElement('span');
        notice.className = 'season-flare';
        notice.textContent = `${scene.icon} ${scene.name}`;
        notice.addEventListener('animationend', () => notice.remove(), { once: true });
        stageScene.append(notice);
        break;
      }
      case 'wheelResult': {
        stageScene.querySelector('.wheel-result')?.remove();
        const result = document.createElement('div');
        const title = document.createElement('strong');
        result.className = 'wheel-result';
        result.dataset.sector = scene.sector;
        if (scene.sector === 0) stageBurst('jackpot');
        title.textContent = WHEEL_PRIZES[scene.sector].name;
        result.append(title, ' · ' + scene.detail);
        stageScene.append(result);
        setTimeout(() => result.remove(), turboActive() || !effectsEnabled() ? 760 : 1450);
        break;
      }
    }
  }
}

function buildingArt(houses, landmark = null) {
  const site = LANDMARKS[landmark];
  const model = landmark ?? houseModels[houses];
  return `<span class="building level-${houses}${site ? ' landmark' : ''}" data-model="${model}"${site ? ` data-landmark="${landmark}" data-badge="${site.badge}"` : ''} aria-hidden="true">${miniatureImage(model)}</span>`;
}

function describeRent(tile, ownerId = tile.owner, landmark = tile.landmark, houses = tile.houses) {
  if (tile.mortgaged) return '抵押期间暂停租金及地标收益';
  const factors = game.rentFactors(tile, ownerId, landmark, houses);
  const owner = game.players[ownerId];
  if (owner?.character.rentRate) factors.push([owner.character.talent, owner.character.rentRate / 100]);
  if (owner?.spirit?.id === 'wealth') factors.push(['财神', 2]);
  return factors.map(([name, factor]) => `${name} ×${factor}`).join(' · ');
}

function renderAuction() {
  const sale = game.auction;
  const tile = game.tiles[sale.index];
  const district = game.regions.get(tile.district);
  const distressed = sale.kind === "distress";
  const seats = game.players.map((player) => {
    const id = player.id;
    const state = id === sale.leaderId ? '领先'
      : id === sale.turnId ? '出价中' : id === sale.passerId ? (distressed ? '挂牌' : '原弃购')
      : sale.bidders.includes(id) ? '在拍' : '离席';
    return `<span class="auction-seat" aria-current="${id === sale.turnId}"><span class="portrait auction-avatar" data-character="${player.characterId}" style="--seat:${player.character.color}" aria-hidden="true"></span><strong>${player.name}</strong><small>${state} · ${amountText(player.cash)}</small><small>${sale.bidders.includes(id) ? (game.regionMultiplier(tile, id) > 1 ? "可成垄断 · " : "") + (player.cash - (id === sale.leaderId ? sale.currentBid : game.minAuctionBid()) < player.reserve + (game.market.reserve ?? 0) ? "现金吃紧" : "现金可周转") : ""}</small></span>`;
  }).join('');
  const min = game.minAuctionBid();
  const human = sale.turnId === 0;
  const controls = human ? `<div class="auction-actions">
    <button class="button primary" type="button" data-auction-action="bid" ${game.canBid(0, min) ? '' : 'disabled'}>出价 ${amountText(min)}</button>
    <button class="button" type="button" data-auction-action="raise" ${game.canBid(0, min + sale.step) ? '' : 'disabled'}>+2档 ${amountText(min + sale.step)}</button>
    <button class="button" type="button" data-auction-action="pass">弃拍</button></div>` : '';
  const html = `<section class="deed-preview auction-deed" aria-label="快拍竞价" style="--deed:${district.color}">
    <div class="deed-head"><span>${distressed ? "急售接盘" : "快拍竞价"} · ${tile.name}</span><span>${district.name}</span></div>
    <div class="deed-rents"><span>${distressed ? "资产重建价" : "地块原价"}<b>${amountText(distressed ? rebuildCost(tile, houseCost, landmarkCost) : tile.price)}</b></span>
      <span>${sale.leaderId === null ? '起拍价' : '最高出价'}<b>${amountText(sale.currentBid || sale.startPrice)}</b></span></div>
    <div class="auction-seats" aria-label="竞拍席位">${seats}</div>
    <p class="auction-status" role="status">${human ? '轮到你出价' : `等待${game.players[sale.turnId].name}出价`} · 每档 ${amountText(sale.step)}${SEASONS[sale.pricingSeason].auction ? ` · 起拍 ×${SEASONS[sale.pricingSeason].auction}` : ''}</p>${controls}
    </section>`;
  const key = JSON.stringify([sale, human ? game.players[0].cash : null]);
  if (stageOffer.firstElementChild?.dataset.key !== key) {
    stageOffer.innerHTML = html;
    stageOffer.firstElementChild.dataset.key = key;
  }
}

function renderSeason() {
  document.body.dataset.season = game.season;
  syncScenery();
  const remaining = Math.min(SEASON_LENGTH - ((game.round - 1) % SEASON_LENGTH), MAX_ROUNDS + 1 - game.round);
  const closing = game.round + remaining > MAX_ROUNDS;
  const countdown = game.phase === 'over' ? '已终局' : closing ? `${remaining} 轮后终局` : `${remaining} 轮后切换`;
  byId('season-icon').textContent = game.market.icon;
  byId('season-name').textContent = game.market.name;
  byId('season-count').textContent = countdown;
  byId('season-badge').title = `${game.market.name} · ${countdown}。${game.market.hint}`;
  byId('season-note').textContent = game.market.hint;
}

function toggleSeasonNote(show) {
  byId('season-badge').setAttribute('aria-expanded', show);
  byId('season-note').hidden = !show;
}

function wheelArt(spin) {
  const point = (angle, radius) => {
    const radians = angle * Math.PI / 180;
    return [100 + Math.cos(radians) * radius, 100 + Math.sin(radians) * radius].map((value) => value.toFixed(2));
  };
  const sectors = WHEEL_PRIZES.map(({ label, color }, index) => {
    const angle = index * 60 - 90;
    const start = point(angle - 30, 96).join(' ');
    const finish = point(angle + 30, 96).join(' ');
    const [x, y] = point(angle, 64);
    return `<path d="M100 100 L${start} A96 96 0 0 1 ${finish} Z" fill="${color}" stroke="#ffe8af" stroke-width="2"/><text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central">${label}</text>`;
  }).join('');
  return `<div class="wheel-dial" aria-hidden="true">
    <svg class="wheel-disc${spin.spinning ? ' spinning' : ''}" viewBox="0 0 200 200"${spin.spinning ? ` style="--wheel-turn:${1440 - spin.sector * 60}deg"` : ''}>${sectors}<circle cx="100" cy="100" r="98" fill="none" stroke="#fff0b8" stroke-width="4"/></svg>
    <svg class="wheel-pointer" viewBox="0 0 200 200"><path d="M100 14 109 40 100 34 91 40Z M97 34h6v66h-6z" fill="#fff1af"/><circle cx="100" cy="100" r="13" fill="#ffe79c" stroke="#703b22" stroke-width="3"/><circle cx="100" cy="100" r="5" fill="#a15d2e"/></svg>
  </div>`;
}

function renderWheel() {
  const spin = game.wheel;
  const key = `wheel-${game.active}-${spin.tileIndex}-${spin.spinning}`;
  if (stageOffer.firstElementChild?.dataset.key === key) return;
  const human = spin.playerId === 0;
  const message = spin.spinning ? '揭晓奖项…' : human ? '转动幸运盘' : `${game.current.name}即将转盘`;
  stageOffer.innerHTML = `<section class="deed-preview wheel-deed" aria-label="潮湾幸运大转盘" style="--deed:#e5ad53">
    <div class="deed-head"><span>潮湾幸运大转盘</span><span>${game.tiles[spin.tileIndex].name}</span></div>
    ${wheelArt(spin)}
    <button type="button" class="button primary" data-spin-wheel ${human && !spin.spinning ? '' : 'disabled'}>${message}</button>
  </section>`;
  stageOffer.firstElementChild.dataset.key = key;
}

function spinWheel(match = game) {
  if (match !== game || !match.beginWheelSpin()) return;
  wheelAnimation = match.active === 0 && effectsEnabled() && !turboActive()
    ? { match, until: performance.now() + 1200 } : null;
  updateAndContinue();
}

function renderStageOffer() {
  if (['decision', 'deal'].includes(game.phase)) {
    stageOffer.hidden = false;
    const markup = game.phase === 'decision' ? decisionMarkup(game) : negotiationMarkup(game, escapeText);
    if (stageOffer.firstChild?.dataset.stageMarkup !== markup) {
      stageOffer.innerHTML = markup;
      stageOffer.firstChild.dataset.stageMarkup = markup;
    }
    return;
  }
  if (game.phase === 'wheel') {
    stageOffer.hidden = false;
    renderWheel();
    return;
  }
  if (game.phase === 'auction') {
    stageOffer.hidden = false;
    renderAuction();
    return;
  }
  const offer = game.active === 0 && game.phase === 'offer' ? game.offer : null;
  stageOffer.hidden = !offer;
  if (!offer) {
    if (stageOffer.hasChildNodes()) stageOffer.replaceChildren();
    return;
  }
  const { kind, tile, cost, choice, pricingSeason } = offer;
  const buying = kind === 'buy';
  const developing = kind === 'landmark';
  const district = game.regions.get(tile.district);
  const currentRent = game.listedRent(tile, tile.houses, false, game.active);
  const nextLevel = developing ? MAX_HOUSES : tile.houses + 1;
  const nextRent = game.listedRent(tile, nextLevel, false, game.active, choice);
  const currentFactors = describeRent(tile, game.active);
  const nextFactors = describeRent(tile, game.active, choice, nextLevel);
  const priceFactor = game.pricingFactor(kind, pricingSeason);
  const notes = [
    developing ? LANDMARKS[choice].hint : '',
    currentFactors && currentFactors !== nextFactors ? `现租 ${currentFactors}` : '',
    nextFactors ? `${currentFactors === nextFactors ? '租金' : '建成后'} ${nextFactors}` : '',
    priceFactor !== 1 ? `${SEASONS[pricingSeason].short}报价 ×${priceFactor}`
      : pricingSeason !== game.season && game.pricingFactor(kind) !== 1 ? '续局沿用原报价' : '',
  ].filter(Boolean).join(' · ');
  const affordable = game.current.cash >= cost;
  const key = [game.mapId, tile.name, kind, cost, currentRent, nextRent, affordable, choice, notes].join('|');
  if (stageOffer.firstElementChild?.dataset.key === key) return;
  const focused = stageOffer.contains(document.activeElement) ? document.activeElement.dataset : {};
  const options = developing ? `<div class="landmark-picks" role="group" aria-label="商业地标">
    ${Object.entries(LANDMARKS).map(([id, site]) => `<button class="button" type="button" data-landmark-choice="${id}" aria-pressed="${id === choice}"><b>${site.badge}</b> ${site.name}</button>`).join('')}</div>` : '';
  stageOffer.innerHTML = `<section class="deed-preview${developing ? ' landmark-deed' : ''}" aria-label="地契预览" style="--deed:${district.color}">
    <div class="deed-head"><span>${developing ? '商业地标' : '地契预览'}</span><span>${district.name}</span></div>
    <div class="deed-land">${buildingArt(tile.houses, choice)}
      <div><strong>${tile.name}</strong><small>${developing ? LANDMARKS[choice].name : buildingNames[tile.houses]}</small></div></div>
    ${options}
    <div class="deed-rents"><span>${buying ? '购入后租金' : '现租'}<b>${amountText(currentRent)}</b></span>
      <span>${developing ? '建成后租金' : '加建后租金'}<b>${amountText(nextRent)}</b></span></div>
    ${notes ? `<p class="deed-perks">${notes}</p>` : ''}
    <div class="deed-actions"><button class="button primary" type="button" data-invest="yes" ${affordable ? '' : 'disabled'}>${buying ? '购地' : developing ? '建造' : '建房'} ${amountText(cost)}</button>
      <button class="button" type="button" data-invest="no">${buying ? '放弃 · 转快拍' : '放弃'}</button></div>
    </section>`;
  stageOffer.firstElementChild.dataset.key = key;
  if (focused.landmarkChoice) stageOffer.querySelector(`[data-landmark-choice="${focused.landmarkChoice}"]`)?.focus({ preventScroll: true });
  if (focused.invest) (stageOffer.querySelector(`[data-invest="${focused.invest}"]:enabled`)
    ?? stageOffer.querySelector('[data-invest="no"]')).focus({ preventScroll: true });
}

function showSpiritNotices() {
  for (const { index, badge, tone } of game.spiritNotices.splice(0)) {
    const flare = addEffect('spirit-flare', badge);
    if (!flare) continue;
    flare.dataset.luck = badge === '金光离体' ? 'good' : tone;
    const [x, y] = tileCenter(index);
    const margin = flare.offsetWidth / 2 + 2;
    flare.style.left = `${Math.max(margin, Math.min(board.clientWidth - margin, x))}px`;
    flare.style.top = `${Math.max(20, y)}px`;
  }
}

function positionDialogue() {
  const edge = 8;
  const placed = [];
  for (const bubble of [...dialogue.children]) {
    const token = tokens[Number(bubble.dataset.speaker)];
    if (token.hidden) { bubble.remove(); continue; }
    const anchor = token.getBoundingClientRect();
    const center = anchor.left + anchor.width / 2;
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    const left = Math.max(edge, Math.min(innerWidth - width - edge, center - width / 2));
    const above = anchor.top - height - 8;
    const below = anchor.bottom + 8;
    const clampY = (top) => Math.max(edge, Math.min(innerHeight - height - edge, top));
    const candidates = [above, below, ...placed.flatMap((box) => [box.top - height - 8, box.bottom + 8])].map(clampY);
    const top = candidates.find((y) => placed.every((box) => left >= box.right + 5 || left + width + 5 <= box.left
      || y >= box.bottom + 7 || y + height + 7 <= box.top)) ?? clampY(above);
    bubble.dataset.side = top + height / 2 > anchor.top ? 'below' : 'above';
    bubble.style.left = `${left}px`;
    bubble.style.top = `${top}px`;
    bubble.style.setProperty('--tail-x', `${Math.max(8, Math.min(width - 8, center - left))}px`);
    placed.push({ left, right: left + width, top, bottom: top + height });
  }
}

function trackDialogue(duration) {
  cancelAnimationFrame(dialogueFrame);
  const until = performance.now() + duration;
  const follow = (now) => {
    positionDialogue();
    if (now < until && dialogue.childElementCount) dialogueFrame = requestAnimationFrame(follow);
  };
  dialogueFrame = requestAnimationFrame(follow);
}

function showRoleSpeech() {
  const speeches = game.speech.splice(0);
  if (fastSpectating) return;
  for (const { playerId, text } of speeches) {
    if (tokens[playerId].hidden) continue;
    dialogue.querySelector(`[data-speaker="${playerId}"]`)?.remove();
    const player = game.players[playerId];
    const bubble = document.createElement('div');
    bubble.className = 'role-bubble';
    bubble.dataset.speaker = playerId;
    bubble.style.setProperty('--voice', player.character.color);
    const name = document.createElement('strong');
    name.textContent = player.name;
    bubble.append(name, text);
    dialogue.append(bubble);
    if (dialogue.childElementCount > 2) dialogue.firstElementChild.remove();
    setTimeout(() => bubble.remove(), 2550);
  }
  positionDialogue();
}

function showBankruptcy() {
  if (game.eliminated <= announcedOut) return;
  announcedOut = game.eliminated;
  const player = game.players.find((entry) => entry.elimination === announcedOut);
  const stamp = byId('bankrupt-stamp');
  byId('bankrupt-name').textContent = player.name;
  stamp.hidden = true;
  void stamp.offsetWidth;
  stamp.hidden = false;
  if (effectsEnabled()) {
    document.body.classList.remove('screen-shake');
    void document.body.offsetWidth;
    document.body.classList.add('screen-shake');
    stageBurst('bust');
  }
  clearTimeout(stampTimer);
  stampTimer = setTimeout(() => {
    stamp.hidden = true;
    document.body.classList.remove('screen-shake');
  }, turboActive() ? 510 : 1450);
}

function confetti() {
  if (!effectsEnabled()) return;
  const canvas = byId('confetti');
  const context = canvas.getContext('2d');
  if (!context) return;
  const colors = ['#ffd36b', '#fff2a8', '#ff7c8d', '#85e1ce', '#a8bbff', '#dc9cfa'];
  const emitters = [[.12, .86, 1], [.88, .86, -1], [.5, .35, 0]];
  const ribbons = emitters.flatMap(([x, y, direction], burst) => Array.from({ length: 42 }, () => ({
    x, y, vx: direction * (155 + Math.random() * 230) + (Math.random() - .5) * 260,
    vy: -(140 + Math.random() * 395), delay: burst * .13 + Math.random() * .22,
    size: 3 + Math.random() * 7, spin: (Math.random() - .5) * 18, round: Math.random() < .24,
    color: colors[Math.floor(Math.random() * colors.length)],
  })));
  const start = performance.now();
  const paint = (time) => {
    const seconds = (time - start) / 1000;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!finale.open || motion.matches || seconds > 2.75) {
      context.clearRect(0, 0, width, height);
      confettiFrame = 0;
      return;
    }
    const pixel = Math.min(2, devicePixelRatio || 1);
    if (canvas.width !== Math.round(width * pixel) || canvas.height !== Math.round(height * pixel)) {
      canvas.width = Math.round(width * pixel);
      canvas.height = Math.round(height * pixel);
    }
    context.setTransform(pixel, 0, 0, pixel, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const ribbon of ribbons) {
      const t = seconds - ribbon.delay;
      if (t < 0) continue;
      context.save();
      context.translate(ribbon.x * width + ribbon.vx * t, ribbon.y * height + ribbon.vy * t + 245 * t * t);
      context.rotate(ribbon.spin * t);
      context.globalAlpha = Math.min(1, Math.max(0, (2.45 - t) / .68));
      context.fillStyle = ribbon.color;
      if (ribbon.round) {
        context.beginPath(); context.arc(0, 0, ribbon.size / 2, 0, Math.PI * 2); context.fill();
      } else context.fillRect(0, 0, ribbon.size, ribbon.size * .55);
      context.restore();
    }
    confettiFrame = requestAnimationFrame(paint);
  };
  confettiFrame = requestAnimationFrame(paint);
}

const honorsByStat = [
  ['rentsCollected', '收租大亨', '累计收租'],
  ['auctionsWon', '快拍猎手', '快拍得地'],
  ['landmarksBuilt', '地标筑梦师', '建成地标'],
  ['cardsPlayed', '道具宗师', '使用卡牌'],
  ['wheelWins', '好运锦鲤', '转盘大奖'],
];
const statValue = (name, value) => name === 'rentsCollected' ? amountText(value) : `${value} 次`;

function renderMedals(ranking) {
  const medals = honorsByStat.flatMap(([key, title]) => {
    const best = Math.max(...ranking.map(({ player }) => player.stats[key]));
    if (best <= 0) return [];
    const leaders = ranking.filter(({ player }) => player.stats[key] === best).map(({ player }) => player.name);
    return [`<li><b>${title}</b><span>${leaders.join('、')} · ${statValue(key, best)}</span></li>`];
  });
  byId('finale-achievements').innerHTML = `<h3 id="medal-title">本局风采勋章</h3>${medals.length
    ? `<ul class="medal-list">${medals.join('')}</ul>` : '<p class="record-line">本局尚无勋章达成。</p>'}`;
}

function podiumStats(player) {
  return honorsByStat.map(([key, , label]) => `<div><dt>${label}</dt><dd>${statValue(key, player.stats[key])}</dd></div>`).join('');
}

function showFinale(celebrate) {
  if (game.phase !== 'over' || finale.open) return;
  if (modal.open) modal.close();
  closeHand();
  const ranking = game.standings();
  const medal = ['1st', '2nd', '3rd'];
  const honors = { grower: '温室金主', broker: '海港商冠', tinker: '巧匠地产王', courier: '极速地王' };
  byId('finale-reason').textContent = game.finishReason === 'limit'
    ? `第 ${MAX_ROUNDS} 轮结束 · 按净资产排名` : `${game.winner.name}是最后一位未破产的选手`;
  byId('podium').innerHTML = ranking.slice(0, 3).map(({ player, total, lands }, index) => `<article class="podium-entry" data-place="${index + 1}">
    <span class="podium-medal">${medal[index]}</span><span class="podium-portrait portrait" data-character="${player.characterId}" aria-hidden="true"></span>
    <h3>${player.name}</h3><p class="podium-honor">${index === 0 ? `MVP · ${honors[player.characterId]}` : player.bankrupt ? '破产出局' : player.character.talent}</p>
    <dl><div><dt>最终身价</dt><dd>${amountText(total)}</dd></div><div><dt>名下地皮</dt><dd>${lands} 块</dd></div><div><dt>最高单笔收租</dt><dd>${amountText(player.highestRent)}</dd></div></dl><dl class="podium-stats" aria-label="本局高光">${podiumStats(player)}</dl></article>`).join('');
  byId('finale-others').innerHTML = ranking.slice(3).map(({ player, total, lands }, index) => `<li>
    <span>${index + 4}th</span><span class="portrait" data-character="${player.characterId}" aria-hidden="true"></span><strong>${player.name}</strong>
    <span>最终身价 ${amountText(total)}</span><span>地皮 ${lands} 块</span><span>最高单笔收租 ${amountText(player.highestRent)}</span>
    <span class="other-stats">${honorsByStat.map(([key, , label]) => `${label} ${statValue(key, player.stats[key])}`).join(' · ')}</span></li>`).join('');
  renderMedals(ranking);
  byId('finale-records').textContent = describeRecords();
  finale.showModal();
  finale.scrollTop = 0;
  byId('return-board').focus({ preventScroll: true });
  if (celebrate) confetti();
}

function hideFinale() {
  cancelAnimationFrame(confettiFrame);
  confettiFrame = 0;
  const canvas = byId('confetti');
  canvas.width = 1;
  canvas.height = 1;
  if (finale.open) finale.close();
}

function signedAmount(amount) { return (amount < 0 ? '-' : '+') + amountText(Math.abs(amount)); }

function showCashEvents() {
  const events = game.cashEvents.splice(0);
  if (!effectsEnabled()) return;
  const layers = new Map();
  for (const { playerId, amount, reason } of events) {
    const avatar = byId('players').querySelector('[data-player="' + playerId + '"] .avatar');
    const slot = layers.get(playerId) ?? 0;
    layers.set(playerId, slot + 1);
    for (const [anchor, token] of [[avatar, false], [tokens[playerId], true]]) {
      if (!anchor?.getClientRects().length) continue;
      const rect = anchor.getBoundingClientRect();
      const badge = document.createElement('span');
      badge.className = 'ledger-pop' + (amount < 0 ? ' loss' : '') + (token ? ' token-pop' : '');
      badge.dataset.player = playerId;
      const value = document.createElement('strong');
      const detail = document.createElement('small');
      value.textContent = signedAmount(amount);
      detail.textContent = '[' + reason + ']';
      badge.append(value, detail);
      badge.addEventListener('animationend', () => badge.remove(), { once: true });
      ledgerFx.append(badge);
      if (ledgerFx.childElementCount > 12) ledgerFx.firstElementChild.remove();
      const margin = badge.offsetWidth / 2 + 4;
      const x = rect.left + rect.width / 2;
      badge.style.left = Math.max(margin, Math.min(innerWidth - margin, x)) + 'px';
      const shift = slot * (badge.offsetHeight + 4);
      badge.style.top = Math.max(56 + badge.offsetHeight, rect.top - 3 - shift) + 'px';
    }
  }
}

function tileValue(tile) {
  if (tile.type === 'property') {
    if (tile.owner === null) return amountText(tile.price);
    return tile.mortgaged ? '已抵押' : `租 ${amountText(rent(tile))}`;
  }
  if (tile.type === 'hub') return `票 ${amountText(game.hubFare())}`;
  if (tile.type === 'shop') return '点券买卡';
  if (tile.amount) {
    const amount = tile.type === 'start' ? game.payout(tile.amount, 'wage')
      : tile.type === 'vacation' ? game.payout(tile.amount, 'vacation') : tile.amount;
    return `${tile.type === 'tax' ? '−' : '+'}${amountText(amount)}`;
  }
  return { chance: '抽事件', jail: '可探访', arrest: '去拘留所' }[tile.type];
}

function renderBoard() {
  for (const [index, tile] of game.tiles.entries()) {
    const button = tiles[index];
    const value = tileValue(tile);
    button.querySelector('.tile-value').textContent = value;
    button.classList.toggle('mortgaged', Boolean(tile.mortgaged));
    const owner = game.players[tile.owner];
    button.style.setProperty('--owner', owner?.character.color ?? 'transparent');
    button.querySelector('.owner-flag').hidden = !owner;
    const roadIcon = button.querySelector('.road-icon');
    const entity = game.road.get(index);
    roadIcon.hidden = !entity;
    if (entity && roadIcon.dataset.kind !== entity.type) {
      roadIcon.dataset.kind = entity.type;
      roadIcon.innerHTML = miniatureImage(entity.type);
    } else if (!entity && roadIcon.dataset.kind) {
      delete roadIcon.dataset.kind;
      roadIcon.replaceChildren();
    }
    const spirit = SPIRITS[game.spirits.get(index)];
    const marker = button.querySelector('.spirit-marker');
    marker.hidden = !spirit;
    if (spirit) {
      marker.dataset.luck = spirit.luck;
      marker.textContent = spirit.icon;
      button.dataset.spiritTitle = `${spirit.name}，${spirit.hint}`;
    } else delete button.dataset.spiritTitle;
    button.dataset.baseTitle = [button.dataset.spiritTitle, tile.type === "property" ? describeRent(tile) : ""].filter(Boolean).join(" · ");
    button.title = button.dataset.baseTitle;
    if (tile.type === 'property') {
      const structure = button.firstElementChild;
      const model = tile.landmark ?? houseModels[tile.houses];
      if (structure.dataset.model !== model) {
        structure.outerHTML = buildingArt(tile.houses, tile.landmark);
      }
      button.classList.toggle('monopoly', game.regionMultiplier(tile) > 1);
      button.querySelector('.boost-badge').hidden = !tile.boost;
    }
    const details = owner ? `，归属${owner.name}，${LANDMARKS[tile.landmark]?.name ?? buildingNames[tile.houses]}${tile.boost ? '，有旺铺翻倍' : ''}${button.classList.contains('monopoly') ? '，街区垄断' : ''}` : '';
    button.setAttribute('aria-label', `${tile.name}，${value}${details}${entity ? `，有${CARDS[entity.type].name}` : ''}${spirit ? `，有${spirit.name}` : ''}，查看详情`);
  }
}

function renderTileInspector() {
  for (const [index, item] of tiles.entries()) item.classList.toggle('inspected', index === inspectedTile);
  inspector.hidden = inspectedTile === null;
  if (inspector.hidden) return;
  const tile = game.tiles[inspectedTile];
  const spirit = SPIRITS[game.spirits.get(inspectedTile)];
  const road = game.road.get(inspectedTile);
  byId('inspector-title').textContent = tile.name;
  const details = byId('inspector-detail');
  if (tile.type === 'property') {
    const owner = game.players[tile.owner];
    const status = owner ? owner.name + ' · ' + (LANDMARKS[tile.landmark]?.name ?? buildingNames[tile.houses]) : '待售';
    const cost = owner ? (tile.mortgaged ? '已抵押 · 暂停收租' : '当前租金 ' + amountText(rent(tile)))
      : '购买价 ' + amountText(game.propertyCost('buy', tile, game.players[0]));
    details.textContent = [game.regions.get(tile.district).name, status, cost].join(' · ');
  } else {
    details.textContent = tile.type === 'tax' ? '停在这里缴纳 ' + amountText(tile.amount) : describeSpecial(tile);
  }
  const choices = byId('inspector-strategy');
  const canDevelop = tile.type === 'property' && game.active === 0 && tile.owner === 0 && game.phase === 'ready'
    && !tile.mortgaged && (tile.houses === MAX_HOUSES || game.regionMultiplier(tile) > 1);
  choices.innerHTML = canDevelop ? specialtyMarkup(game, inspectedTile) : '';
  choices.hidden = !canDevelop;
  const extra = byId('inspector-extra');
  const propertyNotes = tile.type === 'property' ? [
    describeRent(tile),
    LANDMARKS[tile.landmark]?.hint,
    SPECIALTIES[tile.specialty] ? Object.entries(SPECIALTIES[tile.specialty].factors).map(([key, factor]) => SEASONS[key].short + " ×" + factor).join(" · ") : "",
    tile.owner === null && game.market.buy ? `${game.market.short}购地 ×${game.market.buy} · 起拍 ×${game.market.auction}` : '',
    tile.owner !== null && !tile.landmark && !tile.mortgaged && game.market.build ? `${game.market.short}建造 ×${game.market.build}` : '',
    tile.boost ? `旺铺剩 ${tile.boost} 个地主回合` : '',
  ] : [];
  extra.textContent = [...propertyNotes, spirit ? spirit.name + '。' + spirit.hint : '', road ? CARDS[road.type].name : ''].filter(Boolean).join(' · ');
  extra.hidden = !extra.textContent;
}

function renderPlayers() {
  const ranking = game.standings();
  const markup = ranking.map(({ player, total }, index) => {
    const current = player.id === game.active && !player.bankrupt && game.phase !== 'over';
    const status = game.winner === player ? '获胜' : player.bankrupt ? '已破产' : player.id === 0 ? '你' : 'AI';
    const spirit = SPIRITS[player.spirit?.id];
    const possession = spirit ? `${spirit.name}附身，剩 ${player.spirit.turns} 回合` : '';
    const badge = spirit ? `<span class="spirit-avatar" data-luck="${spirit.luck}" title="${possession}" aria-label="${possession}">${spirit.icon}${player.spirit.turns}</span>` : '';
    return `<li class="player${current ? ' active' : ''}${player.bankrupt ? ' bankrupt' : ''}" data-player="${player.id}" style="--player:${player.character.color}"${current ? ' aria-current="true"' : ''}>
      <span class="rank">${player.bankrupt ? '—' : index + 1}</span><span class="avatar portrait" data-character="${player.characterId}">${characterArt[player.characterId] ? '' : player.character.initial}${badge}</span>
      <span class="player-name"><span class="player-label">${player.name}</span> <small class="participant-points">${player.points} 券</small><small class="player-info"><span class="talent-tag">${player.character.talent}</span><span class="player-summary"> · ${status} · ${game.ownedBy(player.id).length} 块地</span></small></span>
      <span class="money" title="净资产 ${amountText(total)} · 现金 ${amountText(player.cash)}">${amountText(total)}<small>现金 ${amountText(player.cash)}</small></span></li>`;
  }).join('');
  byId('players').innerHTML = markup;
  const playersInDialog = byId('modal-players');
  if (playersInDialog && modal.open) playersInDialog.innerHTML = markup;
}

function renderLogs() {
  if (lastLog === game.logs[0]) return;
  lastLog = game.logs[0];
  const list = byId('log');
  const entries = game.logs.map((entry) => `<li><time aria-label="第 ${entry.round} 轮">R${entry.round}</time><span>${escapeText(entry.text)}</span></li>`).join('');
  list.innerHTML = entries;
  list.scrollTop = 0;
  const history = byId('modal-log');
  if (history && modal.open) {
    const offset = history.scrollTop;
    const height = history.scrollHeight;
    history.innerHTML = entries;
    if (offset) history.scrollTop = offset + history.scrollHeight - height;
  }
}

function renderBill() {
  const element = byId('event-bill');
  const debt = game.debt;
  const entry = game.bill;
  element.hidden = !debt && !entry;
  if (element.hidden) return;
  if (debt) {
    const payee = game.players[debt.creditor]?.name;
    element.dataset.kind = 'due';
    byId('bill-label').textContent = payee ? `待付 · 向${payee}支付租金` : `待付 · ${debt.reason}`;
    byId('bill-reason').textContent = `${debt.reason} · 还差 ${amountText(debt.amount - game.current.cash)}`;
    byId('bill-amount').textContent = amountText(debt.amount);
  } else {
    element.dataset.kind = entry.amount < 0 ? 'loss' : 'gain';
    byId('bill-label').textContent = (entry.playerId === 0 ? '' : game.players[entry.playerId].name + ' · ') + entry.label;
    byId('bill-reason').textContent = entry.reason;
    byId('bill-amount').textContent = signedAmount(entry.amount);
  }
}

function renderActions() {
  const { active, current, phase, offer } = game;
  renderSeason();
  const human = active === 0 && !current.bankrupt;
  const spectating = game.players[0].bankrupt;
  byId('round').textContent = awaitingLaunch ? '待开局' : `第 ${game.round} 轮`;
  byId('match-info').textContent = `${game.map.name} · ${game.players.length - 1} 名 AI`;
  renderBill();
  byId('turn-heading').textContent = phase === 'over' ? '对局结束' : `${current.name} · ${current.bankrupt ? '破产出局' : human ? '你的回合' : 'AI 回合'}`;
  byId('phase-label').textContent = phaseNames[phase];
  byId('turn-message').textContent = game.message;
  const spirit = SPIRITS[current.spirit?.id];
  if (spirit) byId('turn-message').textContent += ` ${spirit.name}剩 ${current.spirit.turns} 回合。`;
  if (current.bombSteps > 0) byId('turn-message').textContent += ` 炸弹剩 ${current.bombSteps} 步。`;
  if (current.reverse) byId('turn-message').textContent += phase === 'moving' ? ' 逆行中。' : ' 已标记逆行 · 下次走步逆时针。';
  byId('point-wallet').textContent = `${game.players[0].points} 点券`;
  byId('turn-heading').style.setProperty('--active-player', (game.winner ?? current).character.color);
  byId('assets-button').hidden = spectating || phase === 'over';
  const strategy = byId('strategy-actions');
  strategy.hidden = spectating || phase === 'over';
  const controls = strategyControls(game);
  if (strategy.dataset.controls !== controls) { strategy.innerHTML = controls; strategy.dataset.controls = controls; }
  strategy.querySelector('[data-strategy="forecast"]')?.setAttribute('aria-pressed', forecastPinned);
  mainAction.disabled = false;
  secondaryAction.hidden = true;
  if (phase === 'over') mainAction.textContent = '查看终局';
  else if (phase === 'deal') mainAction.textContent = '处理交易提案';
  else if (phase === 'decision') {
    mainAction.textContent = human ? (game.decision.kind === 'chance' ? '签保底方案' : '选择休整') : 'AI 正在选择…';
    mainAction.disabled = !human;
  }
  else if (spectating && !(phase === 'auction' && game.auction.turnId === 0)) mainAction.textContent = fastSpectating ? '恢复动画观战' : '加速观战';
  else if (phase === 'wheel') {
    mainAction.textContent = game.wheel.spinning ? '揭晓奖项…' : human ? '转动幸运盘' : '等待转盘…';
    mainAction.disabled = !human || game.wheel.spinning;
  }
  else if (phase === 'auction') {
    const bidding = game.auction.turnId === 0;
    const min = game.minAuctionBid();
    mainAction.textContent = bidding ? `出价 ${amountText(min)}` : '等待叫价…';
    mainAction.disabled = !bidding || !game.canBid(0, min);
    secondaryAction.textContent = '放弃竞拍';
    secondaryAction.hidden = !bidding;
  }
  else if (phase === 'bonus') {
    mainAction.textContent = '即将连掷…';
    mainAction.disabled = true;
  }
  else if (!human || phase === 'moving') {
    mainAction.textContent = human ? '移动中…' : '等待 AI…';
    mainAction.disabled = true;
  } else if (phase === 'ready') mainAction.textContent = current.remoteRoll === null ? '掷骰子' : `走 ${current.remoteRoll} 格`;
  else if (phase === 'transport') mainAction.textContent = '选择路线';
  else if (phase === 'shop') mainAction.textContent = '逛道具屋';
  else if (phase === 'end') {
    mainAction.textContent = autoEnd.checked ? '自动换人…' : '结束回合';
    mainAction.disabled = autoEnd.checked;
  }
  else if (phase === 'debt') {
    mainAction.textContent = '选择筹款方式';
  } else if (phase === 'offer') {
    mainAction.textContent = `${{ buy: '购买', build: '建房', landmark: '建造地标' }[offer.kind]} ${amountText(offer.cost)}`;
    mainAction.disabled = current.cash < offer.cost;
    if (mainAction.disabled) byId('turn-message').textContent += ' 现金不足，可抵押或出售其他地产。';
    secondaryAction.textContent = offer.kind === 'buy' ? '放弃购买 · 转快拍' : '放弃';
    secondaryAction.hidden = false;
  }
}

function render() {
  renderBoard();
  renderActions();
  renderPlayers();
  renderLogs();
  renderTileInspector();
  renderPositions();
  renderStageOffer();
  refreshForecast();
  showStageEvents();
  showCashEvents();
  showSpiritNotices();
  showRoleSpeech();
  playCues();
  showBankruptcy();
  if (!handShelf.hidden) renderHand();
  if (modal.open && modalView.kind === 'assets') renderAssets(true);
}

function updateAndContinue() {
  saveMatch();
  showDice(game.dice);
  render();
  scheduleTurn();
  if (game.phase === 'over' && finaleQueued !== game) {
    const match = game;
    finaleQueued = match;
    const delay = match.finishReason === 'last' && effectsEnabled() ? (turboActive() ? 160 : 560) : 0;
    if (delay) setTimeout(() => { if (match === game) showFinale(true); }, delay);
    else showFinale(true);
  }
}

async function animateRoll(match) {
  if (match !== game || !['ready', 'bonus'].includes(match.phase)) return;
  inspectedTile = null;
  if (!match.beginRoll()) { updateAndContinue(); return; }
  saveMatch();
  render();
  if (effectsEnabled()) {
    const duration = match.dice.length === 1 ? Math.min(240, tempo().roll) : tempo().roll;
    rollDiceVisual(match.dice, duration);
    await waitForDice(duration);
    if (match !== game) return;
  }
  showDice(match.dice);
  if (effectsEnabled()) {
    await wait(tempo().impact);
    if (match !== game) return;
  }
  await continueMovement(match);
}

async function continueMovement(match) {
  let stepNumber = 0;
  while (match.phase === 'moving') {
    const steps = Math.max(1, match.remaining);
    while (match.phase === 'moving' && match.remaining) {
      const hop = Math.round(tempo().walk / steps);
      const passesStart = match.walkIndex(match.current.position, 1) === match.startIndex;
      const effect = match.step();
      saveMatch();
      if (effect) {
        renderPositions();
        const flash = addEffect('blast-flash', '✷');
        if (flash) {
          const ring = addEffect('blast-ring', '');
          placeEffect(ring, ...tileCenter(effect.blast));
          stageBurst('blast');
          const [x, y] = tileCenter(effect.blast);
          flash.style.left = `${x}px`;
          flash.style.top = `${y}px`;
        }
      } else {
        renderPositions(match.active, hop);
        if (!turboActive() && !game.players[0].bankrupt) {
          const puff = addEffect('step-puff', '');
          if (puff) placeEffect(puff, ...piecePoint(match.current));
        }
      }
      if (!fastSpectating) arcade.play('step', turboActive(), stepNumber);
      stepNumber += 1;
      playCues();
      if (passesStart || match.spiritNotices.length || match.cashEvents.length) render();
      if (effectsEnabled()) {
        await wait(hop);
        if (match !== game) return;
      }
    }
    if (match.phase !== 'moving') break;
    match.land();
    if (match.phase === 'moving') {
      saveMatch();
      render();
      if (effectsEnabled()) {
        await wait(tempo().event);
        if (match !== game) return;
      }
    }
  }
  updateAndContinue();
  if (match.active === 0 && !modal.open && ['transport', 'shop'].includes(match.phase)) showModal(match.phase);
}

function tileCenter(index) {
  const tile = tiles[index];
  return [tile.offsetLeft + tile.offsetWidth / 2, tile.offsetTop + tile.offsetHeight / 2];
}

async function travelEffect(match, { from, to, icon }) {
  if (!effectsEnabled()) return;
  const [x1, y1] = tileCenter(from);
  const [x2, y2] = tileCenter(to);
  const curve = [Math.round((x1 + x2) / 2 + (y2 - y1) * .23), Math.round((y1 + y2) / 2 - (x2 - x1) * .23)];
  const trail = document.createElement('canvas');
  trail.className = 'route-trail';
  trail.width = board.clientWidth;
  trail.height = board.clientHeight;
  const ink = trail.getContext('2d');
  ink.beginPath();
  ink.moveTo(x1, y1);
  ink.quadraticCurveTo(...curve, x2, y2);
  ink.lineWidth = Math.max(3, board.clientWidth / 160);
  ink.strokeStyle = '#fff6d9';
  ink.stroke();
  ink.strokeStyle = '#a64e39';
  ink.setLineDash([5, 5]);
  ink.stroke();
  const vehicle = document.createElement('span');
  vehicle.className = 'route-vehicle';
  vehicle.textContent = icon;
  vehicle.style.offsetPath = `path('M ${x1} ${y1} Q ${curve.join(' ')} ${x2} ${y2}')`;
  feedback.append(trail, vehicle);
  const flight = vehicle.animate([{ offsetDistance: '0%', opacity: 1 }, { offsetDistance: '100%', opacity: 1 }], { duration: tempo().flight, easing: 'ease-in-out' });
  await flight.finished.catch(() => {});
  trail.remove();
  vehicle.remove();
  if (match === game) renderPositions();
}

async function resolveTransport(match, destination) {
  if (match !== game || match.phase !== 'transport') return;
  if (destination === null) {
    match.skipTransport();
    saveMatch();
    if (modal.open && modalView.kind === 'transport') modal.close();
    await continueMovement(match);
    return;
  }
  const trip = match.buyTicket(destination);
  if (!trip) return;
  saveMatch();
  if (modal.open && modalView.kind === 'transport') modal.close();
  renderActions();
  renderPlayers();
  renderLogs();
  showCashEvents();
  await travelEffect(match, trip);
  if (match === game) await continueMovement(match);
}

function finishInvestment(accept) {
  if (game.phase !== 'offer') return;
  const { cost } = game.offer;
  if (accept && game.current.cash < cost) return;
  game.decide(accept);
  updateAndContinue();
}

function actAuction(action) {
  if (game.phase !== 'auction' || game.auction.turnId !== 0 || modal.open || finale.open) return;
  const min = game.minAuctionBid();
  const changed = action === 'pass' ? game.passBid(0)
    : game.placeBid(0, min + (action === 'raise' ? game.auction.step : 0));
  if (changed) updateAndContinue();
}

function manageProperty(index, operation) {
  if (operation === 'distress') {
    if (game.startDistress(index) && game.phase === 'auction' && modal.open) modal.close();
  } else if (operation === 'sell') game.sell(index);
  else if (operation === 'redeem') game.redeem(index);
  else if (operation === 'mortgage') game.mortgage(index);
  updateAndContinue();
}

function scheduleTurn() {
  clearTimeout(aiTimer);
  if (awaitingLaunch) return;
  const match = game;
  if (['over', 'moving', 'deal'].includes(match.phase)) return;
  if (match.phase === 'wheel') {
    if (match.wheel.spinning) {
      const animate = effectsEnabled() && !turboActive() && !document.hidden && wheelAnimation?.match === match;
      const waitForReveal = animate ? Math.max(0, wheelAnimation.until - performance.now()) : 0;
      aiTimer = setTimeout(() => {
        if (match !== game || !match.resolveWheel()) return;
        wheelAnimation = null;
        updateAndContinue();
      }, waitForReveal);
    } else if (match.active !== 0) aiTimer = setTimeout(() => spinWheel(match), turnDelay(270));
    return;
  }
  if (match.phase === 'auction') {
    if (match.auction.turnId === 0 || modal.open) return;
    const turn = match.auction.turnId;
    aiTimer = setTimeout(() => {
      if (match === game && match.aiAuctionBid(turn)) updateAndContinue();
    }, turnDelay(595));
    return;
  }
  const human = match.active === 0 && !match.current.bankrupt;
  if (match.phase === 'bonus') {
    if (!modal.open || !human) aiTimer = setTimeout(() => { void animateRoll(match); }, turnDelay(515));
    return;
  }
  if (human && (match.phase !== 'end' || !autoEnd.checked || modal.open)) return;
  aiTimer = setTimeout(() => {
    if (match !== game) return;
    switch (match.phase) {
      case 'ready':
        if (match.aiNegotiate()) { updateAndContinue(); return; }
        match.aiRedeem(); match.aiSpecialize(); match.aiUseSkill(); match.aiPrepareCards();
        void animateRoll(match); return;
      case 'decision': match.aiChooseDecision(); break;
      case 'transport': void resolveTransport(match, match.aiRoute()); return;
      case 'shop': match.aiShop(); break;
      case 'offer':
        if (match.offer.kind === 'landmark') match.chooseLandmark(match.aiChooseLandmark());
        finishInvestment(match.aiInvest());
        return;
      case 'debt': match.aiRaiseCash(); break;
      case 'end': match.advance(); break;
    }
    updateAndContinue();
  }, turnDelay(human ? 735 : match.phase === 'end' ? 480 : 400));
}

function positionHand() {
  if (handShelf.hidden) return;
  const anchor = handButton.getBoundingClientRect();
  const shelf = handShelf.getBoundingClientRect();
  const left = Math.min(Math.max(8, anchor.left), innerWidth - shelf.width - 8);
  const top = anchor.bottom + shelf.height + 14 <= innerHeight ? anchor.bottom + 7 : Math.max(7, anchor.top - shelf.height - 7);
  handShelf.style.left = `${left}px`;
  handShelf.style.top = `${top}px`;
}

function closeHand(returnFocus = false) {
  if (handShelf.hidden) return;
  handShelf.hidden = true;
  handButton.setAttribute('aria-expanded', 'false');
  if (returnFocus) handButton.focus();
}

function cardHint(id) {
  return id === 'guard' ? `被动牌。对手地产租金达到 ${amountText(game.map.protectionRent)} 时自动免租 1 次。` : CARDS[id].hint;
}

function renderHand() {
  const player = game.players[0];
  let shortcut = 0;
  const choices = Object.entries(CARDS).flatMap(([id, card]) => {
    const count = player.hand.filter((owned) => owned === id).length;
    if (!count) return [];
    const usable = game.active === 0 && game.cardTargets(id).length > 0;
    shortcut += 1;
    return `<button class="button hand-card" type="button" data-hand-card="${id}" data-shortcut="${shortcut}" aria-keyshortcuts="${shortcut}"${usable ? '' : ' disabled'}>
      <span class="card-glyph" aria-hidden="true">${card.icon}</span><span>${card.name}<span class="card-category">${card.category}</span><small>${cardHint(id)}</small></span><span class="card-shortcut"><kbd>${shortcut}</kbd><span>×${count}</span></span></button>`;
  }).join('');
  const state = player.spirit?.id === 'misfortune' ? ' · 衰神附身，仅可用驱神卡自救' : choices ? ' · 主动牌在掷骰前用' : ' · 踩到道具屋可买卡';
  handShelf.innerHTML = `<h2>我的手牌 ${player.hand.length}/${game.handLimit(player)}</h2><p>${player.points} 点券${state}</p>
    <div class="hand-list">${choices}</div>`;
  positionHand();
}

function renderShop() {
  const { current } = game;
  const products = Object.entries(CARDS).map(([id, card]) => `<button class="button card-product" type="button" data-buy-card="${id}"${game.canBuyCard(id) ? '' : ' disabled'}>
    <span class="card-glyph" aria-hidden="true">${card.icon}</span><span class="card-product-head">${card.name} <span class="point-pill cost">${game.cardCost(id)} 券</span></span><span class="card-category">${card.category}</span>
    <small>${cardHint(id)}</small></button>`).join('');
  byId('modal-title').textContent = game.tiles[current.position].name;
  modalBody.innerHTML = `<p class="shop-status" role="status">${current.points} 点券 · 手牌 ${current.hand.length}/${game.handLimit()}</p>
    <div class="card-shop" aria-label="卡牌货架">${products}</div>
    <button class="button primary" type="button" id="finish-shop">结束购物</button>`;
}

function cardTargetDetails(id, index) {
  const tile = game.tiles[index];
  if (id === 'remote') {
    const forecast = game.forecastWalk(index);
    return [`${index} 点`, `${game.tiles[forecast.index].name}${forecast.blast ? ' · 炸弹将爆炸' : ''}`];
  }
  if (id === 'demolish') return [tile.name, `${game.players[tile.owner].name}的地产 · ${tile.houses} 栋房`];
  if (id === 'upgrade') return [tile.name, `${buildingNames[tile.houses]} → ${buildingNames[tile.houses + 1]} · 免${amountText(game.propertyCost('build', tile))}`];
  if (id === 'seize') return [tile.name, `付${game.players[tile.owner].name} ${amountText(seizeCost(tile))}（110%）${game.regionMultiplier(tile, game.active) > 1 ? ' · 凑成连片' : ''}`];
  if (id === 'boost') return [tile.name, `挂牌${amountText(rent(tile))} → 约 ${amountText(rent(tile) * 2)} · 3 回合`];
  if (id === 'barrier' || id === 'bomb') return [tile.name, `当前方向前方 ${game.distanceAhead(game.current, index)} 格`];
  const seat = game.players[index];
  if (id === 'freeze') return [seat.name, `留在${game.tiles[seat.position].name} · 跳过下次掷骰`];
  if (id === 'exorcise') return [seat.name, `驱散${SPIRITS[seat.spirit.id].name} · 送回转世队列`];
  if (id === 'equalize') return [seat.name, `对手现金 ${amountText(seat.cash)} · 你净得 ${amountText(Math.ceil((seat.cash - game.current.cash) / 2))}`];
  const steps = seat.remoteRoll ?? 7;
  const destination = game.forecastWalk(steps, true, seat);
  return [seat.name, `逆行 ${steps} 格预览 · ${game.tiles[destination.index].name}${destination.blast ? ' · 炸弹将爆炸' : ''}`];
}

function renderCardTargets(id) {
  const choices = game.cardTargets(id).map((index) => {
    const [label, hint] = cardTargetDetails(id, index);
    return `<button class="button" type="button" data-card-target="${index}">${label}<small>${hint}</small></button>`;
  }).join('');
  byId('modal-title').textContent = CARDS[id].name;
  modalBody.innerHTML = `<p>${cardHint(id)}</p><p id="card-forecast" class="card-forecast" aria-live="polite"></p><div class="target-grid" aria-label="选择使用目标">${choices}</div>${tacticalCards.includes(id) ? '<button class="button primary confirm-tactic" type="button" id="confirm-tactic" disabled>确认用牌</button>' : ""}`;
}

function renderAssets(keepFocus = false) {
  const focused = keepFocus ? modalBody.querySelector('button:focus') : null;
  const player = game.players[0];
  const assets = game.ownedBy(0);
  const manage = game.canManage(0);
  const details = assets.map(({ tile, index }) => {
    const label = tile.mortgaged ? `赎回 ${amountText(game.redemptionQuote(tile))}` : `抵押 +${amountText(collateral(tile))}`;
    const operation = tile.mortgaged ? 'redeem' : 'mortgage';
    const allowed = tile.mortgaged
      ? manage && game.phase !== 'debt' && player.cash >= game.redemptionQuote(tile)
      : game.canMortgage(tile);
    const state = tile.mortgaged ? '已抵押 · 暂停收租' : `每次租金 ${amountText(rent(tile))}`;
    return `<li><span><strong>${tile.name}</strong><small>${LANDMARKS[tile.landmark]?.name ?? `${tile.houses} 栋房屋`} · ${state}${tile.boost ? ` · 旺铺余 ${tile.boost} 回合` : ''}</small></span>
      <div class="asset-options">
        <button class="button small" type="button" data-asset="${index}" data-asset-op="${operation}"${allowed ? '' : ' disabled'}>${label}</button>
        <button class="button small quiet" type="button" data-asset="${index}" data-asset-op="sell"${game.canSell(tile) ? '' : ' disabled'}>银行出售 +${amountText(saleProceeds(tile))}</button>
        ${game.phase === "debt" && game.canSell(tile) && !game.debt.listed.includes(index) ? `<button class="button small primary" type="button" data-asset="${index}" data-asset-op="distress">急售法拍 ${amountText(game.listingPrice(tile))} 起</button>` : ""}
      </div></li>`;
  }).join('');
  const hint = game.phase === 'debt' && game.active === 0
    ? `<p class="funding-needed">${escapeText(game.debt.reason)}待付 <strong>${amountText(game.debt.amount)}</strong>，还差 <strong>${amountText(game.debt.amount - player.cash)}</strong>。可抵押、挂牌急售或向银行出售，筹足后自动结算。</p>`
    : !manage && assets.length ? '<p>轮到你操作时可管理地产。</p>' : '';
  const commitments = game.passes.filter(pass => pass.holder === 0 || pass.owner === 0)
    .map(pass => pass.holder === 0 ? "可免付" + game.players[pass.owner].name + "租金 " + pass.uses + " 次" : "承诺免除" + game.players[pass.holder].name + "租金 " + pass.uses + " 次");
  const terms = commitments.length ? "<p>通行承诺 · " + commitments.join("；") + "。</p>" : "";
  const entry = game.bill;
  const receipt = entry?.playerId === 0
    ? `<p class="funding-receipt${entry.amount < 0 ? ' loss' : ''}">${signedAmount(entry.amount)} · ${escapeText(entry.reason)}</p>`
    : '';
  const saleHint = manage && assets.length ? '<p>出售后地块归还银行，房屋、地标和旺铺效果清空。地标按造价半价计入回收款，抵押地块扣除赎回款。</p>' : '';
  const content = `<p>可用现金 <strong>${amountText(player.cash)}</strong></p>${receipt}${hint}${terms}`
    + saleHint
    + (assets.length ? `<ul class="asset-list">${details}</ul>` : '<p>你还没有地产。踩上待售地块后可以买入。</p>');
  if (modalBody.innerHTML === content) return;
  modalBody.innerHTML = content;
  if (focused) {
    const button = modalBody.querySelector(`[data-asset="${focused.dataset.asset}"][data-asset-op="${focused.dataset.assetOp}"]:enabled`)
      ?? modalBody.querySelector('[data-asset]:enabled') ?? modal.querySelector('[type="submit"]');
    button.focus();
  }
}

function renderRoutes() {
  const { from, fare } = game.transport;
  const hub = game.tiles[from];
  const routes = [...game.regions].filter(([, region]) => region.entry >= 0).map(([id, region]) => {
    const tile = game.tiles[region.entry];
    const spirit = game.forecastArrival(region.entry);
    const rentDue = game.enemyRentAt(region.entry, spirit);
    let hint;
    if (tile.owner === null) hint = spirit === 'misfortune' ? '衰神阻止买地' : '可买地';
    else if (tile.owner === game.active) hint = '你的地产';
    else if (spirit === 'earth') hint = tile.houses > 0 ? '土地公降级接管' : '土地公免费接管空地';
    else hint = rentDue ? `落地租金 ${amountText(rentDue)}` : tile.mortgaged ? '已抵押 · 免租' : '财神免租';
    const encounter = SPIRITS[game.spirits.get(region.entry)];
    if (encounter) hint += ` · 遇${encounter.name}`;
    return `<button class="route-stop" type="button" data-region="${id}" style="--destination:${region.color};--route-area:${region.route}">
      <strong>${region.name}</strong><span>${tile.name}</span><small>${hint}</small>
    </button>`;
  }).join('');
  modalBody.innerHTML = `<p class="route-origin"><span aria-hidden="true">${hub.icon}</span> <strong>${hub.name}</strong><span class="route-fare">票价 ${amountText(fare)}</span></p>
    <div class="route-map" aria-label="可选城市圈">${routes}</div>
    <p class="route-note">选择城市圈即购票，并在入口地块结算。${game.remaining ? `也可按原路线再走 ${game.remaining} 格。` : '也可留在枢纽结束走步。'}</p>
    <button class="button" id="skip-route" type="button">${game.remaining ? '继续走步' : '留在枢纽'}</button>`;
}

function renderLaunchStage() {
  const maps = Object.entries(MAPS).map(([id, map]) => {
    const highlight = map.fare ? `高铁、机场 · 连片租金 ×${map.monopoly}` : `海港六区 · 连片租金 ×${map.monopoly}`;
    return `<button class="launch-map" data-map-choice="${id}" type="button" aria-pressed="false">
      <img alt=""><span><strong>${map.name}</strong><small>${map.tiles.length} 格 · ${Object.keys(map.districts).length} 个${map.fare ? '城市圈' : '街区'}</small>
      <small>${highlight}</small></span></button>`;
  }).join('');
  const roles = CHARACTER_IDS.map((id) => {
    const character = CHARACTERS[id];
    return `<button class="role-choice" type="button" data-role="${id}" aria-pressed="false" title="${character.talent}">
      <span aria-hidden="true" class="portrait" data-character="${id}"></span>${character.name}</button>`;
  }).join('');
  const replacing = !awaitingLaunch && game.phase !== 'over';
  modalBody.innerHTML = `<p class="launch-intro">${replacing ? '开始新对局后，当前进度将被替换。' : '挑一张地图，选一位角色，从起点出发。'}</p>
    <div class="launch-deck">
      <section aria-labelledby="launch-map-title">
        <h3 id="launch-map-title">去哪儿玩</h3>
        <div class="launch-maps" role="group" aria-label="地图">${maps}</div>
        <div class="launch-ai-row" role="group" aria-labelledby="launch-ai-title">
          <h3 id="launch-ai-title">电脑对手</h3>
          <button class="button launch-ai" type="button" data-ai="2" aria-pressed="false">2 名 AI</button>
          <button class="button launch-ai" type="button" data-ai="3" aria-pressed="false">3 名 AI</button>
        </div>
      </section>
      <section class="launch-role" aria-labelledby="choose-role-title">
        <h3 id="choose-role-title">选择你的角色</h3>
        <div class="role-profile" id="role-profile" aria-live="polite"></div>
        <div class="role-controls">
          <button class="button quiet" type="button" data-role-step="-1" aria-label="上一位角色">‹</button>
          <div class="role-list" role="group" aria-label="角色名单">${roles}</div>
          <button class="button quiet" type="button" data-role-step="1" aria-label="下一位角色">›</button>
        </div>
      </section>
    </div>
    <section class="launch-guide" aria-labelledby="launch-guide-title"><h3 id="launch-guide-title">30 秒看懂怎么玩</h3>
      <ol><li>掷骰走格，经过起点领钱。</li><li>买地建房，别人踩到就收租。</li><li>撑到最后，或在结算时净资产最高。</li></ol>
    </section>
    <p class="record-line launch-records">${describeRecords()}</p>
    <p id="import-save-note" class="card-forecast" role="status"></p>
    <div class="launch-footer"><button class="button quiet" type="button" id="import-save-button">导入存档</button><input type="file" id="import-save-file" accept=".json,application/json" hidden><button class="button primary" type="button" id="start-game">开始对局</button></div>`;
  for (const card of modalBody.querySelectorAll('[data-map-choice]')) {
    card.querySelector('img').src = mapArt[card.dataset.mapChoice] ?? harborSource;
  }
  chooseMap(game.mapId);
  chooseAI(game.players.length - 1);
  renderRoleSelection(game.players[0].characterId);
}

function chooseMap(id) {
  modalView.mapId = id;
  for (const card of modalBody.querySelectorAll('[data-map-choice]')) {
    card.setAttribute('aria-pressed', card.dataset.mapChoice === id);
  }
}

function chooseAI(count) {
  modalView.aiCount = count;
  for (const button of modalBody.querySelectorAll('[data-ai]')) {
    button.setAttribute('aria-pressed', Number(button.dataset.ai) === count);
  }
}

function launchSelected() {
  if (!modal.open || modalView.kind !== 'new') return;
  const { aiCount, mapId, characterId } = modalView;
  arcade.play('ui');
  newGame(aiCount, mapId, characterId);
  mainAction.focus({ preventScroll: true });
}

function renderRoleSelection(id) {
  modalView.characterId = id;
  const character = CHARACTERS[id];
  const profile = byId('role-profile');
  profile.style.setProperty('--role-color', character.color);
  profile.innerHTML = `<div class="role-portrait portrait" data-character="${id}" role="img" aria-label="${character.name}的立绘">${characterArt[id] ? '' : character.initial}</div>
    <div class="role-info"><strong>${character.name}</strong><small>${character.role} <span class="role-talent">${character.talent}</span></small><p>${character.description}</p><p class="role-motto">「${character.motto}」</p></div>`;
  modalBody.querySelectorAll('[data-role]').forEach((button) => button.setAttribute('aria-pressed', button.dataset.role === id));
}

function showModal(kind, index) {
  if (modal.open) return;
  if (['skill', 'deal'].includes(kind) && (game.active !== 0 || game.phase !== 'ready')) return;
  if (['transport', 'shop'].includes(kind) && (game.phase !== kind || game.active !== 0)) return;
  if (kind === 'card' && (game.active !== 0 || !game.cardTargets(index).length)) return;
  closeHand(kind === 'card');
  modalView = { kind, index };
  modal.dataset.view = kind;
  byId('modal-title').textContent = { assets: '我的资产', new: '潮湾地产 · 启航', rules: '玩法', ranking: '资产榜', history: '对局日志', transport: '选择换乘路线' }[kind] ?? '';
  if (kind === 'assets') renderAssets();
  if (kind === 'skill') { byId('modal-title').textContent = SKILLS[game.current.characterId].name; modalBody.innerHTML = skillMarkup(game); }
  if (kind === 'deal') { byId('modal-title').textContent = '资产协议'; modalBody.innerHTML = dealMarkup(game); }
  if (kind === 'transport') renderRoutes();
  if (kind === 'shop') renderShop();
  if (kind === 'card') { chosenTactic = null; renderCardTargets(index); }
  if (kind === 'ranking') modalBody.innerHTML = `<ol class="players" id="modal-players">${byId('players').innerHTML}</ol>`;
  if (kind === 'history') modalBody.innerHTML = `<ul class="log history-log" id="modal-log" tabindex="0" aria-label="对局日志">${byId('log').innerHTML}</ul>`;
  if (kind === 'new') {
    renderLaunchStage();
    if (preservedSave) {
      const warning = document.createElement('p');
      warning.className = 'save-warning';
      warning.textContent = '检测到无法恢复的存档。确认新局前，原始记录仍保留。';
      const exportSave = document.createElement('button');
      exportSave.type = 'button';
      exportSave.className = 'button small';
      exportSave.textContent = '下载原存档';
      exportSave.onclick = () => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([preservedSave], {type: 'application/json'}));
        link.download = 'tidebay-match.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      };
      warning.append(' ', exportSave);
      modalBody.prepend(warning);
    }
  }
  if (kind === 'rules') {
    modalBody.innerHTML = `<ul class="rules">
      <li>每人以 ${amountText(game.map.startingCash)} 开局。轮流掷两颗骰子，经过或到达起点领取基础工资 ${amountText(game.tiles[game.startIndex].amount)}，按当前市场调整。</li>
      <li>点击棋盘格可查看详情。踩到空地可以买地；再次踩到自己的地可加建一栋房屋，最多 ${MAX_HOUSES} 栋。踩到对手的地，自动向对手缴租。</li>
      ${game.map.monopoly ? `<li>独占城市圈内所有地产且全部未抵押时，该区租金 ×${game.map.monopoly}。</li>` : ''}
      ${game.map.fare ? `<li>经过或停在枢纽且有 ${amountText(game.hubFare())} 现金时，可以购票去任一城市圈入口。购票后立即结算落点，剩余步数作废，也不会发起点工资。放弃换乘则按原骰点走完。</li>` : ''}
      <li>前 ${SEASON_LENGTH} 轮为平稳开市，之后每 ${SEASON_LENGTH} 轮切换一次市场风潮。
        <ul>${SEASON_CYCLE.map((id) => `<li><strong>${SEASONS[id].name}</strong> ${SEASONS[id].hint}</li>`).join('')}</ul></li>
      <li>度假格可选休整充能、押注转盘或黑市补给。轮盘奖金、点券、补给、修缮、财路分红和清风空喜等概率；修缮优先加建名下等级最低的合资格地产，满手牌的补给折为点券。大奖勋章统计奖金暴击次数。</li>
      <li>满建地产与商业地标的成熟地段租金自 ${MATURE_RENT_TIERS.map(([round, factor]) => `第 ${round} 轮起 ×${factor}`).join('、')}，与市场和连片倍率叠加。</li>
      <li>放弃购买空地后进入快拍。原弃购者不能参与，其他合资格玩家轮流叫价或退出；弃完无人叫价则流拍。唯一领先者以最高叫价成交。竞拍不会改变原回合顺序。</li>
      <li>同一地块达到 ${MAX_HOUSES} 级后，地主再次踏上可建造地标。抵押时暂停收租、分红与加成。商业地标免受拆迁卡和炸弹破坏，土地公接管后按普通小木屋处理。</li>
      <li>商业地标图鉴<ul class="landmark-guide">${Object.values(LANDMARKS).map((site) => `<li><strong>${site.badge} · ${site.name}</strong> ${site.hint}</li>`).join('')}</ul></li>
      <li>道具屋售卖 12 张策略牌。旺铺、连片、地标和财神按各自倍率叠加；旺铺经过地主 3 次回合结束后解除。转向只改变下一段走步，冰冻与拘留分别结算。</li>
      <li>开启「自动结束回合」时，投资或结算完毕后自动换人。关闭后可手动点击「结束回合」。</li>
      <li>每人初始有 ${START_POINTS} 点券。每次经过或到达起点再得 ${PASS_POINTS} 点券，机会也可能发点券。踩到道具屋可买卡，默认最多持有 ${HAND_LIMIT} 张，唐小栗可持有 6 张。</li>
      <li>在掷骰前打开「我的手牌」使用主动牌。路障触发后移除；落地拾到炸弹后，再走 ${BOMB_STEPS} 格会爆炸，换乘不计步。免罪金牌在对手租金达到 ${amountText(game.map.protectionRent)} 时自动消耗。</li>
      <li>经过神仙所在格或传送到该格会立刻附体，默认持续 ${SPIRIT_TURNS} 个自己的回合，包含获得当回合。禾叔遇土地公持续 8 回合。吉凶相遇会抵消，同属性由新神接替。期满后神仙会转世到别处。</li>
      <li>陆鸣在正常掷骰出双数时，完成落点结算后会自动连掷，每回合最多连掷 ${MAX_CONSECUTIVE_ROLLS} 次。被送去拘留所或破产会取消连掷。</li>
      <li>${Object.values(SPIRITS).map((spirit) => `<strong>${spirit.name}</strong> ${spirit.hint}`).join(' ')}</li>
      <li>机会格可选保底或投入显示的本金押注。准备掷骰时可谈资产协议、使用招牌技、查看落点概率。</li>
      <li>${MAP_STRATEGY[game.mapId].focus} 领跑者至少垄断两区并持有三座满建物业时，过站收取最高 180 的阶梯物业税，银根收紧时税率加成 50%。</li>
      <li>满建或已垄断的地产可在地块详情改营行业。欠款可挂牌急售，买家承接房屋及地标，流拍后可银行清算。</li>
      <li>可在自己的回合打开「我的资产」抵押或赎回。抵押得到地价的一半，房屋保留，暂停收租。赎回基础价为抵押款的 110%。银根收紧时，名下有三处及以上抵押地产的席位，赎回价再 ×1.15。</li>
      <li>缴费或付租时现金不足，可逐块抵押或出售地产。银行回收价为地价的 70% 加房屋及地标造价的一半，已抵押地块扣除赎回款。用尽可筹款的地产后仍欠费才破产。</li>
      <li>最后一位未破产者获胜。净资产按现金、地价、房屋及地标造价之和计算，已抵押地产扣除赎回金额。</li>
      <li>第 ${MAX_ROUNDS} 轮结束后，仍在场者按净资产排名；同分先比现金，再比地皮数，完全相同按座次。</li>
      <li>空格键可掷骰、出价或确认，长按临时进入极速。Esc 关闭弹窗；轮到你叫价且无弹窗时可按 Esc 弃拍。手牌展开时可按卡牌标出的数字键。</li>
    </ul>`;
  }
  const close = modal.querySelector('.dialog-head button');
  close.hidden = kind === 'new' && awaitingLaunch;
  modal.showModal();
  if (kind === 'new') byId('start-game').focus({ preventScroll: true });
  scheduleTurn();
}

function newGame(aiCount, mapId = game?.mapId ?? 'tidebay', characterId = game?.players[0].characterId ?? CHARACTER_IDS[0]) {
  finishPendingDice?.();
  clearTimeout(aiTimer);
  clearTimeout(stampTimer);
  byId('bankrupt-stamp').hidden = true;
  document.body.classList.remove('screen-shake');
  announcedOut = 0;
  wheelAnimation = null;
  toggleSeasonNote(false);
  finaleQueued = null;
  hideFinale();
  fastSpectating = false;
  inspectedTile = null;
  closeHand();
  for (const token of tokens) token.getAnimations().find((animation) => animation.id === 'piece-hop')?.cancel();
  feedback.replaceChildren();
  stageScene.replaceChildren();
  tableFx.replaceChildren();
  stageOffer.replaceChildren();
  cancelAnimationFrame(dialogueFrame);
  dialogue.replaceChildren();
  ledgerFx.replaceChildren();
  game = new TidebayGame(aiCount, Math.random, mapId, Math.random, characterId);
  awaitingLaunch = false;
  preservedSave = null;
  clearMatchSave();
  loadBoard();
  if (modal.open) modal.close();
  updateAndContinue();
}

mainAction.addEventListener('click', () => {
  if (game.phase === 'over') showFinale(false);
  else if (game.phase === 'auction' && game.auction.turnId === 0) actAuction('bid');
  else if (game.phase === 'wheel' && game.active === 0) spinWheel();
  else if (game.phase === 'deal') {
    stageOffer.querySelector('[data-reply-deal="accept"]')?.focus({ preventScroll: true });
  } else if (game.phase === 'decision' && game.active === 0) {
    if (game.chooseDecision(game.decision.kind === 'chance' ? 'safe' : 'rest')) updateAndContinue();
  } else if (game.players[0].bankrupt) {
    fastSpectating = !fastSpectating;
    renderActions();
    scheduleTurn();
  } else if (game.active === 0) {
    if (game.phase === 'ready') void animateRoll(game);
    else if (game.phase === 'transport') showModal('transport');
    else if (game.phase === 'shop') showModal('shop');
    else if (game.phase === 'offer') finishInvestment(true);
    else if (game.phase === 'debt') showModal('assets');
    else if (game.phase === 'end' && !autoEnd.checked) { game.advance(); updateAndContinue(); }
  }
});
function passOffer() {
  if (game.active !== 0 || game.phase !== 'offer') return;
  finishInvestment(false);
  if (!mainAction.disabled) mainAction.focus();
}
secondaryAction.addEventListener('click', () => {
  if (game.phase === 'auction') actAuction('pass');
  else passOffer();
});
stageOffer.addEventListener('click', (event) => {
  const option = event.target.closest('[data-decision]:enabled');
  if (option && game.active === 0 && game.chooseDecision(option.dataset.decision)) { updateAndContinue(); return; }
  const reply = event.target.closest('[data-reply-deal]:enabled');
  if (reply) {
    if (game.replyDeal(reply.dataset.replyDeal, Number(byId('deal-counter')?.value))) updateAndContinue();
    else stageOffer.querySelector('.deal-error').textContent = '请检查还价金额和可用现金。';
    return;
  }
  if (event.target.closest('[data-spin-wheel]:enabled') && game.active === 0) { spinWheel(); return; }
  const bid = event.target.closest('[data-auction-action]:enabled');
  if (bid) { actAuction(bid.dataset.auctionAction); return; }
  const choice = event.target.closest('[data-landmark-choice]');
  if (choice && game.active === 0 && game.chooseLandmark(choice.dataset.landmarkChoice)) {
    saveMatch();
    renderStageOffer();
    return;
  }
  const button = event.target.closest('[data-invest]:enabled');
  if (!button || game.active !== 0 || game.phase !== 'offer') return;
  finishInvestment(button.dataset.invest === 'yes');
  if (!mainAction.disabled) mainAction.focus({ preventScroll: true });
});
function closeInspector() {
  const previous = inspectedTile;
  inspectedTile = null;
  renderTileInspector();
  if (previous !== null) tiles[previous].focus();
}
byId('inspector-close').addEventListener('click', closeInspector);
autoEnd.addEventListener('change', () => { saveMatch(); renderActions(); scheduleTurn(); });
function dismissModal(event) {
  event.preventDefault();
  if (awaitingLaunch && modalView?.kind === 'new') { launchSelected(); return; }
  modal.close();
  scheduleTurn();
}
modal.querySelector('form').addEventListener('submit', dismissModal);
modal.addEventListener('cancel', dismissModal);
const returnToBoard = () => { hideFinale(); mainAction.focus(); };
finale.addEventListener('cancel', (event) => { event.preventDefault(); returnToBoard(); });
byId('return-board').addEventListener('click', returnToBoard);
byId('play-again').addEventListener('click', () => { hideFinale(); showModal('new'); });

function releaseSpace() {
  clearTimeout(holdTimer);
  spaceHeld = false;
  if (turboHeld) { turboHeld = false; updateTempo(); }
}

function confirmSpace(event) {
  const focused = event.target.closest?.('button:enabled');
  if (finale.open) return focused && finale.contains(focused) ? focused : byId('return-board');
  if (modal.open) {
    if (focused && modalBody.contains(focused)) return focused;
    const defaults = { new: 'start-game', shop: 'finish-shop', transport: 'skip-route' };
    return byId(defaults[modalView.kind]) ?? modal.querySelector('button:enabled');
  }
  if (!handShelf.hidden) return focused && handShelf.contains(focused) ? focused : handShelf.querySelector('button:enabled');
  if (focused && !focused.classList.contains('tile')) return focused;
  return mainAction.disabled ? null : mainAction;
}

document.addEventListener('pointerdown', () => arcade.unlock(), { capture: true, passive: true });
document.addEventListener('keydown', (event) => {
  arcade.unlock();
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (modal.open && modalView.kind === 'new') {
    const startKey = event.code === 'Space' || event.key === 'Enter';
    if (startKey) {
      const control = event.target.closest?.('button, a[href], input, select, textarea, [contenteditable]');
      if (control && control.id !== 'start-game') return;
    }
    if (startKey || (event.key === 'Escape' && awaitingLaunch)) {
      event.preventDefault();
      if (!event.repeat) launchSelected();
      return;
    }
    const focused = event.target.closest?.('[data-map-choice],[data-role],[data-ai]');
    if (focused && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      const choices = [...focused.parentElement.querySelectorAll('button')];
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const next = choices[(choices.indexOf(focused) + offset + choices.length) % choices.length];
      next.focus();
      next.click();
      return;
    }
  }
  if (event.key === 'Escape' && !handShelf.hidden) {
    event.preventDefault();
    closeHand(true);
    return;
  }
  if (event.key === 'Escape' && game.phase === 'auction' && game.auction.turnId === 0 && !modal.open && !finale.open) {
    event.preventDefault();
    if (!event.repeat) actAuction('pass');
    return;
  }
  if (event.key === 'Escape' && inspectedTile !== null && !modal.open && !finale.open) {
    event.preventDefault();
    closeInspector();
    return;
  }
  if (event.code === 'Space' && spaceHeld) { event.preventDefault(); return; }
  if (event.target.closest?.('input, select, textarea, [contenteditable]')) return;
  if (!handShelf.hidden && !modal.open && /^[1-9]$/.test(event.key)) {
    event.preventDefault();
    if (!event.repeat) handShelf.querySelector(`[data-shortcut="${event.key}"]:enabled`)?.click();
    return;
  }
  if (event.code !== 'Space' || event.repeat) return;
  event.preventDefault();
  spaceHeld = true;
  holdTimer = setTimeout(() => { turboHeld = true; updateTempo(); }, 215);
  confirmSpace(event)?.click();
});
window.addEventListener('keyup', (event) => { if (event.code === 'Space') releaseSpace(); });
window.addEventListener('blur', releaseSpace);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseSpace();
  syncScenery();
  if (game?.phase === 'wheel' && game.wheel.spinning) scheduleTurn();
});
turboButton.addEventListener('click', (event) => {
  turboLocked = !turboLocked;
  updateTempo();
  if (event.detail && !mainAction.disabled) mainAction.focus();
});
soundButton.addEventListener('click', (event) => {
  arcade.setMuted(!arcade.muted);
  try { localStorage.setItem(SOUND_PREF, arcade.muted ? '1' : '0'); } catch { /* File storage can be disabled. */ }
  updateSoundButton();
  if (event.detail && !mainAction.disabled) mainAction.focus();
});
byId('assets-button').addEventListener('click', () => showModal('assets'));
handButton.addEventListener('click', () => {
  if (!handShelf.hidden) { closeHand(true); return; }
  renderHand();
  handShelf.hidden = false;
  handButton.setAttribute('aria-expanded', 'true');
  positionHand();
  (handShelf.querySelector('button:enabled') ?? handShelf).focus();
});
handShelf.addEventListener('click', (event) => {
  const id = event.target.closest('[data-hand-card]')?.dataset.handCard;
  if (id) showModal('card', id);
});
document.addEventListener('pointerdown', (event) => {
  if (!handShelf.contains(event.target) && !handButton.contains(event.target)) closeHand();
});
window.addEventListener('resize', () => { positionHand(); positionDialogue(); });
byId('season-badge').addEventListener('click', () => toggleSeasonNote(byId('season-note').hidden));
byId('season-badge').addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !byId('season-note').hidden) {
    event.preventDefault();
    toggleSeasonNote(false);
  }
});
document.addEventListener('pointerdown', (event) => {
  if (!event.target.closest('.season-readout')) toggleSeasonNote(false);
});
motion.addEventListener('change', () => {
  if (motion.matches) finishPendingDice?.();
  syncScenery();
  scheduleTurn();
});
byId('rules-button').addEventListener('click', () => showModal('rules'));
byId('new-button').addEventListener('click', () => showModal('new'));
for (const button of document.querySelectorAll('[data-panel]')) {
  button.addEventListener('click', () => showModal(button.dataset.panel));
}
modalBody.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-deal-submit')) {
    const result = game.proposeDeal(readDeal(modalBody));
    if (result.kind === 'rejected') byId('deal-response').textContent = result.reason;
    else { modal.close(); updateAndContinue(); }
    return;
  }
  if (button.dataset.skillTarget !== undefined && modalView.kind === 'skill') {
    const value = game.current.characterId === 'tinker' ? button.dataset.skillTarget : Number(button.dataset.skillTarget);
    const discard = modalBody.querySelector('[name="skill-discard"]');
    if (game.useSkill(value, discard ? Number(discard.value) : null)) { modal.close(); updateAndContinue(); }
    return;
  }
  if (button.id === 'import-save-button' && modalView.kind === 'new') {
    byId('import-save-file').click();
  } else if (button.id === 'start-game') {
    launchSelected();
  } else if (modalView.kind === 'new' && button.dataset.mapChoice) {
    arcade.play('ui');
    chooseMap(button.dataset.mapChoice);
  } else if (modalView.kind === 'new' && button.dataset.ai) {
    arcade.play('ui');
    chooseAI(Number(button.dataset.ai));
  } else if (button.dataset.role !== undefined && modalView.kind === 'new') {
    arcade.play('ui');
    renderRoleSelection(button.dataset.role);
  } else if (button.dataset.roleStep !== undefined && modalView.kind === 'new') {
    arcade.play('ui');
    const index = CHARACTER_IDS.indexOf(modalView.characterId) + Number(button.dataset.roleStep);
    renderRoleSelection(CHARACTER_IDS[(index + CHARACTER_IDS.length) % CHARACTER_IDS.length]);
  } else if (button.id === 'skip-route') {
    void resolveTransport(game, null);
  } else if (button.dataset.region !== undefined) {
    void resolveTransport(game, button.dataset.region);
  } else if (button.dataset.buyCard !== undefined && modalView.kind === 'shop' && game.active === 0) {
    const id = button.dataset.buyCard;
    if (game.buyCard(id)) {
      saveMatch();
      render();
      renderShop();
      (modalBody.querySelector(`[data-buy-card="${id}"]:enabled`) ?? byId('finish-shop')).focus();
    }
  } else if (button.id === 'finish-shop' && game.active === 0 && game.phase === 'shop') {
    game.finishShop();
    modal.close();
    updateAndContinue();
  } else if (modalView.kind === 'card' && game.active === 0 && (button.dataset.cardTarget !== undefined || button.id === 'confirm-tactic')) {
    const id = modalView.index;
    if (button.dataset.cardTarget !== undefined && tacticalCards.includes(id)) {
      chosenTactic = Number(button.dataset.cardTarget);
      modalBody.querySelectorAll('[data-card-target]').forEach(option => option.setAttribute('aria-pressed', option === button));
      byId('confirm-tactic').disabled = false;
      showTactic(id, chosenTactic);
      return;
    }
    const target = button.id === 'confirm-tactic' ? chosenTactic : Number(button.dataset.cardTarget);
    if (target !== null && game.useCard(id, target)) {
      modal.close();
      updateAndContinue();
      mainAction.focus();
    }
  } else if (button.dataset.asset !== undefined) {
    manageProperty(Number(button.dataset.asset), button.dataset.assetOp);
  }
});

const tacticalCards = ['remote', 'barrier', 'bomb', 'uturn', 'boost'];
let forecastPinned = false;
let forecastHover = false;
let tacticForecast = null;
let chosenTactic = null;

function refreshForecast() {
  if (!game) return;
  const allowed = game.phase === 'ready' && game.active === 0 && !awaitingLaunch;
  const entries = allowed ? (tacticForecast?.entries ?? (forecastPinned || forecastHover ? game.routeForecast() : [])) : [];
  updateForecast(game, tiles, entries, allowed ? tacticForecast?.planned : null);
  byId('strategy-actions').querySelector('[data-strategy="forecast"]')?.setAttribute('aria-pressed', forecastPinned);
}

function showTactic(id, target) {
  const road = id === 'barrier' || id === 'bomb';
  const planned = road || id === 'boost' ? target : null;
  const opponent = game.players.find(player => player.id > 0 && !player.bankrupt);
  const seat = id === 'uturn' ? game.players[target] : planned !== null ? opponent : game.current;
  if (!seat) return;
  const options = id === 'remote' ? { roll: target } : id === 'uturn' ? { reverse: !seat.reverse } : road ? { road: { index: target, type: id } } : {};
  const entries = game.routeForecast(seat, options).map(entry => entry.index !== planned ? entry : { ...entry,
    rent: id === 'boost' ? entry.rent * 2 : entry.rent, danger: id === 'barrier' ? entry.danger : true });
  tacticForecast = { entries, planned };
  refreshForecast();
  const legend = byId('card-forecast');
  if (legend) legend.textContent = [...entries].sort((a,b) => b.chance-a.chance).slice(0, 5)
    .map(row => game.tiles[row.index].name + ' ' + Math.round(row.chance * 100) + '%' + (row.rent ? ' · 租 ' + game.money(row.rent) : '') + (row.spirit ? ' · ' + SPIRITS[row.spirit].name : '')).join(' / ');
}

byId('strategy-actions').addEventListener('click', event => {
  const action = event.target.closest('[data-strategy]:enabled')?.dataset.strategy;
  if (!action) return;
  if (action === 'forecast') { forecastPinned = !forecastPinned; refreshForecast(); }
  else showModal(action);
});
mainAction.addEventListener('pointerenter', () => { forecastHover = true; refreshForecast(); });
mainAction.addEventListener('pointerleave', () => { forecastHover = false; refreshForecast(); });
modalBody.addEventListener('change', event => {
  if (event.target.id === 'import-save-file') { void importMatch(event.target.files[0]); return; }
  if (event.target.id === 'deal-opponent') modalBody.innerHTML = dealMarkup(game, Number(event.target.value));
});
for (const type of ['pointerover', 'focusin', 'touchstart']) {
  modalBody.addEventListener(type, event => {
    const target = event.target.closest('[data-card-target]');
    if (modalView?.kind === 'card' && target && tacticalCards.includes(modalView.index)) showTactic(modalView.index, Number(target.dataset.cardTarget));
  }, { passive: true });
}
modal.addEventListener('close', () => { tacticForecast = null; refreshForecast(); });
inspector.addEventListener('click', event => {
  const button = event.target.closest('[data-industry]:enabled');
  if (button && game.active === 0 && game.specialize(Number(button.dataset.industryIndex), button.dataset.industry)) updateAndContinue();
});

const mobile = matchMedia('(max-width:800px) and (orientation:portrait)');
const mobileDock = byId('mobile-dock');
const actionRow = document.querySelector('.action-buttons');
const desktopDock = actionRow.parentElement;
function syncDock() {
  if (mobile.matches) mobileDock.append(actionRow);
  else desktopDock.insertBefore(actionRow, byId('strategy-actions'));
}
mobile.addEventListener('change', syncDock);
syncDock();

function resumeMatch(match, autoFinish) {
  game = match;
  awaitingLaunch = false;
  preservedSave = null;
  inspectedTile = null;
  announcedOut = game.eliminated;
  autoEnd.checked = autoFinish;
  if (modal.open) modal.close();
  loadBoard();
  updateAndContinue();
  if (game.phase === 'moving') void continueMovement(game);
  else if (game.active === 0 && ['transport', 'shop'].includes(game.phase)) showModal(game.phase);
}

async function importMatch(file) {
  if (!file) return;
  const note = byId('import-save-note');
  try {
    if (file.size > 2000000) throw new Error('file too large');
    const data = JSON.parse(await file.text());
    const match = restoreSnapshot(data);
    if (!match) throw new Error('invalid save');
    if (note.isConnected && modal.open && modalView?.kind === 'new') resumeMatch(match, data.autoEnd);
  } catch {
    if (note.isConnected) note.textContent = '无法恢复此存档。请选用有效的潮湾地产 JSON 存档。';
  }
}

const savedMatch = loadSavedMatch();
if (savedMatch) {
  resumeMatch(savedMatch.match, savedMatch.autoFinish);
} else {
  game = new TidebayGame();
  awaitingLaunch = true;
  loadBoard();
  showDice(null);
  render();
  showModal('new');
}
updateSoundButton();
updateTempo();
new ResizeObserver(() => renderPositions()).observe(board);
