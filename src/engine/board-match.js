import { MAX_HOUSES, MAX_ROUNDS, MAX_CONSECUTIVE_ROLLS, START_POINTS, PASS_POINTS, HAND_LIMIT, ROAD_RANGE, BOMB_STEPS, SPIRIT_TURNS, SPIRIT_LIMIT, SPIRITS, spiritAfter, CARDS, LANDMARKS, MAPS, CHARACTERS, CHARACTER_IDS, seatReserves, rate, houseCost, landmarkCost, seizeCost, auctionStart, auctionStep, collateral, redemptionCost, saleProceeds, baseRent, MATURE_RENT_TIERS, SEASONS, seasonForRound, WHEEL_PRIZES, newStats, newMatchId } from "../data/rules.js";

export class BoardMatch {
  constructor(aiCount = 3, random = Math.random, mapId = 'tidebay', spiritRandom = Math.random, characterId = CHARACTER_IDS[0]) {
    if (!Object.hasOwn(MAPS, mapId)) throw new RangeError('未知地图');
    this.mapId = mapId;
    this.map = MAPS[mapId];
    this.matchId = newMatchId();
    this.random = random;
    this.spiritRandom = spiritRandom;
    this.tiles = this.map.tiles.map((tile) => tile.type === 'property'
      ? { ...tile, owner: null, houses: 0, mortgaged: false, landmark: null, boost: 0, specialty: null }
      : { ...tile });
    this.startIndex = this.tiles.findIndex((tile) => tile.type === 'start');
    this.jailIndex = this.tiles.findIndex((tile) => tile.type === 'jail');
    this.regions = new Map(Object.entries(this.map.districts).map(([id, district]) => [id, {
      ...district,
      lots: this.tiles.filter((tile) => tile.district === id),
      entry: this.tiles.findIndex((tile) => tile.district === id && tile.name === district.arrival),
    }]));
    if (!Object.hasOwn(CHARACTERS, characterId)) throw new RangeError('未知角色');
    this.players = [characterId, ...CHARACTER_IDS.filter((id) => id !== characterId)].slice(0, aiCount + 1).map((roleId, id) => ({
      name: CHARACTERS[roleId].name, character: CHARACTERS[roleId], characterId: roleId, id, reserve: seatReserves[id],
      position: this.startIndex, cash: this.map.startingCash, skip: 0, frozen: 0, reverse: false, bankrupt: false,
      points: START_POINTS, hand: [], remoteRoll: null, bombSteps: 0, spirit: null, highestRent: 0, elimination: 0, stats: newStats(),
    }));
    this.road = new Map();
    this.spirits = new Map();
    this.spiritReturns = [];
    this.spiritNotices = [];
    this.speech = [];
    this.audioCues = [];
    this.stageEvents = [];
    this.cashEvents = [];
    this.bill = null;
    this.eliminated = 0;
    this.finishReason = null;
    this.active = 0;
    this.round = 1;
    this.season = seasonForRound(this.round);
    this.dice = null;
    this.bonusPending = false;
    this.remaining = 0;
    this.offer = null;
    this.auction = null;
    this.wheel = null;
    this.transport = null;
    this.debt = null;
    this.winner = null;
    this.logs = [];
    this.log(`对局开始。每人持有 ${this.money(this.map.startingCash)} 和 ${START_POINTS} 点券。`);
    this.fillSpirits(SPIRIT_LIMIT);
    this.openTurn();
  }

  get current() { return this.players[this.active]; }

  get market() { return SEASONS[this.season]; }

  payout(amount, kind) { return Math.round(amount * (this.market[kind] ?? 1)); }

  get passPoints() { return PASS_POINTS + (this.market.passPoints ?? 0); }

  pricingFactor(kind, season = this.season) { return SEASONS[season][kind === 'buy' ? 'buy' : 'build'] ?? 1; }

  money(amount) { return `${this.map.currency}${amount.toLocaleString('en-US')}`; }

  changeCash(player, amount, reason, label = reason) {
    if (!amount) return;
    player.cash += amount;
    const event = { playerId: player.id, amount, reason, label };
    this.cashEvents.push(event);
    if (this.cashEvents.length > 16) this.cashEvents.shift();
    if (player.id === this.active) this.bill = event;
  }

  cue(sound) {
    this.audioCues.push(sound);
    if (this.audioCues.length > 16) this.audioCues.shift();
  }

  stage(kind, detail = {}) {
    this.stageEvents.push({ kind, ...detail });
    if (this.stageEvents.length > 16) this.stageEvents.shift();
  }

  standings() {
    return this.players.map((player) => ({ player, total: this.netWorth(player), lands: this.ownedBy(player.id).length }))
      .sort((a, b) => Number(a.player.bankrupt) - Number(b.player.bankrupt)
        || (a.player.bankrupt && b.player.bankrupt ? b.player.elimination - a.player.elimination : 0)
        || b.total - a.total || b.player.cash - a.player.cash || b.lands - a.lands || a.player.id - b.player.id);
  }

  finishGame(reason) {
    this.finishReason = reason;
    this.winner = this.standings()[0].player;
    this.phase = 'over';
    this.message = `${this.winner.name}赢得了对局！${reason === 'limit' ? ` 第 ${MAX_ROUNDS} 轮后按净资产结算。` : ''}`;
    this.log(this.message);
    this.cue('victory');
  }

  propertyCost(kind, tile, player = this.current, season = this.season) {
    const cost = kind === 'buy' ? tile.price : kind === 'landmark' ? landmarkCost(tile) : houseCost(tile);
    return Math.ceil(rate(cost, player.character.propertyRate) * this.pricingFactor(kind, season) - 1e-9);
  }

  cardCost(id, player = this.current) { return rate(CARDS[id].cost, player.character.cardRate); }

  handLimit(player = this.current) { return player.character.handCapacity ?? HAND_LIMIT; }

  penalty(amount, reason) {
    this.say(this.current, 'tax');
    this.charge(rate(amount, this.current.character.penaltyRate), null, reason);
  }

  say(player, event) {
    const text = player.character.lines[event];
    if (!text) return;
    this.speech.push({ playerId: player.id, text });
    if (this.speech.length > 12) this.speech.shift();
  }

  regionMultiplier(tile, ownerId = tile.owner) {
    if (!this.map.monopoly || ownerId === null) return 1;
    const { lots } = this.regions.get(tile.district);
    return lots.every((lot) => !lot.mortgaged && (lot === tile || lot.owner === ownerId)) ? this.map.monopoly : 1;
  }

  announceMonopoly(tile, player) {
    if (this.regionMultiplier(tile) <= 1) return;
    this.log(`${player.name}集齐${this.regions.get(tile.district).name}，连片租金 ×${this.map.monopoly}。`);
    this.say(player, 'monopoly');
    this.cue('monopoly');
  }

  showBuild(player, index = player.position) {
    this.stage('build', { index });
    this.say(player, 'build');
    this.cue('build');
  }

  rentFactors(tile, ownerId = tile.owner, landmark = tile.landmark, houses = tile.houses) {
    const factors = [];
    const monopoly = this.regionMultiplier(tile, ownerId);
    if (monopoly > 1) factors.push(['连片', monopoly]);
    const site = LANDMARKS[landmark];
    if (site?.rent) factors.push([site.name, site.rent]);
    const { lots } = this.regions.get(tile.district);
    if (ownerId !== null && lots.some((lot) => lot === tile
      ? landmark === 'resort' && !tile.mortgaged
      : lot.owner === ownerId && lot.landmark === 'resort' && !lot.mortgaged)) {
      factors.push(['酒店街区', LANDMARKS.resort.aura]);
    }
    if (tile.boost) factors.push(['旺铺', 2]);
    if (this.market.developedRent && (houses > 0 || landmark)) factors.push(['旺季', this.market.developedRent]);
    if (this.market.rent) factors.push([this.market.short, this.market.rent]);
    if (houses === MAX_HOUSES) {
      const maturity = MATURE_RENT_TIERS.findLast(([round]) => this.round >= round);
      if (maturity) factors.push(['成熟地段', maturity[1]]);
    }
    return factors;
  }

  rent(tile, houses = tile.houses, potential = false, ownerId = tile.owner, landmark = tile.landmark) {
    if (tile.mortgaged && !potential) return 0;
    const multiplier = this.rentFactors(tile, ownerId, landmark, houses).reduce((total, [, factor]) => total * factor, 1);
    return Math.ceil(baseRent(tile, houses) * multiplier - 1e-9);
  }

  listedRent(tile, houses = tile.houses, potential = false, ownerId = tile.owner, landmark = tile.landmark) {
    const owner = this.players[ownerId];
    return rate(this.rent(tile, houses, potential, ownerId, landmark), owner?.character.rentRate) * (owner?.spirit?.id === 'wealth' ? 2 : 1);
  }

  ownedBy(playerId) {
    return this.tiles.flatMap((tile, index) => tile.owner === playerId ? [{ tile, index }] : []);
  }

  redemptionQuote(tile) { return redemptionCost(tile); }

  netWorth(player) {
    const equity = this.ownedBy(player.id).reduce((total, { tile }) => total + tile.price
      + tile.houses * houseCost(tile) + (tile.landmark ? landmarkCost(tile) : 0) - (tile.mortgaged ? this.redemptionQuote(tile) : 0), 0);
    return player.cash + equity;
  }

  log(text) {
    this.logs.unshift({ round: this.round, text });
    if (this.logs.length > 120) this.logs.pop();
  }

  spiritNotice(id, index, text, badge) {
    this.log(text);
    this.spiritNotices.push({ index, badge, tone: SPIRITS[id].luck });
    if (this.spiritNotices.length > 20) this.spiritNotices.shift();
  }

  spiritTileFree(index) {
    return !['start', 'jail', 'arrest'].includes(this.tiles[index].type) && !this.road.has(index) && !this.spirits.has(index)
      && !this.players.some((player) => !player.bankrupt && player.position === index);
  }

  spawnSpirit(id, from = -1) {
    const free = this.tiles.flatMap((_, index) => index !== from && this.spiritTileFree(index) ? [index] : []);
    if (!free.length) return null;
    const old = [...this.spirits].find(([, existing]) => existing === id);
    if (old) this.spirits.delete(old[0]);
    if (this.spirits.size === SPIRIT_LIMIT) this.spirits.delete(this.spirits.keys().next().value);
    const index = free[Math.floor(this.spiritRandom() * free.length)];
    this.spirits.set(index, id);
    return index;
  }

  fillSpirits(target) {
    const occupied = [...this.spirits.values()];
    const pool = Object.keys(SPIRITS).filter((id) => !occupied.includes(id));
    while (this.spirits.size < target && pool.length) {
      const waiting = pool.filter((id) => !this.spiritReturns.some((entry) => entry.id === id));
      const fresh = waiting.filter((id) => !this.players.some((player) => player.spirit?.id === id));
      const choices = fresh.length ? fresh : waiting.length ? waiting : pool;
      const id = choices[Math.floor(this.spiritRandom() * choices.length)];
      pool.splice(pool.indexOf(id), 1);
      if (this.spawnSpirit(id) === null) break;
    }
  }

  refreshSpirits(newRound) {
    for (let i = 0; this.spiritReturns.length && i < 2; i += 1) {
      const { id, from } = this.spiritReturns[0];
      const index = this.spawnSpirit(id, from);
      if (index === null) break;
      this.spiritReturns.shift();
      this.log(`${SPIRITS[id].name}转世降临${this.tiles[index].name}。`);
    }
    this.fillSpirits(SPIRIT_LIMIT);
    if (!newRound) return;
    const moves = [...this.spirits].flatMap(([from, id]) => [-1, 1].flatMap((direction) => {
      const to = (from + direction + this.tiles.length) % this.tiles.length;
      return this.spiritTileFree(to) ? [{ from, to, id }] : [];
    }));
    if (moves.length) {
      const { from, to, id } = moves[Math.floor(this.spiritRandom() * moves.length)];
      this.spirits.delete(from);
      this.spirits.set(to, id);
    }
  }

  touchSpirit(index) {
    const id = this.spirits.get(index);
    if (!id) return;
    this.spirits.delete(index);
    const player = this.current;
    const old = player.spirit?.id;
    const next = spiritAfter(old, id);
    const turns = id === 'earth' ? player.character.earthTurns ?? SPIRIT_TURNS : SPIRIT_TURNS;
    player.spirit = next ? { id: next, turns } : null;
    if (!next) {
      this.spiritReturns.push({ id: old, from: index }, { id, from: index });
      this.spiritNotice(old, index, `${player.name}身上的${SPIRITS[old].name}与${SPIRITS[id].name}相遇，吉凶抵消，双双离体。`, '吉凶相抵');
    } else {
      if (old && old !== id) this.spiritReturns.push({ id: old, from: index });
      const replaced = old && old !== id ? `，接替${SPIRITS[old].name}` : '';
      this.spiritNotice(id, index, `${SPIRITS[id].name}在${this.tiles[index].name}附身${player.name}${replaced}，剩 ${turns} 个回合。`, `${SPIRITS[id].name}附身`);
      this.say(player, 'spirit');
      this.cue('spirit');
    }
    this.fillSpirits(SPIRIT_LIMIT - 1);
  }

  releaseSpirit(player, reason) {
    const { id } = player.spirit;
    player.spirit = null;
    this.spiritReturns.unshift({ id, from: player.position });
    this.spiritNotice(id, player.position, `${player.name}${reason}，${SPIRITS[id].name}化作金光离体。`, '金光离体');
  }

  openTurn() {
    this.dice = null;
    this.bonusPending = false;
    this.rerollsUsed = 0;
    this.prepareRoll();
  }

  prepareRoll() {
    this.phase = 'ready';
    this.message = this.active === 0 ? '掷两颗骰子，沿棋盘顺时针前进。' : `${this.current.name} 正在准备掷骰。`;
    if (this.current.frozen > 0) {
      this.current.frozen -= 1;
      this.end(`${this.current.name}原地被冰冻，本回合跳过。`);
      return;
    }
    if (this.current.skip > 0) {
      this.current.skip -= 1;
      this.end(`${this.current.name}在拘留所停留，本回合跳过。`);
    }
  }

  canReroll() {
    return this.rerollsUsed < MAX_CONSECUTIVE_ROLLS && !this.current.skip && !this.current.frozen && !this.current.bankrupt;
  }

  queueReroll() {
    if (!this.canReroll()) return false;
    this.bonusPending = true;
    return true;
  }

  beginRoll() {
    if (this.phase !== 'ready' && this.phase !== 'bonus') return false;
    const extra = this.phase === 'bonus';
    if (extra) {
      if (!this.canReroll()) {
        this.end('本回合连掷已结束。');
        return false;
      }
      this.rerollsUsed += 1;
    }
    const remoteRoll = extra ? null : this.current.remoteRoll;
    this.dice = remoteRoll === null ? Array.from({ length: 2 }, () => 1 + Math.floor(this.random() * 6)) : [remoteRoll];
    this.current.remoteRoll = null;
    const matching = this.dice.length === 2 && this.dice[0] === this.dice[1];
    this.bonusPending = false;
    if (matching && this.current.character.doubleRoll) this.queueReroll();
    this.remaining = this.dice.reduce((total, value) => total + value, 0);
    this.phase = 'moving';
    const result = `${this.current.name}${extra ? '连掷得到' : remoteRoll === null ? '掷出' : '遥控骰子指定'} ${this.remaining} 点。`;
    const talent = this.bonusPending ? ` 触发双倍弹射，结算后第 ${this.rerollsUsed + 1} 次连掷。` : '';
    this.message = `${result}${talent}`;
    this.log(this.message);
    this.cue('dice');
    this.stage('dice', { values: [...this.dice] });
    if (matching) this.say(this.current, 'double');
    return true;
  }

  walkIndex(index, steps, reverse = this.current.reverse) {
    const size = this.tiles.length;
    return (index + (reverse ? -steps : steps) + size) % size;
  }

  step() {
    if (this.phase !== 'moving' || this.remaining === 0) return;
    const player = this.current;
    player.position = this.walkIndex(player.position, 1);
    this.remaining -= 1;
    const tile = this.tiles[player.position];
    this.touchSpirit(player.position);
    if (tile.type === 'start') {
      const points = this.passPoints;
      player.points += points;
      if (player.spirit?.id === 'poverty') {
        this.spiritNotice('poverty', player.position, `${player.name}经过${tile.name}，穷神挡住工资，获得 ${points} 点券。`, '穷神挡薪');
      } else {
        const income = this.payout(tile.amount, 'wage');
        this.changeCash(player, income, '到达起点', '领取起点工资');
        this.cue('cash');
        this.log(`${player.name}经过${tile.name}，领取 ${this.money(income)} 和 ${points} 点券。`);
      }
    }
    const blast = this.onRoadStep(player.position);
    if (blast) return blast;
    if (this.remaining === 0) this.onRoadLanding(player.position);
    if (tile.type === 'hub' && player.cash >= this.map.fare) {
      this.transport = { from: player.position, fare: this.map.fare };
      this.phase = 'transport';
      this.message = `${player.name}${this.remaining ? '经过' : '抵达'}${tile.name}，可购票换乘。`;
      this.log(this.message);
    }
  }

  land() {
    if (this.phase !== 'moving' || this.remaining) return;
    const player = this.current;
    const tile = this.tiles[player.position];
    this.touchSpirit(player.position);
    this.onRoadLanding(player.position);
    player.reverse = false;
    if (tile.type === 'chance') {
      this.drawEvent(tile.name);
      return;
    }
    this.log(`${player.name}到达${tile.name}。`);
    switch (tile.type) {
      case 'property': this.visitProperty(tile); break;
      case 'tax': this.penalty(tile.amount, tile.name); break;
      case 'arrest': this.detain(); break;
      case 'vacation': this.startWheel(tile); break;
      case 'jail': this.end(`${player.name}到拘留所探访，照常进行下一回合。`, false); break;
      case 'start': this.end(`${player.name}到达${tile.name}，${player.spirit?.id === 'poverty' ? '因穷神未领取工资。' : '已领取过站工资。'}`, false); break;
      case 'hub': this.end(`${player.name}在${tile.name}结束走步。`, false); break;
      case 'shop': {
        const extra = this.market.shopPoints ?? 0;
        player.points += extra;
        this.phase = 'shop';
        this.message = `${player.name}进入${tile.name}，可用点券选购手牌。`;
        if (extra) {
          this.message += ` 商路整顿额外获得 ${extra} 点券。`;
          this.log(this.message);
        }
        break;
      }
    }
  }

  onRoadStep(index) {
    const player = this.current;
    const tile = this.tiles[index];
    if (player.bombSteps > 0 && --player.bombSteps === 0) {
      const damaged = tile.type === 'property' && tile.houses > 0 && !tile.landmark;
      if (damaged) tile.houses -= 1;
      this.log(`${player.name}的定时炸弹在${tile.name}爆炸${damaged ? '，该地少了 1 栋房' : tile.landmark ? '，商业地标结构稳固' : ''}。`);
      this.cue('bomb');
      this.remaining = 0;
      this.detain();
      this.message = `${player.name}在${tile.name}遇到爆炸，被送往拘留所。`;
      return { blast: index };
    }
    if (this.road.get(index)?.type === 'barrier') {
      this.road.delete(index);
      this.remaining = 0;
      this.log(`${player.name}被${tile.name}的路障拦下，强制停在这里。`);
    }
    return null;
  }

  onRoadLanding(index) {
    if (this.road.get(index)?.type !== 'bomb' || this.current.bombSteps > 0) return;
    this.road.delete(index);
    this.current.bombSteps = BOMB_STEPS;
    this.log(`${this.current.name}在${this.tiles[index].name}拾到炸弹，再走 ${BOMB_STEPS} 格就会爆炸。`);
  }

  canBuyCard(id) {
    return this.phase === 'shop' && Object.hasOwn(CARDS, id) && this.current.hand.length < this.handLimit() && this.current.points >= this.cardCost(id);
  }

  buyCard(id) {
    if (!this.canBuyCard(id)) return false;
    const { name } = CARDS[id];
    const cost = this.cardCost(id);
    this.current.points -= cost;
    this.current.hand.push(id);
    this.log(`${this.current.name}花 ${cost} 点券购入${name}。`);
    this.cue('card');
    return true;
  }

  finishShop() {
    if (this.phase === 'shop') this.end(`${this.current.name}结束购物。`);
  }

  spendCard(id) {
    if (this.current.spirit?.id === 'misfortune') return false;
    const index = this.current.hand.indexOf(id);
    if (index < 0) return false;
    this.current.hand.splice(index, 1);
    this.current.stats.cardsPlayed += 1;
    return true;
  }

  cardTargets(id) {
    if (this.phase !== 'ready' || !this.current.hand.includes(id)) return [];
    return this.legalCardTargets(id);
  }

  legalCardTargets(id) {
    const player = this.current;
    const misfortune = player.spirit?.id === 'misfortune';
    if (misfortune) return id === 'exorcise' ? [player.id] : [];
    if (id === 'remote') return player.remoteRoll === null ? [1, 2, 3, 4, 5, 6] : [];
    if (id === 'barrier' || id === 'bomb') {
      return Array.from({ length: ROAD_RANGE }, (_, i) => this.walkIndex(player.position, i + 1))
        .filter((index) => !this.road.has(index));
    }
    if (['freeze', 'exorcise', 'uturn', 'equalize'].includes(id)) {
      return this.players.filter((seat) => {
        if (seat.bankrupt) return false;
        const own = seat === player;
        switch (id) {
          case 'freeze': return !own && !seat.skip && !seat.frozen;
          case 'exorcise': return SPIRITS[seat.spirit?.id]?.luck === (own ? 'bad' : 'good');
          case 'uturn': return !seat.reverse;
          case 'equalize': return !own && seat.cash - player.cash >= 2;
        }
      }).map((seat) => seat.id);
    }
    return this.tiles.flatMap((tile, index) => {
      if (tile.type !== 'property' || tile.owner === null) return [];
      const own = tile.owner === player.id;
      const valid = id === 'demolish' ? !own && tile.houses > 0 && !tile.landmark
        : id === 'seize' ? !own && !tile.mortgaged && !tile.landmark && !tile.houses && player.cash >= seizeCost(tile)
        : id === 'upgrade' ? own && !tile.mortgaged && !tile.landmark && tile.houses < MAX_HOUSES
        : id === 'boost' && own && !tile.mortgaged && !tile.boost;
      return valid ? [index] : [];
    });
  }

  useCard(id, target) {
    if (!this.cardTargets(id).includes(target)) return false;
    // Validated targets include the one exception to 衰神's card block: self-exorcism.
    this.current.hand.splice(this.current.hand.indexOf(id), 1);
    this.current.stats.cardsPlayed += 1;
    const player = this.current;
    const tile = this.tiles[target];
    const seat = this.players[target];
    const name = CARDS[id].name;
    let detail;
    let speech = 'card';
    switch (id) {
      case 'remote':
        player.remoteRoll = target;
        detail = `本回合指定 ${target} 点`;
        break;
      case 'demolish':
        tile.houses -= 1;
        detail = `拆除${tile.name}的 1 栋房`;
        break;
      case 'barrier':
      case 'bomb':
        this.road.set(target, { type: id, owner: this.active });
        detail = `放置于${tile.name}`;
        break;
      case 'upgrade':
        tile.houses += 1;
        this.showBuild(player, target);
        speech = 'build';
        detail = `免费加建${tile.name}，现有 ${tile.houses} 栋房`;
        break;
      case 'seize': {
        const previous = this.players[tile.owner];
        const cost = seizeCost(tile);
        this.changeCash(player, -cost, name, `向${previous.name}支付过户款`);
        this.changeCash(previous, cost, name, `收到${player.name}的过户款`);
        Object.assign(tile, { owner: player.id, boost: 0 });
        this.say(previous, 'debt');
        speech = 'seize';
        this.announceMonopoly(tile, player);
        detail = `以 ${this.money(cost)} 从${previous.name}接管${tile.name}`;
        break;
      }
      case 'freeze':
        seat.frozen = 1;
        this.cue('freeze');
        speech = 'freeze';
        detail = `${seat.name}原地冰冻一回合`;
        break;
      case 'exorcise': {
        const spirit = SPIRITS[seat.spirit.id];
        this.releaseSpirit(seat, '被驱神卡命中');
        detail = `驱散${seat.name}身上的${spirit.name}`;
        break;
      }
      case 'boost':
        tile.boost = 3;
        detail = `${tile.name}租金翻倍，持续 3 个自己的回合`;
        break;
      case 'uturn':
        seat.reverse = true;
        detail = `${seat.name}下次走步逆时针`;
        break;
      case 'equalize': {
        const gain = Math.ceil((seat.cash - player.cash) / 2);
        this.changeCash(seat, -gain, name, `与${player.name}平分现金`);
        this.changeCash(player, gain, name, `与${seat.name}平分现金`);
        detail = `与${seat.name}平分现金，净得 ${this.money(gain)}`;
        break;
      }
    }
    this.message = `${player.name}使用${name}，${detail}。`;
    this.log(this.message);
    if (id !== 'upgrade') this.say(player, speech);
    this.cue('card');
    return true;
  }

  forecastWalk(steps, reverse = this.current.reverse, seat = this.current, road = null) {
    let index = seat.position;
    let spirit = seat.spirit?.id ?? null;
    let score = 0;
    let income = 0;
    for (let walked = 1; walked <= steps; walked += 1) {
      index = this.walkIndex(index, 1, reverse);
      const incoming = this.spirits.get(index);
      if (incoming) {
        const next = spiritAfter(spirit, incoming);
        score += (SPIRITS[next]?.value ?? 0) - (SPIRITS[spirit]?.value ?? 0);
        spirit = next;
      }
      if (index === this.startIndex) {
        if (spirit !== 'poverty') income += this.payout(this.tiles[index].amount, 'wage');
        income += (this.market.passPoints ?? 0) * .7;
      }
      if (seat.bombSteps === walked) return { index, blast: true, spirit, spiritScore: score, income };
      if ((road?.index === index ? road.type : this.road.get(index)?.type) === 'barrier') break;
    }
    return { index, blast: false, spirit, spiritScore: score, income };
  }

  aiRollScore(steps, reverse = this.current.reverse, seat = this.current) {
    const { index, blast, spirit, spiritScore, income } = this.forecastWalk(steps, reverse, seat);
    const tile = this.tiles[index];
    if (blast || tile.type === 'arrest') return spiritScore - 300;
    const due = this.enemyRentAt(index, spirit, seat.id);
    const protectedRent = due >= this.map.protectionRent && spirit !== 'misfortune' && seat.hand.includes('guard');
    let score = income - (protectedRent ? 82 : due);
    if (spirit === 'earth' && tile.type === 'property' && tile.owner !== null && tile.owner !== seat.id) score += 80;
    if (spirit === 'fortune' && tile.owner === seat.id && tile.houses < MAX_HOUSES) score += 64;
    if (tile.type === 'tax') score -= rate(tile.amount, seat.character.penaltyRate);
    if (tile.type === 'shop' && seat.points >= this.cardCost('remote', seat) && seat.hand.length < this.handLimit(seat)) score += 87;
    if (tile.type === 'property' && tile.owner === null && spirit !== 'misfortune' && seat.cash >= this.propertyCost('buy', tile, seat) + seat.reserve) score += 33;
    if (tile.landmark === 'resort' && tile.owner === seat.id && !tile.mortgaged) score += rate(tile.price, LANDMARKS.resort.dividend);
    if (tile.type === 'vacation') score += this.payout(tile.amount, 'vacation') + 47;
    if (tile.type === 'shop') score += (this.market.shopPoints ?? 0) * .8;
    if (tile.type === 'chance') score += ((this.market.chancePoints ?? 1) - 1) * 16;
    if (this.road.get(index)?.type === 'bomb') score -= 125;
    return score + spiritScore;
  }

  walkValue(reverse, seat = this.current) {
    const score = (steps) => this.aiRollScore(steps, reverse, seat);
    if (seat.remoteRoll !== null) return score(seat.remoteRoll);
    let total = 0;
    for (let steps = 2; steps <= 12; steps += 1) total += (6 - Math.abs(7 - steps)) * score(steps);
    return total / 36;
  }

  tacticalValue(id, target) {
    const player = this.current;
    if (['freeze', 'exorcise', 'uturn', 'equalize'].includes(id)) {
      const seat = this.players[target];
      if (id === 'equalize') return (seat.cash - player.cash) * .5;
      if (id === 'exorcise') return Math.abs(SPIRITS[seat.spirit.id].value) * (seat === player ? 1.2 : .75);
      if (id === 'uturn') {
        const flip = this.walkValue(true, seat) - this.walkValue(false, seat);
        return seat === player ? flip : -flip * .75;
      }
      const assets = this.ownedBy(seat.id);
      const leverage = assets.reduce((max, { tile }) => Math.max(max, this.listedRent(tile)), 0);
      return 14 + leverage * .12 + Math.min(seat.cash, 1500) * .022 + (seat.spirit?.id === 'earth' ? 38 : 0);
    }
    const tile = this.tiles[target];
    switch (id) {
      case 'upgrade': return this.listedRent(tile, tile.houses + 1) - this.listedRent(tile) + (tile.houses === 2 ? 28 : 0);
      case 'boost': return this.listedRent(tile) * .58;
      case 'seize': {
        if (player.cash - seizeCost(tile) < player.reserve + 45) return 0;
        const region = this.regions.get(tile.district);
        const completes = this.regionMultiplier(tile, player.id) > 1;
        const blocks = this.regionMultiplier(tile) > 1 || region.lots.filter((lot) => lot.owner === tile.owner).length >= region.lots.length - 1;
        return this.listedRent(tile, 0, false, player.id) * .6 + (completes ? 140 : 0) + (blocks ? 55 : 0) - tile.price * .085;
      }
      default: return 0;
    }
  }

  bestTactic(id, targets) {
    return targets.map((target) => ({ target, score: this.tacticalValue(id, target) }))
      .sort((a, b) => b.score - a.score || a.target - b.target)[0];
  }

  aiPrepareCards() {
    const thresholds = { exorcise: 30, equalize: 36, seize: 40, upgrade: 24, boost: 43, freeze: 45, uturn: 20 };
    for (const [id, threshold] of Object.entries(thresholds)) {
      const tactic = this.bestTactic(id, this.cardTargets(id));
      if (tactic?.score >= threshold) this.useCard(id, tactic.target);
    }
    const building = this.cardTargets('demolish').filter((index) => !this.tiles[index].mortgaged)
      .sort((a, b) => this.listedRent(this.tiles[b]) - this.listedRent(this.tiles[a]))[0];
    if (building !== undefined && this.listedRent(this.tiles[building]) >= 125) this.useCard('demolish', building);
    const choices = this.cardTargets('remote').map((steps) => ({ steps, score: this.aiRollScore(steps) }));
    choices.sort((a, b) => b.score - a.score || b.steps - a.steps);
    if (choices[0]?.score >= this.walkValue(this.current.reverse) + 48) this.useCard('remote', choices[0].steps);
    const targets = this.players.filter((player) => !player.bankrupt && player.id !== this.active);
    for (const card of ['barrier', 'bomb']) {
      const placement = this.cardTargets(card).find((index) => {
        const ahead = this.distanceAhead(this.current, index);
        const remote = this.current.remoteRoll;
        const acceptable = remote !== null ? ahead > remote
          : card === 'barrier' ? ahead >= 5 && this.aiRollScore(ahead) >= 30 : ahead >= 7;
        return acceptable && targets.some((player) => {
          const distance = this.distanceAhead(player, index);
          return distance >= 3 && distance <= 7;
        });
      });
      if (placement !== undefined) { this.useCard(card, placement); break; }
    }
  }

  distanceAhead(player, index) {
    const delta = index - player.position;
    return ((player.reverse ? -delta : delta) + this.tiles.length) % this.tiles.length;
  }

  aiShop() {
    const tacticIds = ['exorcise', 'upgrade', 'seize', 'freeze', 'boost', 'equalize', 'uturn'];
    const supply = {
      remote: 43, barrier: 21, bomb: 25,
      demolish: this.legalCardTargets('demolish').length ? 49 : 8,
      guard: this.tiles.some((_, index) => this.enemyRentAt(index) >= this.map.protectionRent) ? 61 : 14,
    };
    for (const id of tacticIds) {
      const best = this.bestTactic(id, this.legalCardTargets(id));
      const base = { exorcise: 18, upgrade: 15, seize: 9, freeze: 12, boost: 8, equalize: 9, uturn: 24 }[id];
      supply[id] = base + Math.min(155, Math.max(0, best?.score ?? 0)) * .76;
    }
    if (this.market.reserve && this.legalCardTargets('equalize').length) supply.equalize += 20;
    const priorities = Object.keys(CARDS).sort((a, b) => supply[b] - supply[a]);
    const maxPurchases = this.market.shopPoints ? 3 : 2;
    for (let purchases = 0; purchases < maxPurchases; purchases += 1) {
      const id = priorities.find((card) => !this.current.hand.includes(card) && this.canBuyCard(card));
      if (id === undefined) break;
      this.buyCard(id);
    }
    this.finishShop();
  }

  skipTransport() {
    if (this.phase !== 'transport') return;
    const hub = this.tiles[this.transport.from];
    this.log(`${this.current.name}在${hub.name}放弃换乘。`);
    this.transport = null;
    this.phase = 'moving';
    this.message = `${this.current.name}继续走步。`;
  }

  buyTicket(regionId) {
    if (this.phase !== 'transport') return null;
    const { from, fare } = this.transport;
    const region = this.regions.get(regionId);
    if (!region || region.entry < 0 || this.current.cash < fare) return null;
    const to = region.entry;
    const hub = this.tiles[from];
    this.changeCash(this.current, -fare, `${hub.vehicle}票`, `购买${hub.vehicle}票`);
    this.current.position = to;
    this.remaining = 0;
    this.transport = null;
    this.phase = 'moving';
    this.message = `${this.current.name}花费 ${this.money(fare)} 乘${hub.vehicle}前往${region.name}。`;
    this.log(`${this.message} 目的地为${this.tiles[to].name}。`);
    return { from, to, icon: hub.icon };
  }

  enemyRentAt(index, spirit = this.current.spirit?.id ?? null, playerId = this.active) {
    const tile = this.tiles[index % this.tiles.length];
    if (tile.type !== 'property' || tile.owner === null || tile.owner === playerId || spirit === 'wealth' || spirit === 'earth') return 0;
    return this.listedRent(tile) * (spirit === 'poverty' ? 2 : 1);
  }

  forecastArrival(index) {
    const spirit = this.current.spirit?.id ?? null;
    const incoming = this.spirits.get(index);
    return incoming ? spiritAfter(spirit, incoming) : spirit;
  }

  aheadRisk(index) {
    let risk = 0;
    for (let steps = 1; steps <= 7; steps += 1) {
      risk = Math.max(risk, this.enemyRentAt(this.walkIndex(index, steps)) * (steps <= 4 ? .65 : .43));
    }
    return risk;
  }

  aiRoute() {
    if (this.phase !== 'transport') return null;
    const { from, fare } = this.transport;
    const onward = this.forecastWalk(this.remaining);
    const danger = Math.max(this.enemyRentAt(onward.index, onward.spirit), this.aheadRisk(from), onward.blast ? 225 : 0) - onward.spiritScore;
    const cashAfterFare = this.current.cash - fare;
    if (cashAfterFare < 0 || (danger < this.current.cash && cashAfterFare < Math.min(95, this.current.reserve / 2))) return null;
    let destination = null;
    let best = danger - fare - 25;
    for (const [id, region] of this.regions) {
      if (region.entry < 0) continue;
      const spirit = this.forecastArrival(region.entry);
      const arrivalRent = this.enemyRentAt(region.entry, spirit);
      const affinity = (SPIRITS[spirit]?.value ?? 0) - (SPIRITS[this.current.spirit?.id]?.value ?? 0);
      const risk = arrivalRent + .3 * this.aheadRisk(region.entry) - affinity;
      if (arrivalRent <= cashAfterFare && risk < best) {
        best = risk;
        destination = id;
      }
    }
    return destination;
  }

  visitProperty(tile) {
    const player = this.current;
    const spirit = player.spirit?.id;
    const index = player.position;
    if (tile.owner === null) {
      if (spirit === 'misfortune') {
        const message = `衰神阻止${player.name}买入${tile.name}。`;
        this.spiritNotice(spirit, index, message, '买地失败');
        this.end(message, false);
      } else this.presentOffer('buy', tile);
    } else if (tile.owner === this.active && spirit === 'fortune' && tile.houses < MAX_HOUSES) {
      const increase = Math.min(2, MAX_HOUSES - tile.houses);
      tile.houses += increase;
      this.showBuild(player);
      const message = `福神为${player.name}的${tile.name}免费升 ${increase} 级，现有 ${tile.houses} 栋房。`;
      this.spiritNotice(spirit, index, message, `福神升 ${increase} 级`);
      this.end(message, false);
    } else if (tile.owner !== this.active && spirit === 'earth') {
      const previous = this.players[tile.owner];
      const developed = tile.houses > 0;
      if (developed) tile.houses = 1;
      Object.assign(tile, { owner: this.active, landmark: null, boost: 0, specialty: null });
      const state = developed ? '，房屋降为 1 栋小木屋' : '，空地免费接管';
      const message = `土地公把${previous.name}的${tile.name}过户给${player.name}${state}${tile.mortgaged ? '，抵押状态一并转移' : ''}。`;
      this.spiritNotice(spirit, index, message, developed ? '接管 · 小木屋' : '免费接管空地');
      this.say(player, 'claim');
      this.announceMonopoly(tile, player);
      this.end(message, false);
    } else if (tile.owner === this.active && !tile.mortgaged && tile.houses < MAX_HOUSES) {
      this.presentOffer('build', tile);
    } else if (tile.mortgaged) {
      this.end(`${tile.name}已抵押，本次免租。`);
    } else if (tile.owner === this.active) {
      if (!tile.landmark) this.presentOffer('landmark', tile);
      else this.visitLandmark(tile, player);
    } else if (spirit === 'wealth') {
      const message = `财神替${player.name}免除${tile.name}租金 ${this.money(this.listedRent(tile))}。`;
      this.spiritNotice(spirit, index, message, '财神免租');
      this.end(message, false);
    } else {
      const due = this.enemyRentAt(index);
      if (due >= this.map.protectionRent && this.spendCard('guard')) {
        this.say(player, 'card');
        this.cue('card');
        this.end(`${this.current.name}触发免罪金牌，免除${tile.name}租金 ${this.money(due)}。`);
      } else this.charge(due, tile.owner, `${tile.name}租金`);
    }
  }

  visitLandmark(tile, player) {
    const site = LANDMARKS[tile.landmark];
    if (site.dividend) {
      const dividend = rate(tile.price, site.dividend);
      this.changeCash(player, dividend, site.name, '领取酒店营业分红');
      this.cue('cash');
      this.end(`${player.name}从${tile.name}的${site.name}领取 ${this.money(dividend)} 分红。`);
    } else if (site.visitPoints) {
      player.points += site.visitPoints;
      this.cue('cash');
      this.end(`${player.name}到访${site.name}，领取 ${site.visitPoints} 点券。`);
    } else this.end(`${player.name}巡视${tile.name}的${site.name}。`);
  }

  presentOffer(kind, tile) {
    const cost = this.propertyCost(kind, tile);
    this.offer = { kind, tile, cost, pricingSeason: this.season, ...(kind === 'landmark' ? { choice: 'mall' } : {}) };
    this.phase = 'offer';
    const word = kind === 'buy' ? '购买' : kind === 'landmark' ? '建造商业地标' : '加建一栋房屋';
    this.message = `${tile.name}可${word}，费用 ${this.money(cost)}。`;
  }

  chooseLandmark(id) {
    if (this.phase !== 'offer' || this.offer?.kind !== 'landmark' || typeof id !== 'string' || !Object.hasOwn(LANDMARKS, id)) return false;
    this.offer.choice = id;
    return true;
  }

  decide(accept) {
    if (this.phase !== 'offer') return;
    const { kind, tile, cost, choice } = this.offer;
    const player = this.current;
    if (accept && player.cash < cost) return;
    this.offer = null;
    if (!accept) {
      if (kind === 'buy') this.startAuction(tile, player.id);
      else this.end(`${player.name}放弃${kind === 'landmark' ? '建造商业地标' : '加建'}${tile.name}。`);
      return;
    }
    const action = { buy: '购买地产', build: '加建房屋', landmark: '建造商业地标' }[kind];
    this.changeCash(player, -cost, tile.name + action, action);
    if (kind === 'buy') {
      tile.owner = this.active;
      this.say(player, 'buy');
      this.cue('buy');
      this.announceMonopoly(tile, player);
      const bonus = this.regionMultiplier(tile) > 1 ? ` 集齐${this.regions.get(tile.district).name}，启用连片租金。` : '';
      this.end(`${player.name}以 ${this.money(cost)} 购入${tile.name}。${bonus}`);
    } else if (kind === 'landmark') {
      tile.landmark = choice;
      player.stats.landmarksBuilt += 1;
      this.stage('build', { index: player.position });
      this.say(player, 'landmark');
      this.cue('landmark');
      this.end(`${player.name}在${tile.name}建成${LANDMARKS[choice].name}，投资 ${this.money(cost)}。`);
    } else {
      tile.houses += 1;
      this.showBuild(player);
      this.end(`${player.name}花费 ${this.money(cost)} 加建${tile.name}，租金升至 ${this.money(this.listedRent(tile))}。`);
    }
  }

  startAuction(tile, passerId) {
    if (this.phase !== 'offer' || this.active !== passerId || this.tiles[this.current.position] !== tile
      || tile.type !== 'property' || tile.owner !== null || this.current.spirit?.id === 'misfortune') return;
    this.offer = null;
    const startPrice = auctionStart(tile, this.season);
    const step = auctionStep(tile);
    const bidders = Array.from({ length: this.players.length - 1 }, (_, i) => (passerId + i + 1) % this.players.length)
      .filter((id) => {
        const seat = this.players[id];
        return !seat.bankrupt && seat.spirit?.id !== 'misfortune' && seat.cash >= startPrice;
      });
    this.log(`${this.players[passerId].name}放弃购买${tile.name}。`);
    if (!bidders.length) { this.end(`无人具备起拍条件，${tile.name}流拍。`); return; }
    this.auction = { index: this.tiles.indexOf(tile), passerId, bidders, turnId: bidders[0], leaderId: null, currentBid: 0, startPrice, step, pricingSeason: this.season };
    this.phase = 'auction';
    this.message = `${tile.name}快拍，${this.money(startPrice)} 起拍。原弃购者不得出价。`;
    this.log(this.message);
  }

  minAuctionBid() {
    const sale = this.auction;
    return sale ? (sale.leaderId === null ? sale.startPrice : sale.currentBid + sale.step) : 0;
  }

  canBid(playerId, amount) {
    const sale = this.auction;
    if (this.phase !== 'auction' || sale.turnId !== playerId || playerId === sale.passerId
      || playerId === sale.leaderId || !sale.bidders.includes(playerId)) return false;
    const player = this.players[playerId];
    const min = this.minAuctionBid();
    return !player.bankrupt && player.spirit?.id !== 'misfortune' && player.cash >= amount
      && (amount === min || amount === min + sale.step);
  }

  placeBid(playerId, amount) {
    if (!this.canBid(playerId, amount)) return false;
    const sale = this.auction;
    sale.leaderId = playerId;
    sale.currentBid = amount;
    this.message = `${this.players[playerId].name}出价 ${this.money(amount)}。`;
    this.log(this.message);
    this.cue('bid');
    this.advanceAuction(playerId);
    return true;
  }

  passBid(playerId) {
    const sale = this.auction;
    if (this.phase !== 'auction' || sale.turnId !== playerId || playerId === sale.leaderId
      || !sale.bidders.includes(playerId)) return false;
    sale.bidders = sale.bidders.filter((id) => id !== playerId);
    this.message = `${this.players[playerId].name}放弃竞拍。`;
    this.log(this.message);
    this.advanceAuction(playerId);
    return true;
  }

  advanceAuction(from) {
    if (this.settleAuction()) return;
    const sale = this.auction;
    for (let offset = 1; offset <= this.players.length; offset += 1) {
      const id = (from + offset) % this.players.length;
      if (id !== sale.leaderId && sale.bidders.includes(id)) { sale.turnId = id; return; }
    }
  }

  settleAuction() {
    const sale = this.auction;
    if (this.phase !== 'auction') return false;
    const tile = this.tiles[sale.index];
    if (!sale.bidders.length && sale.leaderId === null) {
      this.auction = null;
      this.end(`无人出价，${tile.name}流拍。`);
      return true;
    }
    if (sale.bidders.length !== 1 || sale.leaderId !== sale.bidders[0]) return false;
    const winner = this.players[sale.leaderId];
    this.changeCash(winner, -sale.currentBid, `${tile.name}快拍`, '快拍落槌成交');
    this.bill = this.cashEvents.at(-1);
    tile.owner = winner.id;
    winner.stats.auctionsWon += 1;
    this.announceMonopoly(tile, winner);
    this.say(winner, 'auctionWin');
    this.cue('gavel');
    this.auction = null;
    this.end(`快拍落槌！${winner.name}以 ${this.money(sale.currentBid)} 拍下${tile.name}。`);
    return true;
  }

  aiAuctionMax(player, tile) {
    const completes = this.regionMultiplier(tile, player.id) > 1;
    const revenue = this.listedRent(tile, 0, false, player.id);
    const budget = player.cash - player.reserve - (this.market.reserve ?? 0);
    const value = tile.price * (this.market.auction ?? 1);
    return Math.max(0, Math.floor(Math.min(budget, value * (completes ? 1.28 : .86) + revenue * (completes ? .9 : .56))));
  }

  aiAuctionBid(playerId) {
    if (this.phase !== 'auction' || this.auction.turnId !== playerId) return false;
    const sale = this.auction;
    const player = this.players[playerId];
    const tile = this.tiles[sale.index];
    const min = this.minAuctionBid();
    const max = this.aiAuctionMax(player, tile);
    if (min > max || !this.canBid(playerId, min)) return this.passBid(playerId);
    const higher = min + sale.step;
    const rivals = sale.bidders.filter((id) => id !== playerId && this.players[id].cash >= higher);
    const raise = (rivals.length >= 2 || this.regionMultiplier(tile, playerId) > 1) && higher <= max * .9;
    return this.placeBid(playerId, raise ? higher : min);
  }

  startWheel(tile = this.tiles[this.current.position]) {
    if (this.phase !== 'moving' || this.remaining || tile.type !== 'vacation' || tile !== this.tiles[this.current.position]) return false;
    const subsidy = this.credit(tile.amount, '度假补贴', 'vacation', false);
    const sector = Math.floor(this.random() * WHEEL_PRIZES.length);
    const deck = Object.keys(CARDS);
    const card = sector === 2 ? deck[Math.floor(this.random() * deck.length)] : null;
    this.wheel = { tileIndex: this.current.position, playerId: this.active, sector, card, spinning: false };
    this.phase = 'wheel';
    this.message = `${this.current.name}已领取 ${this.money(subsidy)} 度假补贴，可以转动幸运盘。`;
    this.log(this.message);
    return true;
  }

  beginWheelSpin() {
    if (this.phase !== 'wheel' || this.wheel.spinning) return false;
    this.wheel.spinning = true;
    this.cue('wheel');
    return true;
  }

  resolveWheel() {
    if (this.phase !== 'wheel' || !this.wheel.spinning) return false;
    const { sector, card } = this.wheel;
    const player = this.current;
    const prize = WHEEL_PRIZES[sector];
    let detail;
    let cash = 0;
    switch (sector) {
      case 0:
        cash = prize.cash;
        player.stats.wheelWins += 1;
        this.cue('jackpot');
        break;
      case 1:
        player.points += prize.points;
        this.cue('cash');
        detail = `获得 ${prize.points} 点券`;
        break;
      case 2:
        if (player.hand.length < this.handLimit()) {
          player.hand.push(card);
          detail = `免费获得${CARDS[card].name}`;
          this.cue('card');
        } else {
          player.points += prize.fullHandPoints;
          this.cue('cash');
          detail = `手牌已满，折算为 ${prize.fullHandPoints} 点券`;
        }
        break;
      case 3: {
        const target = this.ownedBy(player.id).filter(({ tile }) => !tile.mortgaged && !tile.landmark && tile.houses < MAX_HOUSES)
          .sort((a, b) => a.tile.houses - b.tile.houses || a.index - b.index)[0];
        if (target) {
          target.tile.houses += 1;
          this.showBuild(player, target.index);
          detail = `为${target.tile.name}免费加建 1 栋房`;
        } else cash = prize.fallbackCash;
        break;
      }
      case 4:
        cash = Math.max(prize.minimumCash, this.ownedBy(player.id).length * prize.perProperty);
        break;
      case 5:
        detail = '今日平安 · 下次再战';
        this.cue('ui');
        break;
    }
    if (cash) {
      this.changeCash(player, cash, prize.name, `幸运盘 · ${prize.name}`);
      if (sector !== 0) this.cue('cash');
      detail = `获得 ${this.money(cash)}`;
    }
    this.wheel = null;
    this.stage('wheelResult', { sector, detail });
    this.end(`${player.name}抽中「${prize.name}」，${detail}。`);
    return true;
  }

  drawEvent(tileName) {
    const { events } = this.map;
    const event = events[Math.floor(this.random() * events.length)];
    this.cue('flip');
    this.say(this.current, 'chance');
    this.stage('chance', { event, tileName });
    this.log(`${this.current.name}在${tileName}抽到「${event.title}」。`);
    if (event.points) {
      const points = event.points * (this.market.chancePoints ?? 1);
      this.current.points += points;
      this.end(`${this.current.name}获得 ${points} 点券。`);
    } else if (event.cash > 0) this.credit(event.cash, event.title);
    else if (event.jail) this.detain();
    else if (event.rest) this.end(`${this.current.name}停留在${tileName}，现金不变。`);
    else {
      this.remaining = event.move;
      this.message = `${this.current.name}抽到「${event.title}」，前进 ${event.move} 格。`;
      this.log(this.message);
    }
  }

  detain() {
    this.current.position = this.jailIndex;
    this.current.skip = 1;
    this.current.reverse = false;
    this.say(this.current, 'jail');
    this.cue('jail');
    this.stage('jail', { index: this.jailIndex, name: this.current.name });
    this.end(`${this.current.name}被送往拘留所，跳过下一回合。`);
  }

  credit(amount, reason, kind = 'event', finish = true) {
    const value = this.payout(amount, kind);
    this.changeCash(this.current, value, reason, `领取${reason}`);
    this.cue('cash');
    if (finish) this.end(`${this.current.name}获得${reason} ${this.money(value)}。`);
    return value;
  }

  receiveRent(creditor, amount, reason) {
    if (creditor === null || amount === 0) return;
    const owner = this.players[creditor];
    this.changeCash(owner, amount, reason, `收到${this.current.name}的租金`);
    owner.highestRent = Math.max(owner.highestRent, amount);
    owner.stats.rentsCollected += amount;
    const tile = this.tiles[this.current.position];
    if (tile.owner === creditor && tile.landmark === 'guild' && !tile.mortgaged) {
      owner.points += LANDMARKS.guild.rentPoints;
      this.log(`${owner.name}的${tile.name}商会总部收到 ${LANDMARKS.guild.rentPoints} 点券回扣。`);
    }
    if (amount >= this.map.protectionRent) this.say(owner, 'rent');
    this.cue('cash');
  }

  charge(amount, creditor, reason) {
    this.debt = { amount, creditor, reason };
    this.phase = 'debt';
    this.settleDebt();
  }

  settleDebt() {
    if (this.phase !== 'debt') return;
    const player = this.current;
    const { amount, creditor, reason } = this.debt;
    const payee = this.players[creditor]?.name;
    const label = payee ? `向${payee}支付租金` : `缴纳${reason}`;
    if (player.cash >= amount) {
      this.changeCash(player, -amount, reason, label);
      this.receiveRent(creditor, amount, reason);
      if (creditor === null || amount >= this.map.protectionRent) {
        this.stage('payment', { index: player.position, creditor, amount });
      }
      if (player.cash <= 75 && !this.debt.warned) this.say(player, 'debt');
      const recipient = payee ? `向${payee}` : '';
      const receipt = `${player.name}${recipient}支付${reason} ${this.money(amount)}。`;
      this.debt = null;
      this.end(receipt);
      return;
    }
    if (!this.debt.warned) {
      this.say(player, 'debt');
      this.debt.warned = true;
    }
    if (!this.ownedBy(player.id).some(({ tile }) => this.canMortgage(tile) || this.canSell(tile))) {
      this.eliminate();
      return;
    }
    this.message = `${player.name}需支付${reason} ${this.money(amount)}，还差 ${this.money(amount - player.cash)}。`;
  }

  canManage(playerId) {
    return this.active === playerId && !this.current.bankrupt && ['ready', 'offer', 'debt', 'end'].includes(this.phase);
  }

  canMortgage(tile) {
    return tile?.type === 'property' && this.canManage(tile.owner) && !tile.mortgaged && this.offer?.tile !== tile;
  }

  mortgage(index) {
    const tile = this.tiles[index];
    if (!this.canMortgage(tile)) return;
    tile.mortgaged = true;
    const value = collateral(tile);
    this.changeCash(this.current, value, `抵押${tile.name}`, '抵押获得现金');
    this.log(`${this.current.name}抵押${tile.name}，筹得 ${this.money(value)}。`);
    if (this.phase === 'debt') this.settleDebt();
  }

  redeem(index) {
    const tile = this.tiles[index];
    if (!tile?.mortgaged || !this.canManage(tile.owner) || this.phase === 'debt') return;
    const cost = this.redemptionQuote(tile);
    if (this.current.cash < cost) return;
    this.changeCash(this.current, -cost, `赎回${tile.name}`, '赎回地产');
    tile.mortgaged = false;
    this.announceMonopoly(tile, this.current);
    this.log(`${this.current.name}花费 ${this.money(cost)} 赎回${tile.name}。`);
  }

  canSell(tile) {
    return tile?.type === 'property' && this.canManage(tile.owner) && this.offer?.tile !== tile && saleProceeds(tile) > 0;
  }

  sell(index) {
    const tile = this.tiles[index];
    if (!this.canSell(tile)) return;
    const proceeds = saleProceeds(tile);
    this.changeCash(this.current, proceeds, `出售${tile.name}`, '出售获得现金');
    this.log(`${this.current.name}向银行出售${tile.name}，净得 ${this.money(proceeds)}。`);
    Object.assign(tile, { owner: null, houses: 0, mortgaged: false, landmark: null, boost: 0, specialty: null });
    if (this.phase === 'debt') this.settleDebt();
  }

  aiRaiseCash() {
    if (this.phase !== 'debt') return;
    const assets = this.ownedBy(this.active).sort((a, b) => this.listedRent(a.tile) - this.listedRent(b.tile));
    const gap = this.debt.amount - this.current.cash;
    const single = assets.find(({ tile }) => this.canMortgage(tile) && collateral(tile) >= gap);
    if (single) { this.mortgage(single.index); return; }
    const sale = assets.find(({ tile }) => this.canSell(tile) && saleProceeds(tile) >= gap);
    if (sale) { this.sell(sale.index); return; }
    for (const { index, tile } of assets) {
      if (this.phase !== 'debt') return;
      if (this.canMortgage(tile)) this.mortgage(index);
      else this.sell(index);
    }
    for (const { index } of assets) {
      if (this.phase !== 'debt') return;
      this.sell(index);
    }
  }

  eliminate() {
    const player = this.current;
    const { creditor, reason, amount } = this.debt;
    const paid = player.cash;
    this.changeCash(player, -paid, reason, '清算支付');
    this.receiveRent(creditor, paid, reason);
    this.log(`${player.name}仅支付 ${this.money(paid)}，无法结清${reason} ${this.money(amount)}，破产出局。`);
    player.bankrupt = true;
    player.elimination = ++this.eliminated;
    this.cue('bankrupt');
    this.bonusPending = false;
    player.hand.length = 0;
    player.bombSteps = 0;
    player.frozen = 0;
    player.reverse = false;
    if (player.spirit) this.releaseSpirit(player, '破产');
    for (const { tile } of this.ownedBy(player.id)) {
      Object.assign(tile, { owner: null, houses: 0, mortgaged: false, landmark: null, boost: 0, specialty: null });
    }
    this.debt = null;
    if (this.players.length - this.eliminated === 1) {
      this.finishGame('last');
    } else {
      this.end(`${player.name}破产出局，名下地产收回银行。`, false);
    }
  }

  end(message, writeLog = true) {
    if (!this.canReroll()) this.bonusPending = false;
    this.phase = this.bonusPending ? 'bonus' : 'end';
    this.message = this.bonusPending ? `${message} 即将连掷。` : message;
    if (writeLog) this.log(message);
  }

  advance() {
    if (this.phase !== 'end') return;
    for (const { tile } of this.ownedBy(this.active)) if (tile.boost > 0) tile.boost -= 1;
    if (this.current.spirit && this.current.spirit.turns > 0) {
      this.current.spirit.turns -= 1;
      if (this.current.spirit.turns === 0) this.releaseSpirit(this.current, '的附体期满');
    }
    const previousRound = this.round;
    let next = this.active;
    let wrapped = false;
    do {
      next = (next + 1) % this.players.length;
      wrapped ||= next === 0;
    } while (this.players[next].bankrupt);
    if (wrapped && this.round === MAX_ROUNDS) { this.finishGame('limit'); return; }
    this.active = next;
    if (wrapped) {
      this.round += 1;
      const nextSeason = seasonForRound(this.round);
      if (nextSeason !== this.season) {
        this.season = nextSeason;
        this.log(`第 ${this.round} 轮市场风潮 · ${this.market.name}。${this.market.hint}`);
        this.stage('season', { name: this.market.name, icon: this.market.icon });
        this.cue('season');
      }
    }
    this.refreshSpirits(this.round !== previousRound);
    this.openTurn();
  }

  aiChooseLandmark() {
    const { tile } = this.offer;
    const player = this.current;
    const { lots } = this.regions.get(tile.district);
    const network = lots.filter((lot) => lot.owner === player.id && !lot.mortgaged);
    const rent = this.listedRent(tile);
    const mallGain = this.listedRent(tile, MAX_HOUSES, false, player.id, 'mall') - rent;
    const midgame = this.round > 6;
    const hasHotel = network.some((lot) => lot.landmark === 'resort');
    const auraRate = LANDMARKS.resort.aura - 1;
    const dividend = rate(tile.price, LANDMARKS.resort.dividend);
    const resortGain = this.listedRent(tile, MAX_HOUSES, false, player.id, 'resort') - rent;
    const nearbyRent = network.reduce((sum, lot) => sum + (lot === tile && midgame ? 0 : this.listedRent(lot)), 0);
    const auraGain = hasHotel ? 0 : nearbyRent * auraRate;
    const hotelScore = midgame
      ? (resortGain + auraGain) * .91 + dividend * 1.7
        + (hasHotel ? 0 : Math.max(0, network.length - 1) * 32) + (player.character.propertyRate ? 28 : 0)
      : dividend * .48 + auraGain * .67 + (player.character.propertyRate ? 32 : 0);
    const scores = {
      mall: mallGain * .8 + (player.character.rentRate ? 30 : 0),
      resort: hotelScore,
      guild: LANDMARKS.guild.visitPoints * (player.points < 95 ? 1.3 : .85)
        + rent * .17 + (player.character.cardRate < 100 ? 120 : 17) + (player.character.doubleRoll ? 65 : 0)
        + (midgame ? LANDMARKS.guild.rentPoints * 2 : 0),
    };
    return Object.keys(scores).sort((a, b) => scores[b] - scores[a])[0];
  }

  aiInvest() {
    const { kind, tile, cost } = this.offer;
    const assets = this.ownedBy(this.active).length;
    const reserve = this.current.reserve + Math.min(assets, 4) * 22 + (this.market.reserve ?? 0);
    const midgame = this.round > 6;
    const developmentReserve = kind === 'landmark' ? (midgame ? 76 : 125)
      : kind === 'build' ? (midgame ? 34 + tile.houses * 15 : 70 + tile.houses * 20) : 0;
    const required = reserve + developmentReserve;
    return this.current.cash - cost >= required;
  }

  aiRedeem() {
    for (const { tile, index } of this.ownedBy(this.active)) {
      if (tile.mortgaged && this.current.cash - this.redemptionQuote(tile) >= this.current.reserve + 230) {
        this.redeem(index);
      }
    }
  }
}
