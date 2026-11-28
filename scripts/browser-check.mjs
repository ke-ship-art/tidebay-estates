import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { serve } from './serve.mjs';

const project = fileURLToPath(new URL('..', import.meta.url));
const chrome = process.env.CHROME_PATH ?? (process.platform === 'win32'
  ? path.join(process.env.PROGRAMFILES, 'Google/Chrome/Application/chrome.exe')
  : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
const base = await fs.realpath(os.tmpdir());

async function exercise(root, width, height) {
  const pageErrors = [];
  const nativeError = console.error;
  window.addEventListener('error', e => pageErrors.push(e.message));
  console.error = (...args) => { pageErrors.push(args.map(String).join(' ')); nativeError(...args); };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const check = (condition, label) => { if (!condition) throw Error(label); };
  const retry = async (predicate, label) => {
    for (let i = 0; i < 300; i++) {
      const value = predicate();
      if (value) return value;
      await pause(20);
    }
    throw Error('Timeout: ' + label);
  };
  const frame = document.querySelector('iframe');
  const { TidebayGame } = await import(root + 'src/engine/game.js');
  const { matchSnapshot } = await import(root + 'src/save/match.js');
  const current = () => frame.contentDocument;
  const save = () => JSON.parse(localStorage.getItem('tidebay.match.v1') ?? 'null');
  const click = (selector, doc = current()) => {
    const element = doc.querySelector(selector);
    check(element && !element.disabled, 'Available control ' + selector);
    element.click();
  };
  let n = 0;
  async function load(game = null, autoEnd = false) {
    if (game) localStorage.setItem('tidebay.match.v1', JSON.stringify(matchSnapshot(game, autoEnd)));
    const loaded = new Promise(resolve => frame.addEventListener('load', resolve, {once:true}));
    frame.src = root + '?case=' + (++n);
    await loaded;
    await retry(() => current().querySelectorAll('.tile').length === 28, 'board startup');
    await pause(35);
    check((frame.contentWindow.__qaErrors ?? []).length === 0, 'page errors ' + JSON.stringify(frame.contentWindow.__qaErrors));
  }
  const collect = () => pageErrors.push(...(frame.contentWindow.__qaErrors ?? []));
  const newGame = (map, character='tinker') => new TidebayGame(3, Math.random, map, Math.random, character);
  await load();
  const map = width <= 500 ? 'tidebay' : 'china';
  click('[data-map-choice="' + map + '"]');
  click('[data-role="tinker"]');
  click('[data-ai="3"]');
  click('#start-game');
  check(save()?.mapId === map && save().players[0].characterId === 'tinker', 'launch map / character');
  click('[data-strategy="forecast"]');
  check(current().querySelectorAll('.tile.risk-target').length > 4, 'forecast highlights');
  collect();

  click('#new-button');
  const importData = matchSnapshot(newGame(map,'broker'), false);
  const win = frame.contentWindow;
  const file = current().querySelector('#import-save-file');
  const select = data => {
    const clipboard = new win.DataTransfer();
    clipboard.items.add(new win.File([JSON.stringify(data)],'save.json',{type:'application/json'}));
    file.files = clipboard.files;
    file.dispatchEvent(new win.Event('change',{bubbles:true}));
  };
  select({version:99});
  await retry(() => /无法恢复/.test(current().querySelector('#import-save-note').textContent), 'invalid save report');
  select(importData);
  await retry(() => save()?.players[0].characterId === 'broker', 'valid JSON save import');
  collect();

  const trade = newGame(map);
  const property = trade.tiles.findIndex(tile => tile.type === 'property');
  trade.tiles[property].owner = 1;
  trade.current.charge = 3;
  await load(trade);
  click('[data-strategy="deal"]');
  current().querySelector('[name="deal-pay"]').value = '16';
  click('[name="deal-take"][value="' + property + '"]');
  click('[data-deal-submit]');
  check(save()?.phase === 'deal', 'AI counteroffer');
  click('[data-reply-deal="accept"]');
  check(save()?.tiles[property].owner === 0, 'trade transfer');
  click('[data-strategy="skill"]');
  click('[data-skill-target="remote"]');
  check(save()?.players[0].hand.includes('remote') && save().players[0].cooldown > 0, 'active skill');
  collect();
  await load();
  check(current().querySelector('.strategy-meter').textContent.includes('冷却') && save()?.tiles[property].owner === 0, 'reload skill and trade');

  click('#hand-button');
  const remoteCard = current().querySelector('#hand-shelf button[data-hand-card="remote"]');
  check(remoteCard, 'remote card button');
  remoteCard.click();
  click('[data-card-target="4"]');
  check(!current().querySelector('#confirm-tactic').disabled && current().querySelector('.tile.risk-target .risk-label').textContent === '100%', 'remote target preview');
  check(save().players[0].hand.includes('remote'), 'preview does not consume card');
  click('#confirm-tactic');
  check(save().players[0].remoteRoll === 4 && !save().players[0].hand.includes('remote'), 'confirm preview applies card');

  for (const kind of ['chance','vacation']) {
    const g = newGame(map);
    g.spirits.clear();
    const pos = g.tiles.findIndex(t => t.type === kind);
    g.current.position = pos - 1;
    g.current.remoteRoll = 1;
    await load(g);
    click('#main-action');
    await retry(() => current().querySelector('[data-decision]:enabled'), kind + ' opened by real roll');
    check(save()?.phase === 'decision', 'save active choice');
    collect();
    await load();
    click('[data-decision="' + (kind === 'chance' ? 'safe' : 'wheel') + '"]');
    if (kind === 'vacation') {
      check(save()?.phase === 'wheel', 'wheel prepared');
      click('[data-spin-wheel]');
      await retry(() => save()?.phase === 'end', 'wheel settled');
    } else check(save()?.phase === 'end', 'chance settled');
    collect();
  }
  const auction = newGame(map);
  auction.spirits.clear();
  auction.active = 1;
  auction.current.position = property;
  Object.assign(auction, { phase:'moving', dice:[1,2], remaining:0 });
  auction.land();
  auction.decide(false);
  while (auction.auction.turnId !== 0) auction.passBid(auction.auction.turnId);
  await load(auction);
  check(current().querySelector('.auction-status').textContent.includes('轮到你出价'), 'auction turn');
  click('[data-auction-action="bid"]');
  check(save()?.tiles[property].owner === 0, 'auction settlement');
  collect();

  const debt = newGame(map);
  Object.assign(debt.tiles[property], { owner:0, houses:3, landmark:'mall' });
  debt.current.cash = 10;
  debt.dice = [1,2];
  debt.charge(120,1,'租金检验');
  await load(debt);
  click('#turbo-button');
  click('#main-action');
  click('[data-asset-op="distress"]');
  check(save().auction?.kind === 'distress', 'distress listing');
  await retry(() => save()?.tiles[property].owner !== 0, 'AI distressed acquisition');
  check(save()?.tiles[property].houses === 3 && save().phase === 'end', 'distress preserves structure');
  collect();

  const geometry = [];
  for (const [id, stack] of [['tidebay',2],['china',2],['tidebay',4],['china',4]]) {
    const g = newGame(id);
    const lot = g.tiles.findIndex(tile => tile.type === 'property');
    g.spirits.clear();
    g.spirits.set(lot,'wealth');
    g.road.set(lot,{type:'bomb',owner:1});
    Object.assign(g.tiles[lot], { owner:1, boost:3, houses:3, landmark:'guild', specialty:'commerce' });
    g.players[0].position = lot;
    g.players[1].position = lot;
    g.players[0].bombSteps = 2;
    g.players[1].frozen = 1;
    g.players[2].position = 0;
    g.players[3].position = g.tiles.findIndex(tile => tile.type === 'shop');
    if (stack === 4) for (const player of g.players) player.position = lot;
    await load(g);
    click('[data-strategy="forecast"]');
    const doc = current();
    const win = frame.contentWindow;
    const intersects = (a,b) => Math.min(a.right,b.right) - Math.max(a.left,b.left) > .4 && Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top) > .4;
    let clippedTiles = 0;
    let overlaps = 0;
    const collisions = [];
    for (const tile of doc.querySelectorAll('.tile')) {
      const box = tile.getBoundingClientRect();
      const labels = [...tile.querySelectorAll('.tile-name,.tile-value:not([hidden])')].flatMap(element => {
        if (!element.textContent.trim() || getComputedStyle(element).display === 'none') return [];
        const range = doc.createRange(); range.selectNodeContents(element); return [...range.getClientRects()];
      });
      const clipped = labels.some(r => r.left < box.left - .5 || r.right > box.right + .5 || r.top < box.top - .5 || r.bottom > box.bottom + .5);
      if (clipped) clippedTiles++;
      for (const item of tile.querySelectorAll('.road-icon,.spirit-marker,.owner-flag,.boost-badge,.risk-label,.token,.token-arrow,.token-frozen,.spirit-counter')) {
        const style = win.getComputedStyle(item);
        if (item.hidden || style.display === 'none' || style.opacity === '0') continue;
        if (labels.some(r => intersects(r,item.getBoundingClientRect()))) { overlaps++; collisions.push(tile.querySelector(".tile-name").textContent + " / " + item.className); }
      }
    }
    const board = doc.querySelector('.board').getBoundingClientRect();
    const dock = doc.querySelector('#mobile-dock').getBoundingClientRect();
    const overflow = Math.max(0, doc.documentElement.scrollWidth - win.innerWidth);
    geometry.push({map:id, stack, boardWidth:Math.round(board.width), clippedTiles, overlaps, overflow, dockBottom: Math.round(dock.bottom)});
    check(!clippedTiles && !overlaps && overflow <= 0, JSON.stringify({ ...geometry.at(-1), collisions }));
    if (width <= 500) check(board.width >= .92 * width && Math.abs(dock.bottom-height) < 2, 'mobile dock and board');
    collect();
  }
  check(pageErrors.length === 0, JSON.stringify(pageErrors));
  return { width, height, geometry, pageErrors };
}

const instrument = '<script>window.__qaErrors=[];window.addEventListener("error",e=>__qaErrors.push(e.message??"resource error"),true);window.addEventListener("unhandledrejection",e=>__qaErrors.push(String(e.reason)));const report=console.error;console.error=(...x)=>{__qaErrors.push(x.map(String).join(" "));report(...x)};</script>';
const properties = new Map([['/root/', project], ['/dist/', path.join(project, 'dist')]]);
const requests = [];
const handlers = new Map([...properties].map(([key, folder]) => [key, serve(folder)]));
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url,'http://localhost');
  const prefix = [...properties.keys()].find(path => url.pathname.startsWith(path));
  if (prefix) {
    if (url.pathname === prefix) {
      const source = await fs.readFile(path.join(properties.get(prefix),'index.html'),'utf8');
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end(source.replace('<head>','<head>' + instrument));
    } else {
      res.once('finish', () => { if (res.statusCode !== 200) requests.push(url.pathname + ': ' + res.statusCode); });
      req.url = url.pathname.slice(prefix.length - 1);
      handlers.get(prefix).emit('request',req,res);
    }
    return;
  }
  const width = Number(url.searchParams.get('w')), height = Number(url.searchParams.get('h'));
  const root = url.searchParams.get('dist') ? '/dist/' : '/root/';
  if (!width || !height) { res.writeHead(204).end(); return; }
  res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><iframe width="'+width+'" height="'+height+'" style="border:0"></iframe><pre id="result"></pre><script type="module">const run='+exercise.toString()+';try{const value=await run('+JSON.stringify(root)+','+width+','+height+');document.querySelector("pre").textContent=encodeURIComponent(JSON.stringify(value));}catch(error){document.querySelector("pre").textContent=encodeURIComponent(JSON.stringify({error:error.stack,frameError:document.querySelector("iframe").contentWindow.__qaErrors}));}</script>');
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  for (const [w,h,dist] of [[1366,720,false],[390,844,true],[500,844,false]]) {
    const profile = await fs.mkdtemp(path.join(base,'tidebay2-check-'));
    try {
      const url = 'http://127.0.0.1:'+server.address().port+'/?w='+w+'&h='+h+(dist?'&dist=1':'');
      const task = spawn(chrome, ['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--disable-extensions','--user-data-dir='+profile,
        '--force-prefers-reduced-motion','--window-size=1550,1000','--virtual-time-budget=24000','--dump-dom',url],{stdio:['ignore','pipe','pipe'],windowsHide:true});
      let stdout = '', stderr = '';
      task.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
      task.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
      const [exit] = await once(task,'close');
      const result = stdout.match(/<pre id="result">([^<]+)<\/pre>/)?.[1];
      assert(exit === 0 && result, 'Chrome did not report: '+stderr.slice(-1200));
      const report = JSON.parse(decodeURIComponent(result));
      console.log(JSON.stringify({directory:dist?'dist':'root',...report}));
      if (report.error) process.exitCode=1;
    } finally {
      const real = await fs.realpath(profile);
      assert(path.dirname(real) === base && path.basename(real).startsWith('tidebay2-check-'));
      await fs.rm(real,{recursive:true,force:true,maxRetries:4,retryDelay:250});
    }
  }
  assert.deepEqual([...new Set(requests)],[]);
} finally {
  server.close();
}
