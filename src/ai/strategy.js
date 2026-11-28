import { CARDS, houseCost, landmarkCost, redemptionCost } from '../data/rules.js';
import { emptyTerms, rebuildCost } from '../data/strategy.js';

export function cashBuffer(match, seat) {
  const route = match.routeForecast(seat);
  const expected = route.reduce((total, row) => total + row.rent * row.chance, 0);
  const peak = Math.max(0, ...route.map(row => row.rent));
  return seat.reserve + (match.market.reserve ?? 0) + Math.round(expected * .45 + peak * .12);
}

export function dealAssessment(match, deal, id) {
  const seat = match.players[id];
  const buying = deal.to === id;
  const inTerms = buying ? deal.give : deal.take;
  const outTerms = buying ? deal.take : deal.give;
  const rival = buying ? deal.from : deal.to;
  const cashAfter = seat.cash + inTerms.cash - outTerms.cash;
  if (outTerms.cash > inTerms.cash && cashAfter < cashBuffer(match, seat)) {
    return { accept: false, score: -Infinity, reason: '成交后现金会跌破周转警戒线' };
  }

  const transfers = new Map([
    ...inTerms.lots.map(index => [index, id]), ...outTerms.lots.map(index => [index, rival]),
  ]);
  function districtValue(owner, after) {
    return [...match.regions.values()].reduce((sum, { lots }) => {
      const owns = lot => !lot.mortgaged && (after && transfers.has(match.tiles.indexOf(lot)) ? transfers.get(match.tiles.indexOf(lot)) : lot.owner) === owner;
      const held = lots.filter(owns);
      return sum + (held.length === lots.length ? held.reduce((rent, tile) => rent + tile.baseRent + tile.houses * 25, 0) * 1.2
        : held.length > 1 ? held.length * 25 : 0);
    }, 0);
  }
  const lotValue = index => {
    const tile = match.tiles[index];
    let value = rebuildCost(tile, houseCost, landmarkCost) * .72;
    value += match.rent(tile, tile.houses, false, tile.owner) * 1.15;
    if (tile.mortgaged) value -= redemptionCost(tile) * .85;
    return value;
  };
  const cardValue = cards => cards.reduce((sum, name) => sum + CARDS[name].cost * 1.45, 0);
  const cashValue = cash => cash * (match.season === 'tight' ? 1.18 : 1);
  const ownGain = districtValue(id, true) - districtValue(id, false);
  const rivalGain = districtValue(rival, true) - districtValue(rival, false);
  const exposure = match.routeForecast(seat).filter(row => transfers.get(row.index) === rival)
    .reduce((sum, row) => sum + match.listedRent(match.tiles[row.index]) * row.chance, 0);
  const passes = (inTerms.passes - outTerms.passes) * (38 + exposure * .5);
  const score = cashValue(inTerms.cash - outTerms.cash) + ownGain - rivalGain * .76 - exposure * .6 + passes
    + inTerms.lots.reduce((total, index) => total + lotValue(index), 0)
    - outTerms.lots.reduce((total, index) => total + lotValue(index), 0)
    + cardValue(inTerms.cards) - cardValue(outTerms.cards);
  const protectedCore = ownGain < -90 && score < 65;
  return { accept: score >= -7 && !protectedCore, score,
    reason: protectedCore ? '这笔交换会拆散我的核心街区' : rivalGain > 85 && score < 0 ? '这笔交换会让你形成强势垄断，需要更多补偿' : '换入资产的价值与流动性不足' };
}

export function counterOffer(match, deal, aiId, assessment) {
  if (!Number.isFinite(assessment.score)) return null;
  const buy = deal.to === aiId;
  const factor = match.season === 'tight' ? 1.18 : 1;
  const amount = Math.max(5, Math.ceil((14 - assessment.score) / (factor * 5)) * 5);
  const answer = { ...deal, give: { ...deal.give }, take: { ...deal.take } };
  const give = buy ? answer.take : answer.give;
  const take = buy ? answer.give : answer.take;
  const discount = Math.min(give.cash, amount);
  give.cash -= discount;
  take.cash += amount - discount;
  return match.validateDeal(answer) && dealAssessment(match, answer, aiId).accept ? answer : null;
}

export function findDeal(match, from, to) {
  const buyer = match.players[from];
  const budget = buyer.cash - cashBuffer(match, buyer);
  if (budget < 50) return null;
  const assets = match.ownedBy(to).filter(({ tile, index }) => !tile.mortgaged && (to !== 0 || !match.mutedDeals.includes(index))
    && match.regions.get(tile.district).lots.some(lot => lot.owner === from && !lot.mortgaged));
  for (const { tile, index } of assets) {
    const selection = { from, to, give: { ...emptyTerms(), cash: Math.min(budget, rebuildCost(tile, houseCost, landmarkCost)) },
      take: { ...emptyTerms(), lots: [index] } };
    if (!match.validateDeal(selection)) continue;
    const seller = dealAssessment(match, selection, to);
    const offer = seller.accept ? selection : counterOffer(match, selection, to, seller);
    if (offer && dealAssessment(match, offer, from).score >= (to === 0 ? -50 : -8)) return offer;
  }
  return null;
}
