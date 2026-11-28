import { CARDS } from '../data/rules.js';
import { emptyTerms, SKILLS, SPECIALTIES, specialtyCost } from '../data/strategy.js';

const button = (text, attr, disabled = false, primary = false) =>
  '<button type="button" class="button small' + (primary ? ' primary' : '') + '" ' + attr + (disabled ? ' disabled' : '') + '>' + text + '</button>';

export function strategyControls(game) {
  const player = game.players[0], skill = SKILLS[player.characterId];
  const ready = game.phase === 'ready' && game.active === 0 && !player.bankrupt;
  const state = player.cooldown ? '冷却 ' + player.cooldown + ' 回合' : player.charge + '/' + skill.charge + ' 充能';
  return '<div class="strategy-meter"><span>' + skill.name + ' · ' + state + '</span><progress aria-label="技能充能" max="' + skill.charge + '" value="' + player.charge + '"></progress></div>'
    + '<div class="strategy-buttons">' + button('招牌技', 'data-strategy="skill"', !ready)
    + button('资产协议', 'data-strategy="deal"', !ready) + button('路线风险', 'data-strategy="forecast" aria-pressed="false"', !ready) + '</div>';
}

export function skillMarkup(game) {
  const player = game.current, skill = SKILLS[player.characterId];
  const targets = game.skillTargets();
  const full = player.hand.length >= game.handLimit();
  const choose = player.characterId === 'tinker' && full ? '<label>交换手牌<select name="skill-discard">' + player.hand.map((card, i) => '<option value="' + i + '">' + CARDS[card].name + '</option>').join('') + '</select></label>' : '';
  const menu = targets.map(target => button(player.characterId === 'tinker' ? CARDS[target].name
    : player.characterId === 'courier' ? '先行 ' + target + ' 格' : game.tiles[target].name, 'data-skill-target="' + target + '"')).join('');
  return '<p>' + skill.hint + '</p><p>当前充能 ' + player.charge + '/' + skill.charge + ' · 发动后冷却 ' + skill.cooldown + ' 回合。'
    + (player.cooldown ? ' 还需 ' + player.cooldown + ' 回合。' : '') + '</p>' + choose
    + '<div class="strategy-choice">' + (menu || '<small>目前没有可用目标。</small>') + '</div>';
}

export function dealMarkup(game, opponent) {
  const rivals = game.players.filter(player => player.id !== 0 && !player.bankrupt);
  const own = game.players[0];
  const select = rivals.map(seat => '<option value="' + seat.id + '"' + (seat.id === opponent ? ' selected' : '') + '>' + seat.name + '</option>').join('');
  if (!rivals.length) return '<p>当前没有可交易的对手。</p>';
  const other = rivals.find(seat => seat.id === opponent) ?? rivals[0];
  const assets = (seat, side) => game.ownedBy(seat.id).map(({ tile, index }) =>
    '<label><input type="checkbox" name="' + side + '" value="' + index + '"> ' + tile.name + ' · ' + tile.houses + ' 级' + (tile.mortgaged ? ' · 已抵押' : '') + '</label>').join('') || '<small>暂无地产</small>';
  const cards = own.hand.map(card => '<label><input type="checkbox" name="deal-card" value="' + card + '"> ' + CARDS[card].name + '</label>').join('');
  return '<label class="strategy-field">交易对手<select id="deal-opponent">' + select + '</select></label>'
    + '<div class="deal-columns"><fieldset><legend>我方交出</legend>' + assets(own, 'deal-give')
    + '<label>现金（余 ' + game.money(own.cash) + '）<input type="number" min="0" max="' + own.cash + '" value="0" name="deal-pay"></label>'
    + cards + '<label>免租通行<select name="deal-pass"><option value="0">无</option><option value="1">1 次</option><option value="2">2 次</option></select></label></fieldset>'
    + '<fieldset><legend>希望换入</legend>' + assets(other, 'deal-take')
    + '<label>现金（对方余 ' + game.money(other.cash) + '）<input type="number" min="0" max="' + other.cash + '" value="0" name="deal-get"></label></fieldset></div>'
    + '<div class="deal-footer">' + button('提交提案', 'data-deal-submit', false, true) + '<p id="deal-response" role="status"></p></div>';
}

export function readDeal(root) {
  const number = name => Number(root.querySelector('[name="' + name + '"]').value);
  const choices = name => [...root.querySelectorAll('input[name="' + name + '"]:checked')].map(input => input.value);
  return { from: 0, to: Number(root.querySelector('#deal-opponent').value),
    give: { lots: choices('deal-give').map(Number), cash: number('deal-pay'), cards: choices('deal-card'), passes: number('deal-pass') },
    take: { ...emptyTerms(), lots: choices('deal-take').map(Number), cash: number('deal-get') } };
}

export function decisionMarkup(game) {
  const { kind, eventIndex, index } = game.decision;
  const title = kind === 'chance' ? game.map.events[eventIndex].title : game.tiles[index].name;
  return '<section class="deed-preview choice-deed" aria-label="落点选择"><header class="deed-head"><span>' + title + '</span><span>' + (kind === 'chance' ? '机会提案' : '度假日程') + '</span></header>'
    + game.decisionOptions().map(option => '<button class="choice-card" type="button" data-decision="' + option.id + '"'
      + (game.current.cash < (option.cost ?? 0) || game.active !== 0 ? ' disabled' : '') + '><strong>' + option.title + '</strong><small>' + option.hint + '</small></button>').join('') + '</section>';
}

export function negotiationMarkup(game, escapeText) {
  const { incoming, deal, reason } = game.negotiation;
  const description = terms => [
    ...terms.lots.map(i => game.tiles[i].name), ...(terms.cash ? [game.money(terms.cash)] : []),
    ...terms.cards.map(id => CARDS[id].name), ...(terms.passes ? [terms.passes + ' 次免租'] : []),
  ].join('、');
  return '<section class="deed-preview choice-deed" aria-label="资产协议"><header class="deed-head"><span>'
    + game.players[incoming ? deal.from : deal.to].name + '</span><span>' + (incoming ? '主动提案' : '还价提案')
    + '</span></header><p>' + escapeText(reason) + '</p><div class="deed-rents"><span>你交出<b>' + description(incoming ? deal.take : deal.give)
    + '</b></span><span>你获得<b>' + description(incoming ? deal.give : deal.take) + '</b></span></div><div class="deal-footer">'
    + button('接受', 'data-reply-deal="accept"', false, true) + button('拒绝', 'data-reply-deal="reject"')
    + (incoming ? button('拒绝并屏蔽地块', 'data-reply-deal="mute"') + '<label>还价<input type="number" min="0" max="'
      + game.players[deal.from].cash + '" value="' + deal.give.cash + '" aria-label="还价金额" id="deal-counter"></label>'
      + button('递交还价', 'data-reply-deal="counter"') : '') + '</div><p class="deal-error" role="status"></p></section>';
}

export function specialtyMarkup(game, index) {
  const tile = game.tiles[index];
  return Object.entries(SPECIALTIES).map(([key, industry]) =>
    button(industry.name + ' ×' + industry.factors[game.season] + ' · ' + game.money(specialtyCost(tile)), 'data-industry="' + key + '" data-industry-index="' + index + '"', !game.canSpecialize(tile, key))).join('');
}

export function updateForecast(game, tiles, entries, planned = null) {
  const positions = new Map(entries.map(entry => [entry.index, entry]));
  for (const [index, tile] of tiles.entries()) {
    const entry = positions.get(index);
    const marker = tile.querySelector('.risk-label');
    marker.hidden = !entry;
    if (entry) marker.textContent = Math.round(entry.chance * 100) + '%';
    tile.classList.toggle('risk-target', Boolean(entry));
    tile.classList.toggle('risk-danger', Boolean(entry?.danger));
    tile.classList.toggle('risk-plan', planned === index);
    if (entry) tile.title = marker.textContent + (entry.rent ? ' · 预计租金 ' + game.money(entry.rent) : '') + (entry.spirit ? ' · 有神仙' : '');
    else if (tile.dataset.forecast === 'true') tile.title = tile.dataset.baseTitle ?? '';
    tile.dataset.forecast = Boolean(entry);
  }
}
