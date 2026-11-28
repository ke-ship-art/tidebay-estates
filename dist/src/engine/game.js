import { BoardMatch } from './board-match.js';
import { CARDS, LANDMARKS, MAX_HOUSES, SPIRITS, SPIRIT_LIMIT, auctionStep, collateral, houseCost, landmarkCost, rate, saleProceeds } from '../data/rules.js';
import { MAP_STRATEGY, SKILLS, SPECIALTIES, districtPartners, emptyTerms, networkDistricts, rebuildCost, specialtyCost } from '../data/strategy.js';
import { cashBuffer, counterOffer, dealAssessment, findDeal } from '../ai/strategy.js';

const isInt = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const deck = Object.keys(CARDS);
const craftCards = ['remote', 'exorcise', 'boost'];

export const initialStrategySeat = () => ({ charge: 2, cooldown: 0, dash: false, dealRound: 0, levyRound: 0 });

export class TidebayGame extends BoardMatch {
  constructor(...options) {
    super(...options);
    for (const seat of this.players) Object.assign(seat, initialStrategySeat());
    for (const tile of this.tiles) if (tile.type === 'property') tile.specialty = null;
    this.negotiation = null;
    this.mutedDeals = [];
    this.passes = [];
    this.decision = null;
  }

  changeCash(player, amount, reason, label = reason) {
    super.changeCash(player, amount, reason, label);
    if (amount) this.log(player.name + ' · ' + reason + ' ' + (amount > 0 ? '+' : '−') + this.money(Math.abs(amount)) + '，余额 ' + this.money(player.cash) + '。');
  }

  routeForecast(seat = this.current, { roll = seat.remoteRoll, reverse = seat.reverse, road = null } = {}) {
    const outcomes = new Map();
    const weights = roll !== null ? [[roll, 1]] : Array.from({ length: 11 }, (_, i) => [i + 2, (6 - Math.abs(5 - i)) / 36]);
    for (const [steps, chance] of weights) {
      const { index, spirit, blast } = this.forecastWalk(steps, reverse, seat, road);
      const actual = blast ? this.jailIndex : index;
      const entry = outcomes.get(actual) ?? { index: actual, chance: 0, rent: 0, spirit: this.spirits.get(actual) ?? null, danger: false };
      const rent = blast ? 0 : this.enemyRentAt(index, spirit, seat.id);
      entry.chance += chance;
      entry.rent = Math.max(entry.rent, rent);
      entry.danger ||= blast || (road?.index === index && road.type === "bomb") || rent > Math.min(seat.cash, this.map.protectionRent) || this.tiles[index].type === 'arrest';
      outcomes.set(actual, entry);
    }
    return [...outcomes.values()];
  }

  validateDeal(deal) {
    if (!deal || !isInt(deal.from, 0, this.players.length - 1) || !isInt(deal.to, 0, this.players.length - 1) || deal.from === deal.to) return false;
    const from = this.players[deal.from], to = this.players[deal.to];
    if (from.bankrupt || to.bankrupt) return false;
    const valid = (terms, owner, extras) => {
      if (!terms || !isInt(terms.cash, 0, owner.cash) || !isInt(terms.passes, 0, extras ? 2 : 0)
        || !Array.isArray(terms.lots) || new Set(terms.lots).size !== terms.lots.length
        || !Array.isArray(terms.cards) || terms.cards.length > (extras ? owner.hand.length : 0)) return false;
      const hand = [...owner.hand];
      for (const card of terms.cards) {
        const index = hand.indexOf(card);
        if (index < 0) return false;
        hand.splice(index, 1);
      }
      return terms.lots.every(index => isInt(index, 0, this.tiles.length - 1) && this.tiles[index].owner === owner.id);
    };
    const { give, take } = deal;
    return valid(give, from, true) && valid(take, to, false) && to.hand.length + give.cards.length <= this.handLimit(to)
      && (!give.passes || !(this.passes.find(pass => pass.owner === from.id && pass.holder === to.id)))
      && Boolean(give.lots.length || give.cash || give.cards.length || give.passes)
      && Boolean(take.lots.length || take.cash);
  }

  executeDeal(deal) {
    if (!this.validateDeal(deal)) return false;
    const { from, to, give, take } = deal;
    const giver = this.players[from], receiver = this.players[to];
    const net = take.cash - give.cash;
    this.changeCash(giver, net, '资产协议 · ' + receiver.name, '交易结算');
    this.changeCash(receiver, -net, '资产协议 · ' + giver.name, '交易结算');
    for (const [lots, owner] of [[give.lots, receiver], [take.lots, giver]]) {
      for (const index of lots) this.tiles[index].owner = owner.id;
      for (const index of lots) this.announceMonopoly(this.tiles[index], owner);
    }
    for (const card of give.cards) {
      giver.hand.splice(giver.hand.indexOf(card), 1);
      receiver.hand.push(card);
    }
    if (give.passes) this.passes.push({ owner: from, holder: to, uses: give.passes });
    const description = terms => [...terms.lots.map(i => this.tiles[i].name), ...(terms.cash ? [this.money(terms.cash)] : []),
      ...terms.cards.map(c => CARDS[c].name), ...(terms.passes ? [terms.passes + ' 次免租通行'] : [])].join('、');
    this.log(giver.name + '与' + receiver.name + '协议成交；交出 ' + description(give) + '，换入 ' + description(take) + '。');
    this.cue('gavel');
    return true;
  }

  proposeDeal(deal) {
    if (this.phase !== 'ready' || this.active !== 0 || deal?.from !== 0 || !this.validateDeal(deal)) {
      return { kind: 'rejected', reason: '请核对座位、资产归属、现金和手牌容量。' };
    }
    const opinion = dealAssessment(this, deal, deal.to);
    if (opinion.accept) {
      this.executeDeal(deal);
      this.message = this.logs[0].text;
      return { kind: 'accepted', reason: '双方已成交。' };
    }
    const counter = counterOffer(this, deal, deal.to, opinion);
    if (!counter) {
      this.log(this.players[deal.to].name + '拒绝交易：' + opinion.reason + '。');
      return { kind: 'rejected', reason: opinion.reason };
    }
    this.negotiation = { deal: counter, incoming: false, reason: opinion.reason };
    this.phase = 'deal';
    return { kind: 'counter', reason: opinion.reason };
  }

  replyDeal(reply, amount) {
    if (this.phase !== 'deal' || !this.negotiation || !['accept', 'reject', 'mute', 'counter'].includes(reply)) return false;
    const { deal, incoming } = this.negotiation;
    const opponent = incoming ? deal.from : deal.to;
    if (reply === 'accept' && !this.executeDeal(deal)) return false;
    if (reply === 'mute' && incoming) {
      for (const index of deal.take.lots) if (!this.mutedDeals.includes(index)) this.mutedDeals.push(index);
    }
    if (reply === 'counter' && incoming) {
      const amended = { ...deal, give: { ...deal.give, cash: amount } };
      if (!this.validateDeal(amended) || !isInt(amount, 0, this.players[opponent].cash)) return false;
      const opinion = dealAssessment(this, amended, opponent);
      if (opinion.accept) this.executeDeal(amended);
      else this.log(this.players[opponent].name + '拒绝还价：' + opinion.reason + '。');
    }
    if (reply === 'reject' || reply === 'mute') this.log('本次与' + this.players[opponent].name + '的协议未成交。');
    this.negotiation = null;
    this.phase = 'ready';
    this.message = this.logs[0].text;
    return true;
  }

  aiNegotiate() {
    const seat = this.current;
    if (this.phase !== 'ready' || this.active === 0 || seat.dealRound === this.round) return false;
    seat.dealRound = this.round;
    if (!this.players[0].bankrupt) {
      const offer = findDeal(this, seat.id, 0);
      if (offer) {
        this.negotiation = { deal: offer, incoming: true, reason: '对手希望补齐这个街区。' };
        this.phase = 'deal';
        this.message = seat.name + '发来资产协议。';
        return true;
      }
    }
    const rivals = this.players.filter(player => player.id && player.id !== seat.id && !player.bankrupt);
    for (const rival of rivals) {
      const deal = findDeal(this, seat.id, rival.id);
      if (deal) { this.executeDeal(deal); break; }
    }
    return false;
  }

  enemyRentAt(index, spirit = this.current.spirit?.id ?? null, id = this.active) {
    const tile = this.tiles[index % this.tiles.length];
    if (this.passes?.some(pass => pass.owner === tile.owner && pass.holder === id)) return 0;
    return super.enemyRentAt(index, spirit, id);
  }

  visitProperty(tile) {
    const passIndex = !tile.mortgaged && !['wealth', 'earth'].includes(this.current.spirit?.id)
      ? this.passes.findIndex(pass => pass.owner === tile.owner && pass.holder === this.active) : -1;
    if (passIndex < 0) return super.visitProperty(tile);
    const [pass] = this.passes.splice(passIndex, 1);
    const due = super.enemyRentAt(this.current.position);
    if (--pass.uses) this.passes.splice(passIndex, 0, pass);
    this.end(this.current.name + '使用协议通行承诺，免除' + tile.name + '租金 ' + this.money(due) + '。');
  }

  rentFactors(tile, ownerId = tile.owner, landmark = tile.landmark, houses = tile.houses) {
    const factors = super.rentFactors(tile, ownerId, landmark, houses);
    if (ownerId === null || tile.mortgaged) return factors;
    const policy = MAP_STRATEGY[this.mapId];
    const adjacency = districtPartners(this, tile, ownerId);
    if (adjacency) factors.push(['相邻联营', Number((1 + policy.adjacency * adjacency).toFixed(2))]);
    if (tile.specialty) factors.push([SPECIALTIES[tile.specialty].name, SPECIALTIES[tile.specialty].factors[this.season]]);
    if (policy.network && networkDistricts(this, ownerId, tile) >= 2) factors.push(['双圈联运', policy.network]);
    return factors;
  }

  canSpecialize(tile, key) {
    return this.phase === 'ready' && tile?.owner === this.active && !tile.mortgaged
      && (tile.houses === MAX_HOUSES || this.regionMultiplier(tile) > 1)
      && Object.hasOwn(SPECIALTIES, key) && tile.specialty !== key && this.current.cash >= specialtyCost(tile);
  }

  specialize(index, key) {
    const tile = this.tiles[index];
    if (!this.canSpecialize(tile, key)) return false;
    tile.specialty = key;
    const name = SPECIALTIES[key].name;
    this.changeCash(this.current, -specialtyCost(tile), tile.name + '改营' + name, '街区业态投资');
    this.log(tile.name + '开设' + name + '，当季租金倍率 ×' + SPECIALTIES[key].factors[this.season] + '。');
    this.cue('build');
    return true;
  }

  aiSpecialize() {
    const next = { calm: 'boom', boom: 'festival', festival: 'tight', tight: 'gale', gale: 'boom' }[this.season];
    const score = industry => .58 * industry.factors[this.season] + .42 * industry.factors[next];
    const best = Object.keys(SPECIALTIES).sort((a, b) => score(SPECIALTIES[b]) - score(SPECIALTIES[a]))[0];
    const candidate = this.ownedBy(this.active).filter(({ tile }) => !tile.specialty && this.canSpecialize(tile, best)
      && this.current.cash - specialtyCost(tile) > cashBuffer(this, this.current) + 120)
      .sort((a, b) => this.listedRent(b.tile) - this.listedRent(a.tile))[0];
    if (candidate) this.specialize(candidate.index, best);
  }

  skillTargets(seat = this.current) {
    const skill = SKILLS[seat.characterId];
    if (this.phase !== 'ready' || seat.id !== this.active || seat.bankrupt || seat.charge < skill.charge || seat.cooldown) return [];
    if (seat.characterId === 'tinker') return seat.points >= 10 ? craftCards : [];
    if (seat.characterId === 'courier') return seat.remoteRoll === null ? [2, 3, 4, 5, 6] : [];
    return this.ownedBy(seat.id).filter(({ tile }) => !tile.mortgaged && (seat.characterId === 'grower'
      ? tile.houses < MAX_HOUSES : tile.boost < 2 && (tile.houses || this.regionMultiplier(tile) > 1))).map(({ index }) => index);
  }

  useSkill(target, discard = null) {
    if (!this.skillTargets().includes(target)) return false;
    const seat = this.current, skill = SKILLS[seat.characterId];
    if (seat.characterId === 'tinker') {
      const full = seat.hand.length >= this.handLimit(seat);
      if (full && !isInt(discard, 0, seat.hand.length - 1)) return false;
      if (full) seat.hand.splice(discard, 1);
      seat.points -= 10;
      seat.hand.push(target);
      this.log(seat.name + '消耗 10 点券重铸「' + CARDS[target].name + '」。');
    } else if (seat.characterId === 'courier') {
      seat.remoteRoll = target;
      seat.dash = true;
      this.log(seat.name + '预定前进 ' + target + ' 格，结算后再掷一次。');
    } else {
      const tile = this.tiles[target];
      if (seat.characterId === 'grower') { tile.houses += 1; this.showBuild(seat, target); }
      else tile.boost = 2;
      this.log(skill.name + ' · ' + tile.name + (seat.characterId === 'grower' ? '免费升至 ' + tile.houses + ' 级。' : '两回合租金翻倍。'));
    }
    seat.charge = 0;
    seat.cooldown = skill.cooldown;
    this.cue('card');
    return true;
  }

  aiUseSkill() {
    const seat = this.current, targets = this.skillTargets();
    if (!targets.length) return;
    if (seat.characterId === 'courier') {
      const best = targets.sort((a, b) => this.aiRollScore(b) - this.aiRollScore(a))[0];
      if (this.aiRollScore(best) >= this.walkValue(seat.reverse, seat) - 30) this.useSkill(best);
    } else if (seat.characterId === 'tinker') {
      const needed = SPIRITS[seat.spirit?.id]?.luck === 'bad' ? 'exorcise' : !seat.hand.includes('remote') ? 'remote' : 'boost';
      const discard = seat.hand.findIndex(card => card !== needed && !['guard', 'remote'].includes(card));
      if (seat.hand.length < this.handLimit(seat) || discard >= 0) this.useSkill(needed, discard);
    } else {
      const ideal = targets.sort((a, b) => this.listedRent(this.tiles[b]) - this.listedRent(this.tiles[a]))[0];
      this.useSkill(ideal);
    }
  }

  beginRoll() {
    const dash = this.phase === 'ready' && this.current.dash;
    if (!super.beginRoll()) return false;
    if (dash) {
      this.current.dash = false;
      if (this.queueReroll()) {
        this.message += ' 双程飞递 · 结算后追加掷骰。';
        this.log(this.message);
      }
    }
    return true;
  }

  advance() {
    if (this.phase !== 'end') return;
    const seat = this.current;
    if (!seat.bankrupt) {
      const skill = SKILLS[seat.characterId];
      seat.cooldown = Math.max(0, seat.cooldown - 1);
      seat.charge = Math.min(skill.charge, seat.charge + 1);
    }
    return super.advance();
  }

  redemptionQuote(tile) {
    const ordinary = super.redemptionQuote(tile);
    const liens = this.ownedBy(tile.owner).filter(({ tile }) => tile.mortgaged).length;
    return this.season === "tight" && liens >= 3 ? Math.ceil(ordinary * 1.15) : ordinary;
  }

  propertyLevy(seat) {
    const assets = this.ownedBy(seat.id).map(({ tile }) => tile).filter(tile => !tile.mortgaged);
    const districts = new Set(assets.filter(tile => this.regionMultiplier(tile) > 1).map(tile => tile.district));
    const luxury = assets.filter(tile => tile.houses === MAX_HOUSES).length;
    if (districts.size < 2 || luxury < 3 || this.standings()[0].player !== seat || seat.levyRound === this.round) return 0;
    return Math.max(0, Math.min(seat.cash - 140, 180, Math.round((30 + 18 * (luxury - 3) + 20 * (districts.size - 2)) * (this.season === 'tight' ? 1.5 : 1))));
  }

  hubFare() { return Math.ceil(this.map.fare * (this.season === 'gale' ? 1.25 : 1)); }

  step() {
    if (this.phase !== 'moving' || this.remaining === 0) return super.step();
    const seat = this.current;
    const destination = this.walkIndex(seat.position, 1);
    const result = super.step();
    if (destination === this.startIndex) {
      const levy = this.propertyLevy(seat);
      if (levy) {
        seat.levyRound = this.round;
        this.changeCash(seat, -levy, '过站豪宅物业税' + (this.season === 'tight' ? ' · 银根收紧 ×1.5' : ''), '阶梯物业税');
      }
      if (this.mapId === 'tidebay') this.fillSpirits(SPIRIT_LIMIT);
    }
    if (this.tiles[destination].type === 'hub' && !result) {
      const districts = networkDistricts(this, seat.id);
      if (districts >= 2) this.changeCash(seat, 20 + 10 * districts, this.tiles[destination].name + '联运分红', '枢纽分红');
      if (this.phase === 'transport') {
        if (seat.cash < this.hubFare()) this.skipTransport();
        else this.transport.fare = this.hubFare();
      }
    }
    return result;
  }

  drawEvent(tileName) {
    const eventIndex = Math.floor(this.random() * this.map.events.length);
    const event = this.map.events[eventIndex];
    this.decision = { kind: 'chance', index: this.current.position, eventIndex };
    this.phase = 'decision';
    this.message = tileName + ' · ' + event.title + '，请选择投资方式。';
    this.log(this.message);
    this.cue('flip');
    this.say(this.current, 'chance');
    this.stage('chance', { event: { title: event.title, choice: true }, tileName });
  }

  startWheel(tile = this.tiles[this.current.position]) {
    if (this.phase !== 'moving' || this.remaining || tile.type !== 'vacation') return false;
    this.decision = { kind: 'vacation', index: this.current.position, eventIndex: null };
    this.phase = 'decision';
    this.message = tile.name + ' · 安排你的日程。';
    return true;
  }

  decisionOptions() {
    if (this.phase !== 'decision' || !this.decision) return [];
    if (this.decision.kind === 'vacation') {
      const stake = Math.round(this.tiles[this.decision.index].amount / 3);
      return [
        { id: 'rest', title: '休整充能', hint: '领取完整度假补贴，充能 +2，冷却减 1，驱散自身凶神。' },
        { id: 'wheel', title: '押注幸运盘', hint: '领取度假补贴，支付 ' + this.money(stake) + ' 后争取轮盘大奖。', cost: stake },
        { id: 'market', title: '黑市补给', hint: '放弃现金补贴，从限定道具池免费抽一张；满手换 28 点券。' },
      ];
    }
    const event = this.map.events[this.decision.eventIndex];
    const pointReward = event.points ? Math.ceil(event.points * .7) * (this.market.chancePoints ?? 1) : 0;
    const safeCash = Math.min(50, Math.round((event.cash ?? 105) / 3));
    const stake = event.jail ? 50 : Math.max(25, Math.round(safeCash * .9));
    const jackpot = (event.cash ?? 120) + 30 + (this.season === 'boom' ? 35 : 0);
    return [
      { id: 'safe', title: '稳健签约', hint: '立即领取 ' + (pointReward ? pointReward + ' 点券' : this.money(safeCash)) + '。', pointReward, cash: safeCash },
      { id: 'risk', title: '联合押注', hint: '投入 ' + this.money(stake) + '，55% 机会收回 ' + this.money(jackpot) + '；未中仅损失本金。', cost: stake, jackpot },
    ];
  }

  chooseDecision(id) {
    const option = this.decisionOptions().find(item => item.id === id);
    const seat = this.current;
    if (!option || seat.cash < (option.cost ?? 0)) return false;
    const { kind, index, eventIndex } = this.decision;
    const tile = this.tiles[index];
    this.decision = null;
    if (kind === 'vacation') {
      if (id === 'wheel') {
        this.changeCash(seat, -option.cost, tile.name + '幸运盘押注');
        this.phase = 'moving';
        return super.startWheel(tile);
      }
      if (id === 'market') {
        const pool = ['remote', 'upgrade', 'exorcise', 'boost'];
        const card = seat.hand.length < this.handLimit() ? pool[Math.floor(this.random() * pool.length)] : null;
        if (card) seat.hand.push(card);
        else seat.points += 28;
        this.cue('card');
        this.end(seat.name + '在' + tile.name + '黑市补给，获得' + (card ? CARDS[card].name : ' 28 点券') + '。');
      } else {
        this.credit(tile.amount, '休整补贴', 'vacation', false);
        seat.charge = Math.min(SKILLS[seat.characterId].charge, seat.charge + 2);
        seat.cooldown = Math.max(0, seat.cooldown - 1);
        if (SPIRITS[seat.spirit?.id]?.luck === 'bad') this.releaseSpirit(seat, '休整驱散凶神');
        this.end(seat.name + '完成休整，技能充能 +2，冷却减少 1。');
      }
      return true;
    }
    const event = this.map.events[eventIndex];
    if (id === 'safe') {
      if (option.pointReward) {
        seat.points += option.pointReward;
        this.end(event.title + ' · ' + seat.name + '稳健签约，获得 ' + option.pointReward + ' 点券。');
      } else this.credit(option.cash, event.title + ' · 稳健签约');
    } else {
      this.changeCash(seat, -option.cost, event.title + ' · 押注本金');
      if (this.random() < .55) this.credit(option.jackpot, event.title + ' · 押注中奖');
      else this.end(event.title + ' · 押注落空，损失 ' + this.money(option.cost) + '。');
    }
    return true;
  }

  aiChooseDecision() {
    const options = this.decisionOptions();
    const seat = this.current;
    if (this.decision.kind === 'chance') {
      const [safe, risk] = options;
      return this.chooseDecision(seat.cash - risk.cost > cashBuffer(this, seat) && risk.jackpot * .55 - risk.cost > (safe.pointReward ?? 0) * 1.5 + safe.cash ? 'risk' : 'safe');
    }
    const canWager = seat.cash - options[1].cost >= cashBuffer(this, seat);
    const skilled = SKILLS[seat.characterId];
    const canUseRest = seat.cooldown === 1 && seat.charge + 2 >= skilled.charge
      || seat.charge === 1 && !seat.cooldown && this.ownedBy(seat.id).length >= 2;
    if (SPIRITS[seat.spirit?.id]?.luck === 'bad' || canUseRest || !canWager) return this.chooseDecision('rest');
    if (seat.points < 25 && seat.hand.length < this.handLimit() && !seat.hand.includes('remote')) return this.chooseDecision('market');
    return this.chooseDecision('wheel');
  }

  charge(amount, creditor, reason) {
    if (amount <= 0) { this.end(reason + ' · 本次免付。'); return; }
    super.charge(amount, creditor, reason);
    if (this.debt) this.debt.listed ??= [];
  }

  listingPrice(tile) { return Math.max(10, Math.ceil(saleProceeds(tile) * 1.06 / 5) * 5); }

  startDistress(index) {
    const tile = this.tiles[index];
    if (this.phase !== 'debt' || !this.canSell(tile) || this.debt.listed.includes(index)) return false;
    this.debt.listed.push(index);
    const startPrice = this.listingPrice(tile);
    const bidders = Array.from({ length: this.players.length - 1 }, (_, i) => (this.active + i + 1) % this.players.length)
      .filter(id => !this.players[id].bankrupt && this.players[id].cash >= startPrice && this.players[id].spirit?.id !== 'misfortune');
    if (!bidders.length) {
      this.log(tile.name + '急售无人可出价，可向银行清算。');
      this.message = this.logs[0].text;
      return true;
    }
    this.auction = { kind: 'distress', index, passerId: this.active, bidders, turnId: bidders[0], leaderId: null,
      currentBid: 0, startPrice, step: auctionStep(tile), pricingSeason: this.season };
    this.phase = 'auction';
    this.message = tile.name + '急售法拍，现有建筑随地转让。';
    this.log(this.message);
    return true;
  }

  canBid(id, amount) {
    if (!super.canBid(id, amount)) return false;
    if (this.auction.kind !== 'distress') return true;
    const tile = this.tiles[this.auction.index];
    return amount < rebuildCost(tile, houseCost, landmarkCost);
  }

  settleAuction() {
    if (this.auction?.kind !== 'distress') return super.settleAuction();
    const sale = this.auction, tile = this.tiles[sale.index];
    const won = sale.bidders.length === 1 && sale.leaderId === sale.bidders[0];
    if (!won && sale.bidders.length) return false;
    if (won) {
      const winner = this.players[sale.leaderId];
      const reason = tile.name + '急售接盘';
      this.changeCash(winner, -sale.currentBid, reason, '法拍买入');
      this.changeCash(this.current, sale.currentBid, reason, '法拍回款');
      tile.owner = winner.id;
      winner.stats.auctionsWon += 1;
      this.announceMonopoly(tile, winner);
      this.cue('gavel');
      this.log(winner.name + '以 ' + this.money(sale.currentBid) + ' 接管' + tile.name + '和现有建筑。');
    } else this.log(tile.name + '急售流拍，仍可通过银行清算。');
    this.auction = null;
    this.phase = 'debt';
    this.settleDebt();
    return true;
  }

  eliminate() {
    const id = this.active;
    this.passes = this.passes.filter(pass => pass.owner !== id && pass.holder !== id);
    return super.eliminate();
  }

  aiRaiseCash() {
    if (this.phase !== 'debt') return;
    const gap = this.debt.amount - this.current.cash;
    const assets = this.ownedBy(this.active).sort((a, b) => this.listedRent(a.tile) - this.listedRent(b.tile));
    const bridge = assets.find(({ tile }) => this.canMortgage(tile) && collateral(tile) >= gap);
    if (bridge) { this.mortgage(bridge.index); return; }
    const listing = assets.find(({ index, tile }) => this.canSell(tile) && !this.debt.listed.includes(index));
    if (listing && this.startDistress(listing.index)) return;
    return super.aiRaiseCash();
  }

  aiAuctionMax(player, tile) {
    if (this.auction?.kind !== 'distress') return Math.min(super.aiAuctionMax(player, tile), Math.max(0, player.cash - cashBuffer(this, player)));
    const full = this.regionMultiplier(tile, player.id) > 1;
    const build = rebuildCost(tile, houseCost, landmarkCost);
    return Math.floor(Math.min(player.cash - cashBuffer(this, player), build * (full ? .97 : .85)));
  }

  aiAuctionBid(id) {
    if (this.phase !== 'auction' || this.auction.turnId !== id) return false;
    const sale = this.auction, seat = this.players[id], tile = this.tiles[sale.index];
    const min = this.minAuctionBid();
    const max = this.aiAuctionMax(seat, tile);
    const head = this.standings()[0].player;
    const press = sale.leaderId === head.id && sale.currentBid < head.cash / 2
      && min + sale.step >= head.cash * .5 && this.canBid(id, min + sale.step)
      && min + sale.step <= max * .98;
    if (press) return this.placeBid(id, min + sale.step);
    const better = this.routeForecast(seat).some(row => row.chance >= .10 && this.tiles[row.index].type === 'property'
      && this.tiles[row.index].owner === null && this.tiles[row.index].baseRent > tile.baseRent * 1.3);
    if (min > max * (better ? .87 : 1) || !this.canBid(id, min)) return this.passBid(id);
    const completes = this.regionMultiplier(tile, id) > 1;
    return this.placeBid(id, completes && min + sale.step <= max * .86 && this.canBid(id, min + sale.step) ? min + sale.step : min);
  }
}
