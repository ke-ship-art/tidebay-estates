export const SPECIALTIES = {
  commerce: { name: '高周转商业', badge: '商', factors: { calm: 1.08, boom: 1.26, festival: 1.15, tight: .93, gale: .92 } },
  culture: { name: '文旅度假区', badge: '旅', factors: { calm: 1.03, boom: 1.32, festival: 1.24, tight: .95, gale: .88 } },
  logistics: { name: '口岸供应链', badge: '运', factors: { calm: 1.08, boom: 1.03, festival: 1.06, tight: 1.02, gale: 1.24 } },
  community: { name: '民生社区', badge: '民', factors: { calm: 1.04, boom: 1.02, festival: 1.03, tight: 1.18, gale: 1.12 } },
};

export const SKILLS = {
  grower: { name: '巧手营造', hint: '免费为一块未满建的自有地产升级。', charge: 3, cooldown: 2 },
  broker: { name: '商行联营', hint: '指定一块自有旺铺，租金翻倍持续两个自己的回合，可给已有旺铺续期。', charge: 3, cooldown: 3 },
  tinker: { name: '手牌炼金', hint: '花 10 点券定制一张遥控骰子、驱神卡或旺铺翻倍卡；满手时用选定手牌交换。', charge: 3, cooldown: 2 },
  courier: { name: '双程飞递', hint: '指定先行 2–6 格，结算后追加一次普通掷骰。', charge: 4, cooldown: 3 },
};

export const MAP_STRATEGY = {
  tidebay: { adjacency: .15, focus: '紧邻同区商铺每侧 +15%，经过起点时补足路面神仙。' },
  china: { adjacency: .10, network: 1.10, focus: '至少两圈各持两块有效地产时，组合租金 ×1.10。联运枢纽返程分红。' },
};

export const rebuildCost = (tile, houseCost, landmarkCost) =>
  tile.price + tile.houses * houseCost(tile) + (tile.landmark ? landmarkCost(tile) : 0);
export const emptyTerms = () => ({ lots: [], cash: 0, cards: [], passes: 0 });
export const specialtyCost = (tile) => Math.ceil(tile.price * .22 / 5) * 5;
export const districtPartners = (match, tile, id) => {
  const index = match.tiles.indexOf(tile);
  return [-1, 1].map(offset => match.tiles[(index + offset + match.tiles.length) % match.tiles.length])
    .filter(neighbor => neighbor.district === tile.district && neighbor.owner === id && !neighbor.mortgaged).length;
};
export const networkDistricts = (match, id, acquired) => [...match.regions.values()]
  .filter(region => region.lots.filter(lot => !lot.mortgaged && (lot.owner === id || lot === acquired)).length >= 2).length;
