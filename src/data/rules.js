const MAX_HOUSES = 3;
const MAX_ROUNDS = 30;
const MAX_CONSECUTIVE_ROLLS = 3;
const START_POINTS = 50;
const PASS_POINTS = 20;
const HAND_LIMIT = 5;
const ROAD_RANGE = 8;
const BOMB_STEPS = 3;
const SPIRIT_TURNS = 6;
const SPIRIT_LIMIT = 3;
const SPIRITS = {
  wealth: { name: '财神', icon: '财', luck: 'good', value: 160, hint: '免付地产租金，自己名下地产向对手收取双倍租金。' },
  fortune: { name: '福神', icon: '福', luck: 'good', value: 118, hint: '落在自己的地产时免费升 2 级，最高 3 级。' },
  earth: { name: '土地公', icon: '土', luck: 'good', value: 185, hint: '接管对手的空地；已有房屋的地产接管时最多保留 1 栋小木屋，抵押状态随地块转移。' },
  poverty: { name: '穷神', icon: '穷', luck: 'bad', value: -175, hint: '支付双倍地产租金，经过起点只有点券。' },
  misfortune: { name: '衰神', icon: '衰', luck: 'bad', value: -160, hint: '买地必定失败。手牌暂时失效，可用驱神卡驱散自己身上的衰神。' },
};
function spiritAfter(current, incoming) {
  return current && SPIRITS[current].luck !== SPIRITS[incoming].luck ? null : incoming;
}
const CARDS = {
  remote: { category: '机动', name: '遥控骰子', cost: 25, icon: '⚄', hint: '指定本回合走 1–6 格。' },
  barrier: { category: '干扰', name: '路障', cost: 30, icon: '▰', hint: '放到前方 1–8 格，任何人经过都会停下，触发后移除。' },
  bomb: { category: '干扰', name: '定时炸弹', cost: 40, icon: '✷', hint: '放到前方 1–8 格。落地者拾取，再走 3 格后被送去拘留所，普通地产少 1 栋房，商业地标稳固。' },
  demolish: { category: '基建', name: '拆迁卡', cost: 35, icon: '⚒', hint: '指定一块有房屋的对手普通地产，拆除 1 栋房。' },
  guard: { category: '神算', name: '免罪金牌', cost: 30, icon: '◆', hint: '被动使用。踩到高额租金地块时，自动免除这笔租金。' },

  upgrade: { category: '基建', name: '建房券', cost: 40, icon: '▣', hint: '己方未抵押的普通地产免费加建 1 栋房。' },
  seize: { category: '经济', name: '强夺卡', cost: 65, icon: '⇆', hint: '付地价的 110% 给原地主，接管对手未抵押的空地。' },
  freeze: { category: '干扰', name: '冰冻卡', cost: 40, icon: '❄', hint: '让未被拘留或冰冻的对手原地跳过下一回合。' },
  exorcise: { category: '神算', name: '驱神卡', cost: 30, icon: '☄', hint: '驱散自己身上的凶神，或对手身上的吉神。衰神附身时可用于自救。' },
  boost: { category: '经济', name: '旺铺翻倍卡', cost: 45, icon: '×2', hint: '己方一处未抵押地产租金翻倍，经过自己的 3 次回合结束后失效。' },
  uturn: { category: '机动', name: '转向卡', cost: 30, icon: '↶', hint: '自己或一名对手的下一次走步改为逆时针。' },
  equalize: { category: '经济', name: '均富卡', cost: 55, icon: '≈', hint: '与至少比你富 2 现金的对手平分现金，奇数余款归用卡者。' },
};
const LANDMARKS = {
  mall: { name: '旗舰商圈', badge: '商', rent: 1.6, hint: '本地块租金 +60%，商业地标免受拆迁卡与炸弹损毁。' },
  resort: { name: '观光大酒店', badge: '旅', dividend: 35, aura: 1.25, hint: '地主抵达领取地价 35% 的分红。同区己方租金 +25%，同区酒店加成计一次。' },
  guild: { name: '商会总部', badge: '会', rent: 1.3, visitPoints: 40, rentPoints: 15, hint: '本地块租金 +30%。地主抵达得 40 点券，每次实际收租再得 15 点券。' },
};
const property = (name, district, price, baseRent, presentation = {}) => ({ type: 'property', name, district, price, baseRent, ...presentation });
const special = (name, type, amount) => ({ name, type, amount });
const hub = (name, label, vehicle, icon) => ({ name, label, type: 'hub', vehicle, icon });
const MAPS = {
  tidebay: {
    name: '潮湾港', currency: '$', startingCash: 1050, monopoly: 1.4, protectionRent: 200,
    districts: {
      market: { name: '晨市区', color: '#ec9476' }, docks: { name: '船坞区', color: '#5eb9ac' },
      garden: { name: '榕城区', color: '#9abc64' }, coast: { name: '白浪湾', color: '#6cbae9' },
      oldtown: { name: '古街区', color: '#ba9be5' }, heights: { name: '星湾区', color: '#edbd58' },
    },
    tiles: [
      special('开航码头', 'start', 160),
      property('贝壳街', 'market', 100, 45), property('渔歌巷', 'market', 120, 50),
      property('晨市街', 'market', 140, 55), special('潮湾道具屋', 'shop'),
      property('风帆埠', 'docks', 160, 60), property('灯塔街', 'docks', 180, 65),
      special('拘留所', 'jail'), property('船坞街', 'docks', 180, 65),
      property('铁锚巷', 'docks', 200, 70), special('港务费', 'tax', 110),
      special('潮汐机会', 'chance'), property('榕树里', 'garden', 210, 75),
      property('花园路', 'garden', 220, 75), special('海岛度假', 'vacation', 80),
      property('珊瑚湾', 'coast', 230, 80), property('雾笛角', 'coast', 240, 85),
      property('白浪滩', 'coast', 250, 90), special('商会机会', 'chance'),
      property('绸伞街', 'oldtown', 260, 95), property('青石坊', 'oldtown', 270, 95),
      special('海关稽查', 'arrest'), property('琥珀街', 'oldtown', 280, 100),
      property('旧银楼', 'oldtown', 290, 105), special('市政税', 'tax', 150),
      special('星湾百货屋', 'shop'), property('星湾道', 'heights', 310, 110),
      property('云顶台', 'heights', 330, 115),
    ],
    events: [
      { title: '灯塔节分红', cash: 140 },
      { title: '海风市集奖金', cash: 100 },
      { title: '码头维修绕行', move: 1 },
      { title: '台风临时停航', rest: true },
      { title: '搭上摆渡船', move: 3 },
      { title: '收到拘留通知', jail: true },
      { title: '海湾摄影大赛得奖', cash: 65 },
      { title: '商会免费参观', rest: true },
      { title: '港口集章奖励', points: 20 },
      { title: '海岛市集兑奖', points: 30 },
    ],
  },
  china: {
    name: '中国名城巡礼', currency: '¥', startingCash: 1250, fare: 150, monopoly: 1.5, protectionRent: 300,
    districts: {
      north: { name: '京津冀', color: '#bb5350', route: 'north', arrival: '天津海河道' },
      east: { name: '长三角', color: '#55988e', route: 'east', arrival: '杭州西湖畔' },
      south: { name: '粤港澳', color: '#b68c4d', route: 'south', arrival: '广州小蛮腰' },
      west: { name: '成渝圈', color: '#8c759e', route: 'west', arrival: '成都宽窄巷' },
    },
    tiles: [
      special('巡礼起点', 'start', 200),
      property('成都宽窄巷', 'west', 155, 55, { label: '宽窄巷' }),
      property('成都春熙路', 'west', 180, 65, { label: '春熙路' }),
      special('锦城机遇', 'chance'),
      property('重庆洪崖洞', 'west', 205, 75, { label: '洪崖洞' }),
      property('重庆解放碑', 'west', 225, 80, { label: '解放碑' }),
      special('山城道具屋', 'shop'),
      hub('虹桥高铁枢纽', '虹桥高铁', '高铁', '🚄'),
      property('杭州西湖畔', 'east', 270, 100, { label: '西湖畔' }),
      property('上海外滩', 'east', 385, 140, { label: '上海外滩' }),
      special('沪上会展费', 'tax', 120),
      property('上海陆家嘴', 'east', 430, 160, { label: '陆家嘴' }),
      property('苏州金鸡湖', 'east', 285, 110, { label: '金鸡湖' }),
      special('江南商机', 'chance'),
      special('江南度假', 'vacation', 95),
      property('广州小蛮腰', 'south', 275, 100, { label: '小蛮腰' }),
      property('深圳科技园', 'south', 320, 120, { label: '科技园' }),
      property('香港维港', 'south', 355, 130),
      property('澳门新口岸', 'south', 290, 105, { label: '新口岸' }),
      special('湾区百货屋', 'shop'),
      special('跨湾通行费', 'tax', 155),
      hub('北京大兴机场', '大兴机场', '飞机', '✈'),
      property('天津海河道', 'north', 280, 95, { label: '海河道' }),
      property('北京王府井', 'north', 350, 125, { label: '王府井' }),
      property('北京故宫旁', 'north', 375, 135, { label: '故宫旁' }),
      property('北京国贸街', 'north', 365, 130, { label: '国贸街' }),
      special('京城稽查', 'arrest'),
      special('城关拘留所', 'jail'),
    ],
    events: [
      { title: '非遗市集分红', cash: 145 }, { title: '会展商贸奖励', cash: 110 },
      { title: '街区修缮绕行', move: 1 }, { title: '展位休息站', rest: true },
      { title: '换乘城市快线', move: 3 }, { title: '收到拘留通知', jail: true },
      { title: '古城摄影奖', cash: 75 }, { title: '商圈免费参观', rest: true },
      { title: '名城护照集章', points: 20 }, { title: '非遗挑战兑奖', points: 30 },
    ],
  },
};
const CHARACTERS = {
  grower: {
    name: '禾叔', role: '温室修缮匠', initial: '禾', color: '#9dc99b', talent: '勤俭持家',
    description: '买地与建房享 85 折。土地公附身时长增至 8 回合。', propertyRate: 85, earthTurns: 8,
    motto: '省下一块砖，就能多开一扇窗。',
    lines: { double: '这俩点子长得真齐！', card: '箱底的好工具，该派上用场了。', spirit: '贵客来了，先坐会儿！', claim: '接过来就好好养，不负这块地。', rent: '这回能给整座温室换玻璃了。', debt: '别慌，先把手头的账理一理。',
      buy: '好地先扎根。', build: '一砖一瓦，慢慢长起来。', tax: '公家的账，也得算清。', jail: '那就坐一会儿，养养脚。', chance: '看看这回有什么好种子。', monopoly: '邻里连成片，日子更稳了。',
      landmark: '温室旁也能开座大商场！', auctionWin: '槌子响了，这块地归我耕。', freeze: '先歇脚，别着凉。', seize: '价格说清了，这地我接。' },
  },
  broker: {
    name: '金芮', role: '海港商行东家', initial: '金', color: '#ed9a88', talent: '房产霸权',
    description: '名下地产租金加 20%。道具屋买卡多付 15% 点券。', rentRate: 120, cardRate: 115,
    motto: '地段开口之前，先让账本说话。',
    lines: { double: '这对骰子，合伙得很漂亮。', card: '这笔支出，值得入账。', spirit: '贵客莅临，欢迎入席。', claim: '交割干净，今天就挂牌。', rent: '这张收据，值得裱起来。', debt: '现金流紧了，我还有几份底牌。',
      buy: '位置好，值得落子。', build: '加一层，就多一分筹码。', tax: '这笔税，记清楚。', jail: '把下一场会往后挪。', chance: '看看这封信值多少钱。', monopoly: '整条街，现在一起开张。',
      landmark: '给港口留一座招牌。', auctionWin: '落槌，这笔成交。', freeze: '这一回合先放冰箱。', seize: '按价交割，手续齐全。' },
  },
  tinker: {
    name: '唐小栗', role: '巡回发明家', initial: '栗', color: '#7ed2bc', talent: '道具大师',
    description: '道具屋买卡享 75 折。背包上限增至 6 张。', cardRate: 75, handCapacity: 6,
    motto: '背包里总有一件刚好用得上的发明。',
    lines: { double: '两个一模一样，我都想拆开看看。', card: '小栗实验，启动！', spirit: '等一下，我给你腾个口袋！', claim: '太好了，有地方搭新实验台了！', rent: '零件预算，终于满格啦！', debt: '让我翻翻背包，办法肯定还有。',
      buy: '实验用地，到手！', build: '给屋顶也装个新零件！', tax: '诶，我的零件预算！', jail: '正好画两张新图纸。', chance: '来点儿没见过的惊喜！', monopoly: '整片街都是我的实验场！',
      landmark: '新总部，今天通电！', auctionWin: '我抢到了实验基地！', freeze: '冰晶装置，启动！', seize: '新实验场已交接！' },
  },
  courier: {
    name: '陆鸣', role: '轮滑快递员', initial: '鸣', color: '#b3b3ed', talent: '双倍弹射',
    description: '双骰同点时，结算后自动连掷，每回合最多 3 次。地图罚款与通行费减 25%。', doubleRoll: true, penaltyRate: 75,
    motto: '弯道留给脚下，下一站交给我。',
    lines: { double: '两个同点，再冲一段！', card: '这一手，赶在你前面。', spirit: '搭个顺风车？抓稳喽！', claim: '签收成功，这站归我。', rent: '这一单，跑得真值！', debt: '快到红线了，找个弯道翻盘！',
      buy: '新站点，马上挂牌！', build: '往上加一层，也照送！', tax: '这段的通行费收得真快。', jail: '先刹车，回头再冲。', chance: '新快件，让我拆开看看。', monopoly: '连片路线，全部打通！',
      landmark: '地标开张，地址好找！', auctionWin: '抢到这站，下单成功！', freeze: '冻一冻，慢半拍！', seize: '现金签收，改道归我。' },
  },
};
const CHARACTER_IDS = Object.keys(CHARACTERS);
const seatReserves = [0, 115, 195, 270];
const rate = (amount, percent = 100) => Math.round(amount * percent / 100);
const houseCost = (tile) => Math.ceil(tile.price * 0.6 / 10) * 10;
const landmarkCost = (tile) => Math.ceil(tile.price * 0.9 / 10) * 10;
const seizeCost = (tile) => Math.ceil(tile.price * 110 / 100);
const auctionStart = (tile, season = 'calm') => Math.ceil(Math.ceil(tile.price * 0.6 / 10) * 10 * (SEASONS[season].auction ?? 1));
const auctionStep = (tile) => Math.max(10, Math.ceil(tile.price * 0.1 / 10) * 10);
const collateral = (tile) => Math.floor(tile.price / 2);
const redemptionCost = (tile) => Math.ceil(collateral(tile) * 11 / 10);
const saleProceeds = (tile) => Math.max(0, Math.floor((tile.price * 70 + houseCost(tile) * tile.houses * 50) / 100)
  + (tile.landmark ? Math.floor(landmarkCost(tile) * 0.5) : 0) - (tile.mortgaged ? redemptionCost(tile) : 0));
const baseRent = (tile, houses) => Math.ceil(tile.baseRent * [10, 21, 35, 51][houses] / 50) * 5;
const MATURE_RENT_TIERS = [[11, 1.17], [17, 1.5], [23, 1.7]];

const SEASON_LENGTH = 4;
const SEASON_CYCLE = ['boom', 'festival', 'tight', 'gale'];
const SEASONS = {
  calm: { name: '平稳开市', short: '开市', icon: '◈', hint: '交易、租金和补贴按常规结算。' },
  boom: { name: '旅游旺季', short: '旺季', icon: '☀', developedRent: 1.2, vacation: 1.25, hint: '已建房或地标租金 ×1.2，度假补贴 ×1.25。' },
  festival: { name: '建材补贴周', short: '补贴', icon: '◆', build: .8, passPoints: 10, hint: '建房和地标费用 ×0.8，经过起点额外多领 10 点券。' },
  tight: { name: '银根收紧', short: '收紧', icon: '◒', wage: .75, vacation: .75, buy: .95, auction: .9, reserve: 65, hint: '工资和度假补贴 ×0.75，购地报价 ×0.95，快拍起拍价 ×0.9；三处及以上抵押时赎回 ×1.15，豪宅过站税 ×1.5。' },
  gale: { name: '商路整顿', short: '整顿', icon: '≋', rent: .85, shopPoints: 15, chancePoints: 2, hint: '全图租金 ×0.85，进道具屋得 15 点券，机会点券 ×2，中国联运票价 ×1.25。' },
};
const seasonForRound = (round) => round <= SEASON_LENGTH
  ? 'calm' : SEASON_CYCLE[(Math.floor((round - 1) / SEASON_LENGTH) - 1) % SEASON_CYCLE.length];
const WHEEL_PRIZES = [
  { name: '奖金暴击', label: '奖金', color: '#b34b3c', cash: 120 },
  { name: '点券礼包', label: '点券', color: '#24756d', points: 45 },
  { name: '街头补给', label: '补给', color: '#5c4e83', fullHandPoints: 35 },
  { name: '小幅修缮', label: '修缮', color: '#9f5d30', fallbackCash: 80 },
  { name: '财路分红', label: '分红', color: '#256882', perProperty: 25, minimumCash: 40 },
  { name: '清风空喜', label: '清风', color: '#755742' },
];
const STAT_KEYS = ['rentsCollected', 'auctionsWon', 'landmarksBuilt', 'cardsPlayed', 'wheelWins'];
const newStats = () => Object.fromEntries(STAT_KEYS.map((key) => [key, 0]));
const newMatchId = () => globalThis.crypto?.randomUUID?.()
  ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

export { MAX_HOUSES, MAX_ROUNDS, MAX_CONSECUTIVE_ROLLS, START_POINTS, PASS_POINTS, HAND_LIMIT, ROAD_RANGE, BOMB_STEPS, SPIRIT_TURNS, SPIRIT_LIMIT, SPIRITS, spiritAfter, CARDS, LANDMARKS, MAPS, CHARACTERS, CHARACTER_IDS, seatReserves, rate, houseCost, landmarkCost, seizeCost, auctionStart, auctionStep, collateral, redemptionCost, saleProceeds, baseRent, MATURE_RENT_TIERS, SEASON_LENGTH, SEASON_CYCLE, SEASONS, seasonForRound, WHEEL_PRIZES, STAT_KEYS, newStats, newMatchId };
