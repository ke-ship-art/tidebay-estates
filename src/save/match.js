import { MAX_HOUSES, MAX_ROUNDS, MAX_CONSECUTIVE_ROLLS, BOMB_STEPS, SPIRIT_TURNS, SPIRIT_LIMIT, SPIRITS, CARDS, LANDMARKS, MAPS, CHARACTERS, auctionStart, auctionStep, seasonForRound, WHEEL_PRIZES, STAT_KEYS } from "../data/rules.js";
import { SKILLS, SPECIALTIES, rebuildCost } from "../data/strategy.js";
import { houseCost, landmarkCost } from "../data/rules.js";
import { TidebayGame } from "../engine/game.js";

export const MATCH_KEY = 'tidebay.match.v1';
export const RECORDS_KEY = 'tidebay.records.v1';
export const validMatchId = (id) => typeof id === 'string' && /^[a-z0-9-]{8,64}$/.test(id);
const resumablePhases = new Set(['ready', 'moving', 'offer', 'auction', 'wheel', 'debt', 'transport', 'shop', 'bonus', 'end', 'deal', 'decision']);
export const inRange = (number, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(number) && number >= min && number <= max;

export function matchSnapshot(match, autoEnd) {
  const { mapId, matchId, season, round, active, phase, message, dice, remaining, bonusPending, rerollsUsed, transport, debt, bill } = match;
  return {
    version: 4, decision: match.decision, negotiation: match.negotiation, mutedDeals: [...match.mutedDeals], passes: match.passes.map(pass => ({ ...pass })), mapId, matchId, season, round, active, phase, message, dice, remaining, bonusPending, rerollsUsed, transport, debt, bill, autoEnd,
    wheel: match.wheel ? { ...match.wheel } : null,
    auction: match.auction ? { ...match.auction, bidders: [...match.auction.bidders] } : null,
    offer: match.offer ? { kind: match.offer.kind, index: match.tiles.indexOf(match.offer.tile), cost: match.offer.cost, choice: match.offer.choice ?? null, pricingSeason: match.offer.pricingSeason } : null,
    tiles: match.tiles.map(({ type, owner, houses, mortgaged, landmark, boost, specialty }) => type === 'property' ? { owner, houses, mortgaged, landmark, boost, specialty } : null),
    players: match.players.map(({ characterId, position, cash, points, skip, frozen, reverse, bankrupt, hand, remoteRoll, bombSteps, spirit, highestRent, elimination, stats, charge, cooldown, dash, dealRound, levyRound }) => ({
      characterId, position, cash, points, skip, frozen, reverse, bankrupt, hand, remoteRoll, bombSteps, spirit, highestRent, elimination, stats: { ...stats }, charge, cooldown, dash, dealRound, levyRound,
    })),
    road: [...match.road], spirits: [...match.spirits], spiritReturns: match.spiritReturns, logs: match.logs,
  };
}

export function restoreSnapshot(data) {
  const legacy = data?.version === 1;
  const advanced = data?.version === 4;
  const hasMarket = advanced || data?.version === 3;
  const distressed = advanced && data.phase === "auction" && data.auction?.kind === "distress";
  if (!data || ![1, 2, 3, 4].includes(data.version) || typeof data.mapId !== 'string' || !Object.hasOwn(MAPS, data.mapId) || !resumablePhases.has(data.phase)
    || (!advanced && ["deal", "decision"].includes(data.phase))
    || (advanced && data.auction?.kind !== undefined && !distressed)
    || (advanced && data.phase !== "debt" && !distressed && data.debt !== null)
    || (advanced && data.phase !== "offer" && data.offer !== null)
    || (advanced && data.phase !== "transport" && data.transport !== null)
    || (legacy ? data.phase === 'auction' : data.phase !== 'auction' && data.auction !== null)
    || (hasMarket ? !validMatchId(data.matchId) || (data.phase !== 'wheel' && data.wheel !== null) : data.phase === 'wheel')
    || !Array.isArray(data.players) || !inRange(data.players.length, 3, 4) || !Object.hasOwn(CHARACTERS, data.players[0]?.characterId)
    || !inRange(data.round, 1, MAX_ROUNDS) || !inRange(data.active, 0, data.players.length - 1)
    || !inRange(data.remaining, 0, 12) || !inRange(data.rerollsUsed, 0, MAX_CONSECUTIVE_ROLLS)
    || typeof data.bonusPending !== 'boolean' || (data.bonusPending && data.rerollsUsed === MAX_CONSECUTIVE_ROLLS)
    || typeof data.message !== 'string' || typeof data.autoEnd !== 'boolean') return null;

  const match = new TidebayGame(data.players.length - 1, Math.random, data.mapId, Math.random, data.players[0].characterId);
  const season = seasonForRound(data.round);
  if (hasMarket && data.season !== season) return null;
  match.season = season;
  if (hasMarket) match.matchId = data.matchId;
  // Quotes from pre-market saves retain their original price until that offer or auction ends.
  const quoteSeason = (quote) => hasMarket ? quote?.pricingSeason : 'calm';
  const validQuote = (priceSeason) => priceSeason === season || priceSeason === 'calm';
  const isTile = (index) => inRange(index, 0, match.tiles.length - 1);
  const isPlayer = (index) => inRange(index, 0, match.players.length - 1);
  const eliminated = new Set();
  for (const [id, row] of data.players.entries()) {
    const player = match.players[id];
    const frozen = legacy ? 0 : row?.frozen;
    const reverse = legacy ? false : row?.reverse;
    if (!inRange(frozen, 0, 1) || typeof reverse !== 'boolean' || (row?.bankrupt && (frozen || reverse))) return null;
    if (!row || row.characterId !== player.characterId || !isTile(row.position) || !inRange(row.cash, 0) || !inRange(row.points, 0)
      || !inRange(row.skip, 0, 1) || typeof row.bankrupt !== 'boolean' || !inRange(row.bombSteps, 0, BOMB_STEPS)
      || !inRange(row.highestRent, 0) || !inRange(row.elimination, 0, match.players.length - 1)
      || row.bankrupt !== (row.elimination > 0) || (row.bankrupt && (row.cash || row.bombSteps || row.spirit !== null))
      || !Array.isArray(row.hand) || row.hand.length > match.handLimit(player) || row.hand.some((card) => !Object.hasOwn(CARDS, card))
      || (row.remoteRoll !== null && !inRange(row.remoteRoll, 1, 6))) return null;
    if (row.spirit !== null) {
      const spirit = row.spirit;
      if (!spirit || !Object.hasOwn(SPIRITS, spirit.id)
        || !inRange(spirit.turns, 1, spirit.id === 'earth' ? player.character.earthTurns ?? SPIRIT_TURNS : SPIRIT_TURNS)) return null;
      player.spirit = { id: spirit.id, turns: spirit.turns };
    }
    if (row.elimination) {
      if (eliminated.has(row.elimination)) return null;
      eliminated.add(row.elimination);
    }
    if (hasMarket) {
      if (!row.stats || typeof row.stats !== 'object' || Array.isArray(row.stats)
        || Object.keys(row.stats).length !== STAT_KEYS.length || STAT_KEYS.some((key) => !inRange(row.stats[key], 0))) return null;
      player.stats = Object.fromEntries(STAT_KEYS.map((key) => [key, row.stats[key]]));
    }
    if (advanced) {
      const skill = SKILLS[player.characterId];
      const { charge, cooldown, dash, dealRound, levyRound } = row;
      if (!inRange(charge, 0, skill.charge) || !inRange(cooldown, 0, skill.cooldown) || typeof dash !== "boolean"
        || (dash && (player.characterId !== "courier" || row.remoteRoll === null || row.bankrupt))
        || !inRange(dealRound, 0, data.round) || !inRange(levyRound, 0, data.round)) return null;
      Object.assign(player, { charge, cooldown, dash, dealRound, levyRound });
    }
    const { position, cash, points, skip, bankrupt, remoteRoll, bombSteps, highestRent, elimination } = row;
    Object.assign(player, { position, cash, points, skip, frozen, reverse, bankrupt, remoteRoll, bombSteps, highestRent, elimination, hand: [...row.hand] });
  }
  if (eliminated.size >= match.players.length - 1 || [...eliminated].some((place) => place > eliminated.size)) return null;
  match.eliminated = eliminated.size;

  if (!Array.isArray(data.tiles) || data.tiles.length !== match.tiles.length) return null;
  for (const [index, tile] of match.tiles.entries()) {
    const row = data.tiles[index];
    if (tile.type !== 'property') { if (row !== null) return null; continue; }
    const landmark = legacy ? null : row?.landmark;
    const boost = legacy ? 0 : row?.boost;
    if (!inRange(boost, 0, 3) || (landmark !== null && (typeof landmark !== 'string' || !Object.hasOwn(LANDMARKS, landmark) || row?.houses !== MAX_HOUSES))) return null;
    if (!row || !inRange(row.houses, 0, MAX_HOUSES) || typeof row.mortgaged !== 'boolean'
      || (row.owner === null ? row.houses || row.mortgaged || landmark || boost : !isPlayer(row.owner) || match.players[row.owner].bankrupt)) return null;
    const specialty = advanced ? row.specialty : null;
    if (specialty !== null && (typeof specialty !== "string" || !Object.hasOwn(SPECIALTIES, specialty) || row.owner === null)) return null;
    Object.assign(tile, { owner: row.owner, houses: row.houses, mortgaged: row.mortgaged, landmark, boost, specialty });
  }
  if (!Array.isArray(data.road) || data.road.length > match.tiles.length || !Array.isArray(data.spirits) || data.spirits.length > SPIRIT_LIMIT
    || !Array.isArray(data.spiritReturns) || !Array.isArray(data.logs) || data.logs.length > 120) return null;
  for (const entry of data.road) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [index, entity] = entry;
    if (!isTile(index) || match.road.has(index) || !entity || !['barrier', 'bomb'].includes(entity.type) || !isPlayer(entity.owner)) return null;
    match.road.set(index, { type: entity.type, owner: entity.owner });
  }
  match.spirits.clear();
  for (const entry of data.spirits) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [index, id] = entry;
    if (!isTile(index) || match.spirits.has(index) || !Object.hasOwn(SPIRITS, id)) return null;
    match.spirits.set(index, id);
  }
  if (data.spiritReturns.some((entry) => !entry || !isTile(entry.from) || !Object.hasOwn(SPIRITS, entry.id))
    || data.logs.some((entry) => !entry || !inRange(entry.round, 1, data.round) || typeof entry.text !== 'string')) return null;
  match.spiritReturns = data.spiritReturns.map(({ id, from }) => ({ id, from }));
  match.logs = data.logs.map(({ round, text }) => ({ round, text }));

  const { active, round, phase, message, remaining, dice, bonusPending, rerollsUsed } = data;
  const needsDice = ['moving', 'transport', 'bonus', 'auction', 'wheel', 'decision'].includes(phase);
  if (dice === null ? needsDice : !Array.isArray(dice) || !inRange(dice.length, 1, 2) || dice.some((value) => !inRange(value, 1, 6))) return null;
  Object.assign(match, { active, round, phase, message, remaining, dice, bonusPending, rerollsUsed });
  const current = match.current;
  if ((current.bankrupt && phase !== 'end') || (phase === 'bonus' && (!bonusPending || !match.canReroll()))) return null;
  const bill = data.bill;
  if (bill && isPlayer(bill.playerId) && Number.isSafeInteger(bill.amount) && bill.amount !== 0
    && typeof bill.reason === 'string' && typeof bill.label === 'string') {
    match.bill = { playerId: bill.playerId, amount: bill.amount, reason: bill.reason, label: bill.label };
  } else if (advanced && bill !== null) return null;

  if (phase === 'offer') {
    const offer = data.offer;
    const pricingSeason = quoteSeason(offer);
    const tile = match.tiles[current.position];
    const kinds = legacy ? ['buy', 'build'] : ['buy', 'build', 'landmark'];
    if (!offer || offer.index !== current.position || tile.type !== 'property' || !kinds.includes(offer.kind)
      || (offer.kind === 'buy' ? tile.owner !== null : tile.owner !== active || tile.mortgaged || tile.landmark)
      || (offer.kind === 'build' && tile.houses >= MAX_HOUSES)
      || (offer.kind === 'landmark' ? tile.houses !== MAX_HOUSES || typeof offer.choice !== 'string' || !Object.hasOwn(LANDMARKS, offer.choice) : !legacy && offer.choice !== null)
      || !validQuote(pricingSeason) || offer.cost !== match.propertyCost(offer.kind, tile, current, pricingSeason)) return null;
    match.offer = { kind: offer.kind, tile, cost: offer.cost, pricingSeason, ...(offer.kind === 'landmark' ? { choice: offer.choice } : {}) };
  }
  if (phase === 'auction') {
    const sale = data.auction;
    const pricingSeason = quoteSeason(sale);
    const tile = match.tiles[sale?.index];
    if (!sale || data.offer !== null || (!distressed && data.debt !== null) || data.transport !== null
      || sale.passerId !== active || !isTile(sale.index) || (!distressed && sale.index !== current.position) || remaining || current.reverse
      || tile.type !== "property" || (distressed ? tile.owner !== active : current.spirit?.id === "misfortune" || tile.owner !== null)
      || !validQuote(pricingSeason) || sale.startPrice !== (distressed ? match.listingPrice(tile) : auctionStart(tile, pricingSeason)) || sale.step !== auctionStep(tile)
      || !Array.isArray(sale.bidders) || sale.bidders.length < 1 || sale.bidders.length >= match.players.length
      || !sale.bidders.includes(sale.turnId) || sale.turnId === sale.leaderId) return null;
    let previous = 0;
    for (const id of sale.bidders) {
      if (!isPlayer(id) || id === active) return null;
      const player = match.players[id];
      const distance = (id - active + match.players.length) % match.players.length;
      if (distance <= previous || player.bankrupt || player.spirit?.id === 'misfortune' || player.cash < sale.startPrice) return null;
      previous = distance;
    }
    if (sale.leaderId === null ? sale.currentBid !== 0 : !sale.bidders.includes(sale.leaderId)
      || !inRange(sale.currentBid, sale.startPrice, match.players[sale.leaderId].cash)
      || (sale.currentBid - sale.startPrice) % sale.step !== 0 || (distressed && sale.currentBid >= rebuildCost(tile, houseCost, landmarkCost))) return null;
    const { index, passerId, bidders, turnId, leaderId, currentBid, startPrice, step } = sale;
    match.auction = { index, passerId, bidders: [...bidders], turnId, leaderId, currentBid, startPrice, step, pricingSeason, ...(distressed ? { kind: "distress" } : {}) };
  }
  if (phase === 'wheel') {
    const spin = data.wheel;
    if (!spin || data.offer !== null || data.auction !== null || data.debt !== null || data.transport !== null
      || spin.playerId !== active || spin.tileIndex !== current.position || match.tiles[current.position].type !== 'vacation'
      || remaining || current.reverse || !inRange(spin.sector, 0, WHEEL_PRIZES.length - 1) || typeof spin.spinning !== 'boolean'
      || (spin.sector === 2 ? typeof spin.card !== 'string' || !Object.hasOwn(CARDS, spin.card) : spin.card !== null)) return null;
    const { tileIndex, playerId, sector, card, spinning } = spin;
    match.wheel = { tileIndex, playerId, sector, card, spinning };
  }

  if (phase === 'transport') {
    const transport = data.transport;
    if (!transport || transport.from !== current.position || match.tiles[current.position].type !== 'hub'
      || (transport.fare !== match.map.fare && (!advanced || transport.fare !== match.hubFare())) || current.cash < transport.fare) return null;
    match.transport = { from: transport.from, fare: transport.fare };
  }
  if (phase === 'debt' || distressed) {
    const debt = data.debt;
    if (legacy && debt?.beforeRoll === true) {
      // Earlier saves can contain a pending start-of-turn charge.
      match.prepareRoll();
      return match;
    }
    if (!debt || !inRange(debt.amount, 1) || current.cash >= debt.amount || typeof debt.reason !== 'string'
      || (debt.creditor !== null && (!isPlayer(debt.creditor) || debt.creditor === active || match.players[debt.creditor].bankrupt))
      || (!distressed && !match.ownedBy(active).some(({ tile }) => match.canMortgage(tile) || match.canSell(tile)))) return null;
    const listed = advanced ? debt.listed : [];
    if (!Array.isArray(listed) || listed.length > match.tiles.length || new Set(listed).size !== listed.length
      || listed.some(index => !isTile(index) || match.tiles[index].type !== "property")
      || (distressed && !listed.includes(match.auction.index))) return null;
    match.debt = { amount: debt.amount, creditor: debt.creditor, reason: debt.reason, warned: Boolean(debt.warned), listed: [...listed] };
  }
  if (advanced && !restoreStrategy(match, data)) return null;
  if (phase === 'shop' && match.tiles[current.position].type !== 'shop') return null;
  return match;
}

function restoreStrategy(match, data) {
  const playerId = (id) => inRange(id, 0, match.players.length - 1) && !match.players[id].bankrupt;
  const indexOk = (index) => inRange(index, 0, match.tiles.length - 1);
  if (!Array.isArray(data.passes) || data.passes.length > 12 || !Array.isArray(data.mutedDeals) || data.mutedDeals.length > match.tiles.length
    || new Set(data.mutedDeals).size !== data.mutedDeals.length) return false;
  const pairs = new Set();
  for (const pass of data.passes) {
    if (!pass || !playerId(pass.owner) || !playerId(pass.holder) || pass.owner === pass.holder || !inRange(pass.uses, 1, 2)) return false;
    const key = pass.owner + ':' + pass.holder;
    if (pairs.has(key)) return false;
    pairs.add(key);
    match.passes.push({ owner: pass.owner, holder: pass.holder, uses: pass.uses });
  }
  for (const index of data.mutedDeals) {
    if (!indexOk(index) || match.tiles[index].type !== "property") return false;
    match.mutedDeals.push(index);
  }
  if (match.phase === 'decision') {
    const decision = data.decision;
    if (!decision || match.remaining !== 0 || match.current.reverse || decision.index !== match.current.position
      || !['vacation', 'chance'].includes(decision.kind) || match.tiles[decision.index].type !== decision.kind
      || (decision.kind === 'chance' ? !inRange(decision.eventIndex, 0, match.map.events.length - 1) : decision.eventIndex !== null)) return false;
    match.decision = { kind: decision.kind, index: decision.index, eventIndex: decision.eventIndex };
  } else if (data.decision !== null) return false;
  if (match.phase === 'deal') {
    const negotiation = data.negotiation;
    if (!negotiation || typeof negotiation.incoming !== 'boolean' || typeof negotiation.reason !== 'string' || negotiation.reason.length > 200
      || match.remaining !== 0 || match.dice !== null || !match.validateDeal(negotiation.deal)) return false;
    const { from, to, give, take } = negotiation.deal;
    if (negotiation.incoming ? to !== 0 || from !== match.active || !from || match.current.dealRound !== match.round : from !== 0 || match.active !== 0) return false;
    const copy = ({ lots, cash, cards, passes }) => ({ lots: [...lots], cash, cards: [...cards], passes });
    match.negotiation = { deal: { from, to, give: copy(give), take: copy(take) }, incoming: negotiation.incoming, reason: negotiation.reason };
  } else if (data.negotiation !== null) return false;
  return true;
}
