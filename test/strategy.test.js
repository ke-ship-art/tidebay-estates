import test from 'node:test';
import assert from 'node:assert/strict';
import { TidebayGame } from '../src/engine/game.js';
import { MAPS, MAX_ROUNDS, CARDS, SPIRIT_LIMIT, seasonForRound } from '../src/data/rules.js';
import { SKILLS, SPECIALTIES, emptyTerms } from '../src/data/strategy.js';
import { dealAssessment } from '../src/ai/strategy.js';
import { matchSnapshot, restoreSnapshot } from '../src/save/match.js';

const clone = value => JSON.parse(JSON.stringify(value));
const snapshot = game => clone(matchSnapshot(game, true));
const seed = (state) => () => {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  return state / 4294967296;
};
const make = (map = 'tidebay', character = 'grower', n = 100) => new TidebayGame(3, seed(n), map, seed(n+42), character);
const property = (game, i) => game.tiles.findIndex((tile, index) => index >= i && tile.type === 'property');
function land(game, type) {
  Object.assign(game, { phase:'moving', remaining:0, dice:[1,2] });
  game.current.position = game.tiles.findIndex(tile => tile.type === type);
  game.land();
}
function advanceStep(g) {
  switch(g.phase) {
    case 'ready':
      if (g.aiNegotiate()) break;
      g.aiRedeem(); g.aiSpecialize(); g.aiUseSkill(); g.aiPrepareCards(); g.beginRoll(); break;
    case 'deal': g.replyDeal('accept'); break;
    case 'bonus': g.beginRoll(); break;
    case 'moving': g.remaining ? g.step() : g.land(); break;
    case 'transport': {
      const destination = g.aiRoute();
      if (destination) g.buyTicket(destination);
      else g.skipTransport();
      break;
    }
    case 'decision': g.aiChooseDecision(); break;
    case 'shop': g.aiShop(); break;
    case 'offer':
      if (g.offer.kind === 'landmark') g.chooseLandmark(g.aiChooseLandmark());
      g.decide(g.aiInvest()); break;
    case 'auction': g.aiAuctionBid(g.auction.turnId); break;
    case 'debt': g.aiRaiseCash(); break;
    case 'wheel': g.wheel.spinning ? g.resolveWheel() : g.beginWheelSpin(); break;
    case 'end': g.advance(); break;
    default: throw Error(g.phase);
  }
}
function terms(lots = [], cash = 0, cards = [], passes = 0) { return { ...emptyTerms(), lots, cash, cards, passes }; }
function makeDebt(game) {
  const index = property(game, 1);
  Object.assign(game.tiles[index], { owner:0, houses:3, landmark:'mall', specialty:'commerce' });
  game.current.cash = 15;
  game.dice = [1,2];
  game.charge(120, 3, '租金');
  return index;
}

test('two complete 28-tile maps, specialties and route distributions', () => {
  for (const [id, map] of Object.entries(MAPS)) {
    const game = make(id);
    assert.equal(game.tiles.length, 28);
    assert.equal(new Set(game.tiles.map(tile => tile.name)).size, 28);
    assert.equal(game.spirits.size, SPIRIT_LIMIT);
    for (const tile of map.tiles.filter(t => t.type === 'property')) assert(map.districts[tile.district]);
    assert(Math.abs(game.routeForecast().reduce((n,row) => n + row.chance, 0) - 1) < 1e-12);
    for (const flip of [false,true]) assert.equal(game.routeForecast(game.current, {roll:1,reverse:flip})[0].index,flip?27:1);
    if (id === 'china') assert([...game.regions.values()].every(r => r.entry > 0));
    else assert(!game.tiles.some(t => t.type === 'hub'));
  }
  assert.equal(Object.keys(CARDS).length,12);
  assert(Object.values(SPECIALTIES).every(s => Object.keys(s.factors).length===5));
});

test('trade guards core monopoly, negotiates cash, transfers mixed assets and redeems passes', () => {
  const g = make();
  for (const tile of g.regions.get('market').lots) tile.owner = 1;
  const cheap = { from:0, to:1, give:terms([],20), take:terms([1]) };
  assert(!dealAssessment(g,cheap,1).accept);
  const answer = g.proposeDeal(cheap);
  assert(['counter','rejected'].includes(answer.kind));
  if(g.phase==='deal') g.replyDeal('reject');
  g.tiles[1].owner = 0;
  g.tiles[2].owner = 1;
  g.current.hand = ['remote'];
  const contract = { from:0,to:1,give:terms([1],100,['remote'],2),take:terms([2],30) };
  assert(!g.validateDeal({...contract,give:terms([1,1],100)}));
  const before = g.players.reduce((cash,p)=>cash+p.cash,0);
  assert(g.executeDeal(contract));
  assert.equal(g.players.reduce((cash,p)=>cash+p.cash,0),before);
  assert.equal(g.tiles[1].owner,1);
  assert.equal(g.tiles[2].owner,0);
  assert.equal(g.players[1].hand[0],'remote');
  g.active = 1;
  g.current.position = 2;
  g.visitProperty(g.tiles[2]);
  assert.deepEqual(g.passes,[{owner:0,holder:1,uses:1}]);
});

test('AI deal response accepts, counters, or refuses when reserve or monopoly is threatened', () => {
  const g=make();
  g.tiles[1].owner=1;
  const draft={from:0,to:1,give:terms([],15),take:terms([1])};
  assert.equal(g.proposeDeal(draft).kind,'counter');
  assert(restoreSnapshot(snapshot(g)));
  assert(g.replyDeal('accept'));
  assert.equal(g.tiles[1].owner,0);
  g.players[1].cash=50;
  const drain={from:0,to:1,give:terms([1]),take:terms([],49)};
  assert.equal(g.proposeDeal(drain).kind,'rejected');
});

test('distressed auction preserves buildings, transfers cash and settles original debt', () => {
  const g = make();
  const index = makeDebt(g);
  assert(g.startDistress(index));
  assert.equal(g.auction.kind,'distress');
  assert.equal(g.active,0);
  assert(!g.canBid(0,g.minAuctionBid()));
  assert(restoreSnapshot(snapshot(g)));
  const price = g.minAuctionBid();
  assert(g.placeBid(1,price));
  assert(g.passBid(2));
  assert(g.passBid(3));
  assert.equal(g.tiles[index].owner,1);
  assert.equal(g.tiles[index].landmark,'mall');
  assert.equal(g.tiles[index].houses,3);
  assert.equal(g.current.cash,15+price-120);
  assert.equal(g.phase,'end');
  assert.equal(g.active,0);
});

test('auction pass, mortgage, liquidation, and insolvency have bounded continuations', () => {
  const g=make();
  const index=makeDebt(g);
  g.startDistress(index);
  for(const id of [1,2,3]) assert(g.passBid(id));
  assert.equal(g.phase,'debt');
  assert(!g.startDistress(index));
  g.mortgage(index);
  assert.equal(g.tiles[index].mortgaged,true);
  assert.equal(g.current.cash,65);
  g.sell(index);
  assert.equal(g.tiles[index].owner,null);
  assert.equal(g.tiles[index].specialty,null);
  const noAssets=make();
  noAssets.charge(noAssets.current.cash+1,1,'大额租金');
  assert(noAssets.current.bankrupt);
  assert.equal(noAssets.current.cash,0);
});

test('four active skills enforce charge, target validity and cooldown', () => {
  for (const [id, target] of [['grower',1],['broker',1],['tinker','remote'],['courier',5]]) {
    const g=make('tidebay',id);
    Object.assign(g.tiles[1], { owner:0,houses:1 });
    g.current.charge=SKILLS[id].charge-1;
    assert(!g.useSkill(target));
    g.current.charge=SKILLS[id].charge;
    assert(g.useSkill(target));
    assert.equal(g.current.charge,0);
    assert.equal(g.current.cooldown,SKILLS[id].cooldown);
    assert(!g.useSkill(target));
    assert(restoreSnapshot(snapshot(g)));
    if(id==='courier'){
      assert(g.beginRoll());
      assert.equal(g.remaining,5);
      assert(g.bonusPending);
    } else if(id==='grower') assert.equal(g.tiles[1].houses,2);
    else if(id==='broker') assert.equal(g.tiles[1].boost,2);
    else assert.deepEqual(g.current.hand,['remote']);
  }
});

test('property synergies, market specialization, and luxury levy affect real rent and cash', () => {
  const g=make();
  for (const district of ['market','docks']) for (const tile of g.regions.get(district).lots)
    Object.assign(tile,{owner:0,houses:3});
  assert(g.specialize(1,'culture'));
  assert(g.rentFactors(g.tiles[1]).some(([n])=>n==='相邻联营'));
  const before=g.listedRent(g.tiles[1]);
  g.round=5;g.season='boom';
  assert(g.listedRent(g.tiles[1])>before);
  assert(g.propertyLevy(g.current)>0);
  g.current.position=27;
  Object.assign(g,{phase:'moving',remaining:1,dice:[1]});
  g.step();
  assert.equal(g.current.levyRound,5);
  assert.equal(g.propertyLevy(g.current),0);
  const china=make('china');
  for(const i of [1,2,8,9]) china.tiles[i].owner=0;
  assert(china.rentFactors(china.tiles[1]).some(([n])=>n==='双圈联运'));
});

test('chance and vacation choices are priced and preserve turn continuation', () => {
  const g=make();
  land(g,'chance');
  assert.equal(g.phase,'decision');
  assert.equal(g.decisionOptions().length,2);
  assert(restoreSnapshot(snapshot(g)));
  g.current.cash=0;
  assert(!g.chooseDecision('risk'));
  assert(g.chooseDecision('safe'));
  land(g,'vacation');
  g.current.spirit={id:'poverty',turns:2};
  assert(g.chooseDecision('rest'));
  assert.equal(g.current.spirit,null);
  land(g,'vacation');
  assert(g.chooseDecision('wheel'));
  assert.equal(g.phase,'wheel');
  assert(restoreSnapshot(snapshot(g)));
  assert(g.beginWheelSpin());
  assert(g.resolveWheel());
});
test('v1/v2/v3 migrate and v4 malformed state is rejected', () => {
  for(const map of ['tidebay','china']) for(const version of [1,2,3,4]) {
    const g=make(map);
    const data=snapshot(g);
    data.version=version;
    if(version<4) {
      for(const key of ['passes','mutedDeals','decision','negotiation']) delete data[key];
      for(const seat of data.players) for(const key of ['charge','cooldown','dash','dealRound','levyRound']) delete seat[key];
      for(const tile of data.tiles.filter(Boolean)) delete tile.specialty;
    }
    if(version<3) {
      for(const key of ['season','matchId','wheel']) delete data[key];
      for(const seat of data.players) delete seat.stats;
    }
    if(version===1) {
      delete data.auction;
      for(const seat of data.players) { delete seat.frozen; delete seat.reverse; }
      for(const tile of data.tiles.filter(Boolean)) {delete tile.landmark; delete tile.boost;}
    }
    const restored=restoreSnapshot(data);
    assert(restored,'v'+version+' '+map);
    assert.equal(restored.current.charge,2);
    assert.equal(restored.tiles[1].specialty,null);
  }
  const g=make();
  const data=snapshot(g);
  for(const patch of [{version:5}, {passes:[{owner:0,holder:0,uses:3}]}, {decision:{kind:'chance'}}, {negotiation:{}}, {phase:'auction'}, {mutedDeals:['3:99']}])
    assert.equal(restoreSnapshot({...data,...patch}),null);
  data.players[0].cooldown=99;
  assert.equal(restoreSnapshot(data),null);
});
for (const map of ['tidebay','china']) test('24 full seeded AI matches and live save roundtrips — '+map, (t) => {
  const phases = new Set(), finishes = {};
  for(let i=1;i<=24;i++){
    const g=make(map,['grower','broker','tinker','courier'][i%4],i*8881);
    let steps=0;
    while(g.phase!=='over'){
      if(++steps>6000) assert.fail('stuck at '+g.phase+' round '+g.round);
      phases.add(g.phase);
      if(steps%11===0 || ['deal','decision','auction','debt'].includes(g.phase)) {
        const data=snapshot(g);
        assert(restoreSnapshot(data), 'save rejected at '+map+' seed '+i+' '+g.phase+' round '+g.round);
      }
      advanceStep(g);
      assert(g.players.every(p=>Number.isSafeInteger(p.cash)&&p.cash>=0));
      assert(g.players.every(p=>Number.isSafeInteger(p.points)&&p.points>=0));
      assert(g.round<=MAX_ROUNDS&&g.season===seasonForRound(g.round));
    }
    assert(g.winner);
    finishes[g.finishReason]=(finishes[g.finishReason]??0)+1;
  }
  for (const phase of ['decision','auction','debt','wheel']) assert(phases.has(phase),phase);
  t.diagnostic(JSON.stringify({runs:24, finishes, phases:[...phases]}));
});

test('AI initiates at most once per round and muted lots stay blocked', () => {
  const g = make();
  g.active = 1;
  g.tiles[1].owner = 0;
  g.tiles[2].owner = 1;
  g.tiles[3].owner = 1;
  assert(g.aiNegotiate());
  assert.equal(g.negotiation.deal.take.lots[0], 1);
  assert(restoreSnapshot(snapshot(g)));
  assert(g.replyDeal('mute'));
  assert(!g.aiNegotiate());
  g.round++;
  assert(!g.aiNegotiate());
  assert(g.mutedDeals.includes(1));
});

test('cold-market redemption premium and rotation reduce liquidity pressure correctly', () => {
  const g = make();
  const plots = [1,2,3];
  for (const index of plots) Object.assign(g.tiles[index], { owner:0, mortgaged:true });
  const base = g.redemptionQuote(g.tiles[1]);
  g.round = 13;
  g.season = 'tight';
  const total = g.redemptionQuote(g.tiles[1]);
  assert.equal(total, Math.ceil(base * 1.15));
  const cash = g.current.cash;
  g.redeem(1);
  assert.equal(g.current.cash, cash-total);
  assert.equal(g.redemptionQuote(g.tiles[2]), 66);
});

test('v2 in-progress ordinary auction and v3 in-progress wheel survive upgrade', () => {
  const game = make();
  game.current.position = 1;
  Object.assign(game,{phase:'moving',dice:[1],remaining:0});
  game.land();
  game.decide(false);
  const oldAuction = snapshot(game);
  oldAuction.version = 2;
  assert(restoreSnapshot(oldAuction)?.auction);
  const vacation = make();
  land(vacation,'vacation');
  vacation.chooseDecision('wheel');
  vacation.beginWheelSpin();
  const oldWheel = snapshot(vacation);
  oldWheel.version = 3;
  assert(restoreSnapshot(oldWheel)?.resolveWheel());
});

test('chance stake logs both a loss and a winning payout without corrupting cash', () => {
  for (const [outcome, wins] of [[.1,true],[.9,false]]) {
    const game = make();
    game.spirits.clear();
    game.random = () => outcome;
    land(game,'chance');
    const option = game.decisionOptions()[1];
    const cash = game.current.cash;
    assert(game.chooseDecision('risk'));
    assert.equal(game.current.cash,cash-option.cost+(wins?option.jackpot:0));
    assert(game.logs.some(entry => entry.text.includes('押注本金')));
    assert(game.logs.some(entry => entry.text.includes(wins?'押注中奖':'押注落空')));
    assert.equal(game.phase,'end');
  }
});
