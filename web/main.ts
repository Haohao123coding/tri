import type { Action, Card, GameView, Role } from '../game.ts'
import type { ChatMessage } from '../chat.ts'
import { createChat } from './chat.ts'
import { characters, usernameError } from '../names.ts'
import { isArmor, isWeapon, weaponRange } from '../equipment.ts'
import { effects, type Effect } from '../effects.ts'
import seal from './art/seal-playing.svg?raw'

type Mode = 'online' | 'local'
type Table = GameView & { id: string, mode: Mode, messages?: ChatMessage[] }
type Lobby = { id: string, mode: 'online', size: number, joined: number, viewer: number, names: string[] }
type Player = Table['players'][number]

const byId = (id: string) => document.getElementById(id)!
const icon = (name: string) => `<svg aria-hidden="true"><use href="#${name}"/></svg>`
const dialog = (name: string) => byId(name) as HTMLDialogElement
const goals: Record<Role, string> = {
  主公: '存活并消灭所有反贼和内奸',
  忠臣: '保护主公，消灭所有反贼和内奸',
  反贼: '击败主公，避免内奸独活',
  内奸: '先除掉忠臣与反贼，最后击败主公',
}
const art = [0, 4, 3, 2, 1, 5, 6, 7]
const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
// 按角色座次配色，与本局抽到的隐藏身份无关。
const seatIcons = [
  '#c32629', '#3b4967', '#d96109', '#7e9eb4',
  '#006885', '#457718', '#783ca1', '#b72c76',
].map(color => 'data:image/svg+xml,' + encodeURIComponent(seal.replace('currentColor', color)))
const labels: Record<Card, string> = {
  杀: '选择攻击范围内的一名玩家',
  闪: '受到攻击时抵消伤害',
  桃: '回复一点体力，或救援濒死玩家',
  酒: '与杀一起打出造成 2 点伤害，或救援濒死玩家',
  赤兔: '进攻坐骑，你到其他玩家的距离减 1',
  的卢: '防御坐骑，其他玩家到你的距离加 1',
  诸葛连弩: '出杀次数不限',
  青釭剑: '出杀时无视目标防具',
  丈八蛇矛: '两张手牌可当杀',
  麒麟弓: '杀命中后可弃对方一匹坐骑',
  护心镜: '受到伤害前，可弃置此牌抵消全部伤害',
  白银狮子: '每次至多受 1 点伤害，卸下时回复 1 点',
  整军: '摸 3 张牌，再从全部手牌中弃 2 张',
  合粮: '选择一名其他玩家，各摸 1 张，不能被抵消',
  围营: '范围内的目标弃 1 张牌，或让你摸 2 张',
  顺手牵羊: '选择一名其他玩家，随机获得其 1 张手牌',
  卸甲: '点击对方头像，再指定一件装备',
  驰援: '令其他受伤玩家回复 1 点体力，你摸 1 张牌',
  乐不思蜀: '选择其他玩家，非红桃时跳过出牌阶段',
  闪电: '选择任意玩家，梅花造成 3 点伤害，否则传递',
  决斗: '对方先出杀，双方轮流出杀，认输者受 1 点伤害',
  南蛮入侵: '其他玩家各出 1 张杀，否则受到 1 点伤害',
  万箭齐发: '其他玩家各出 1 张闪，否则受到 1 点伤害',
  无懈可击: '抵消对自己的锦囊效果，也可反制对方的无懈可击',
}

let game: Table
let busy = false
let mode: Mode = 'local'
let timer: number | undefined
let countdown: number | undefined
const selected = new Set<number>()
let usingSpear = false
let usingEffect = false
let draftEffect: Effect | null = null
const table = byId('table')
const roomId = new URLSearchParams(location.search).get('room')
const username = byId('username') as HTMLInputElement
const nameField = byId('name-field')
const localNames = byId('local-names') as HTMLDetailsElement
username.value = localStorage.getItem('username') ?? ''
localNames.querySelector('div')!.innerHTML = characters.slice(1).map((name, i) =>
  `<label>${i + 2} 号位<input maxlength="16" placeholder="${name}" /></label>`).join('')
const seatInputs = [...localNames.querySelectorAll('input')]
for (const field of [username, ...seatInputs]) field.oninput = () => field.setCustomValidity('')
username.onchange = () => {
  const value = username.value.trim()
  if (!usernameError(value)) localStorage.setItem('username', value)
}
dialog('new').onclose = () => {
  if (table.dataset.screen === 'joining') byId('controls').before(nameField)
  else byId('home').querySelector('.play-modes')!.before(nameField)
}

function validName(field: HTMLInputElement, taken: string[] = []) {
  const error = usernameError(field.value.trim(), taken)
  if (error && field !== username) localNames.open = true
  field.setCustomValidity(error)
  return field.reportValidity()
}
const chat = createChat(text => request(
  `/api/games/${encodeURIComponent(game.id)}/chat`, sessionStorage.getItem(game.id)!,
  { text, viewer: game.viewer, version: game.version },
))

function has(type: Action['type']) {
  return game.actions.some(action => action.type === type)
}

function actionFor(seat: number) {
  if (usingEffect) return
  if (usingSpear) return spearAction(seat)
  const cards = [...selected].map(i => game.hand[i])
  return game.actions.find(action => {
    if (action.type === 'attack') {
      return action.target === seat && cards.includes(action.via ?? '杀') && !!action.wine === cards.includes('酒')
    }
    return action.type === 'trick' && action.card === cards[0] && action.target === seat
  })
}

function spearAction(target?: number) {
  const cards = [...selected].map(i => game.hand[i]).sort()
  const wine = cards.length === 3
  if (wine) cards.splice(cards.indexOf('酒'), 1)
  if (cards.length !== 2) return
  return game.actions.find(a => a.type === 'spear' && a.target === target && !!a.wine === wine &&
    a.cards.toSorted().every((card, i) => card === cards[i]))
}

function portrait(seat: number, mounts: Player['mounts'] = [], judgments: Player['judgments'] = []) {
  const index = art[seat]
  const position = `${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 100}%`
  const badges = mounts.map(card => `<span data-mount="${card}" class="${game.players[seat].disabled === card ? 'disabled' : ''}" title="${labels[card]}">${card}</span>`).join('')
  const marks = [...new Set(judgments.map(item => item.card))].map(card => {
    const names = judgments.filter(item => item.card === card).map(item => game.players[item.source].name)
    const title = `${card} · 来自${names.join('、')}`
    return `<span title="${title}" aria-label="${title}" data-delay="${card}">${card === '闪电' ? '电' : '乐'}${names.length > 1 ? names.length : ''}</span>`
  }).join('')
  return `<span class="portrait" style="background-position:${position}">
    ${badges ? `<span class="mounts">${badges}</span>` : ''}
    ${marks ? `<span class="judgments">${marks}</span>` : ''}
  </span>`
}

function health(player: Player) {
  if (player.left) return '<span class="dead">已退出</span>'
  if (!player.alive) return '<span class="dead">阵亡</span>'
  if (player.hp <= 0) return '<span class="dead">濒死</span>'
  const hearts = Array.from({ length: player.maxHp }, (_, i) =>
    `<span class="${i < player.hp ? '' : 'empty'}">${icon('heart')}</span>`)
  return `<span class="health" aria-label="体力 ${player.hp} / ${player.maxHp}">${hearts.join('')}</span>`
}

function cardLabel(card: Card) {
  if (game.players[game.viewer].effect === 'swap') {
    if (card === '闪') return '可当作「杀」使用或打出'
    if (card === '杀') return '可主动攻击，也可当作「闪」打出'
  }
  if (card === '酒' && game.boosted) return '与杀一起打出，基础伤害提高至 3 点'
  if (game.players.length === 2) {
    if (card === '杀') return '对对手使用，造成 ' + (game.boosted ? 2 : 1) + ' 点伤害'
    if (card === '围营') return '对手弃 1 张手牌，或让你摸 2 张'
    if (card === '麒麟弓') return '单挑中没有特殊效果'
  } else if (isWeapon(card)) return `范围 ${weaponRange[card]}，${labels[card]}`
  return labels[card]
}

function gear(player: Player) {
  const { weapon, armor } = player
  if (!weapon && !armor) return ''
  const short = { 诸葛连弩: '连弩', 青釭剑: '青釭', 丈八蛇矛: '蛇矛', 麒麟弓: '麒麟', 护心镜: '护镜', 白银狮子: '银狮' }
  return `<span class="gear">
    ${weapon ? `<span class="${player.disabled === weapon ? 'disabled' : ''}" title="${weapon} · ${cardLabel(weapon)}">${short[weapon]}${player.range === null ? '' : `<b>${player.range}</b>`}</span>` : ''}
    ${armor ? `<span class="armor ${player.disabled === armor ? 'disabled' : ''}" title="${armor} · ${labels[armor]}">${short[armor]}</span>` : ''}
  </span>`
}

function tableName({ name, character }: Player) {
  if (name === character) return `<strong>${name}</strong>`
  return `<strong class="named" title="${name}（${character}）"><span>${name}</span><small>（${character}）</small></strong>`
}

function effectDescription(player: Player, effect = player.effect) {
  if (!effect) return ''
  const { timing, text, hp } = effects[effect]
  const preview = player.effect ? '' : '待确认 · '
  const bonus = hp ? ` · 体力上限 ${hp > 0 ? '+' : ''}${hp}` : ''
  const used = player.effectUsed && timing.includes('限一次') ? ' · 已发动' : ''
  return `<small>${preview}${timing}${bonus}${used}</small>　${text}`
}

function avatar(player: Player) {
  const { seat, mounts, judgments, effect } = player
  const label = effect ? `<span class="effect-label" data-effect-seat="${seat}">${effects[effect].short}</span>` : ''
  return `<span class="avatar">${portrait(seat, mounts, judgments)}${label}</span>`
}

const effectTip = byId('effect-tip')
table.addEventListener('pointerover', event => {
  const label = event.target as HTMLElement
  if (label.dataset.effectSeat === undefined || event.pointerType === 'touch') return
  const player = game.players[Number(label.dataset.effectSeat)]
  effectTip.innerHTML = effectDescription(player)
  effectTip.hidden = false
  const rect = label.getBoundingClientRect()
  const left = rect.left + (rect.width - effectTip.offsetWidth) / 2
  effectTip.style.left = `${Math.max(8, Math.min(left, innerWidth - effectTip.offsetWidth - 8))}px`
  const above = rect.bottom + effectTip.offsetHeight + 12 > innerHeight
  effectTip.style.top = `${above ? rect.top - effectTip.offsetHeight - 6 : rect.bottom + 6}px`
})
table.addEventListener('pointerout', () => { effectTip.hidden = true })

function showPlayers() {
  effectTip.hidden = true
  const me = game.players[game.viewer]
  const duel = game.players.length === 2
  const rivals = [...game.players.slice(game.viewer + 1), ...game.players.slice(0, game.viewer)]
  byId('self').classList.toggle('out', !me.alive)
  const showDistance = game.phase === 'play' && !usingEffect && (usingSpear || [...selected].some(i => ['杀', '闪', '围营'].includes(game.hand[i])))
  byId('self').innerHTML = `${avatar(me)}
    <div>${me.role ? `<span class="identity">${me.role}</span>` : ''}${tableName(me)}${gear(me)}${health(me)}</div>`
  byId('rivals').innerHTML = rivals.map(player => {
    const { seat, name, alive, handCount, role } = player
    const target = actionFor(seat)
    const active = alive && !game.winner && (game.phase === 'setup' ? game.setupPending.includes(seat) : game.turn === seat || game.actor === seat)
    const state = [active && 'active', target && 'target', !alive && 'out'].filter(Boolean).join(' ')
    const status = player.left ? '已退出' : '阵亡'
    const label = name === player.character ? name : `${name}（${player.character}）`
    const description = `${label}，${duel ? '' : (role ?? '身份未知') + '，'}${alive ? `体力 ${player.hp}，手牌 ${handCount} 张` : status}`
    const details = [player.weapon, player.armor, ...player.mounts, ...player.judgments.map(j => j.card), player.distance !== null && `距离 ${player.distance}`].filter(Boolean).join('，')
    return `<button class="player ${state}" data-seat="${seat}" ${target ? '' : 'disabled'}
        aria-label="${target ? '选择目标' : ''}${description}${details ? '，' + details : ''}">
        ${avatar(player)}
        ${duel ? '' : `<span class="badge ${role ? 'known' : ''}">${role ?? '?'}</span>`}
        ${showDistance && player.distance !== null ? `<span class="distance">距${player.distance}</span>` : ''}
        <span class="player-info">${tableName(player)}<span class="count">${icon('cards')}${handCount}</span></span>
        ${gear(player)}
        ${health(player)}
      </button>`
  }).join('')
}

function rescueAction(card: Card) {
  if (card !== '桃' && card !== '酒') return
  return game.actions.find(a => a.type === 'rescue' && !!a.wine === (card === '酒'))
}

function responseCard(action: Action) {
  if (action.type === 'dodge') return action.via ?? '闪'
  if (action.type === 'respond') return action.via ?? action.card
}

function playable(card: Card) {
  if (usingEffect) return game.actions.some(a => a.type === 'activate' && a.cards.includes(card))
  if (usingSpear) {
    if (selected.size < 2) return true
    return game.phase === 'play' && selected.size === 2 &&
      (card === '酒' || [...selected].some(i => game.hand[i] === '酒'))
  }
  if (has('discard')) return true
  if (game.phase === 'rescue') return !!rescueAction(card)
  if (card === '无懈可击') return has('counter')
  if (game.phase === 'trick' || game.phase === 'dodge') return game.actions.some(a => responseCard(a) === card)
  if (card === '杀' || card === '闪') return game.actions.some(a => a.type === 'attack' && (a.via ?? '杀') === card)
  if (card === '桃') return has('heal')
  if (card === '酒') return game.actions.some(a => a.type === 'attack' && a.wine)
  return game.actions.some(a => (a.type === 'trick' || a.type === 'equip') && a.card === card)
}

function showHand() {
  const hand = byId('hand')
  const count = game.hand.length
  hand.style.setProperty('--gaps', String(count - 1))
  hand.classList.toggle('crowded', count > 6)
  hand.classList.toggle('long', count > 9)
  hand.innerHTML = game.hand.map((card, i) => {
    const offset = (i - (count - 1) / 2) / Math.max(2.5, (count - 1) / 2)
    const style = `--angle:${offset * 7}deg; --drop:${offset ** 2 * 8}%;`
    const gearClass = isWeapon(card) || isArmor(card) ? ' equipment' : ''
    return `<button class="card${card.length > 1 ? ' tactic' : ''}${gearClass}" data-card="${card}" data-index="${i}" style="${style}"
        aria-label="${card}" aria-pressed="${selected.has(i)}"
        aria-disabled="${!selected.has(i) && !playable(card)}" title="${card} · ${cardLabel(card)}"></button>`
  }).join('')
}

function decision(title: string, hint: string) {
  byId('phase').classList.toggle('long-name', title.length > 7)
  byId('phase').textContent = title
  byId('phase').classList.toggle('my-turn', title === '你的回合')
  byId('hint').textContent = hint
  byId('controls').replaceChildren()
}

function button(label: string, click: () => void, secondary = false) {
  const button = document.createElement('button')
  button.className = secondary ? 'action secondary' : 'action'
  button.textContent = label
  button.onclick = click
  byId('controls').append(button)
  return button
}

function showEffects(choosing = false) {
  const me = game.players[game.viewer]
  const picker = dialog('effects')
  picker.dataset.choosing = String(choosing)
  byId('effects-title').textContent = choosing ? '选择武将效果' : '武将效果'
  byId('effects-hint').textContent = choosing
    ? `五选一，确认前可改选。手牌　${game.hand.join('、') || '无'}`
    : game.round ? '每轮从先手玩家的回合开始，限次效果随新一轮重置。' : '所有人完成初始化后，一起公开选择。'
  const list = byId('effect-list')
  list.replaceChildren()
  if (choosing) {
    for (const action of game.actions) {
      if (action.type !== 'confirmSetup') continue
      const { hp, timing, text } = effects[action.effect]
      const item = document.createElement('button')
      item.setAttribute('aria-pressed', String(draftEffect === action.effect))
      const delta = hp ? `（${hp > 0 ? '+' : ''}${hp}）` : ''
      item.innerHTML = `<span class="effect-row"><b>${timing}</b><small class="bonus">体力上限 ${me.maxHp + hp}${delta}</small></span><span>${text}</span>`
      item.onclick = () => {
        draftEffect = action.effect
        picker.close()
        showDecision()
      }
      list.append(item)
    }
  } else {
    for (const player of game.players) {
      const { name, seat, effect, disabled, alive, left, handLimit } = player
      const status = !alive ? (left ? '已退出' : '阵亡') : !game.round
        ? (player.ready ? '已确认' : '选择中') : `手牌上限 ${handLimit}${disabled ? ` · ${disabled}无效` : ''}`
      const item = document.createElement('div')
      item.innerHTML = `<div class="effect-row"><b>${seat + 1} 号 · ${name}${player === me ? '（你）' : ''}</b><small>${status}</small></div>`
      if (effect) item.innerHTML += `<p>${effectDescription(player)}</p>`
      list.append(item)
    }
  }
  if (!picker.open) picker.showModal()
}

byId('effects-open').onclick = () => showEffects()

function counter() {
  const options = game.actions.filter(a => a.type === 'counter')
  if (!options.length) return
  if (!options[0].cost) return send(options[0])
  pickAction('无懈可击', '选择额外支付的 1 张基本牌。', options.map(a => [a.cost!, a]))
}

function counterButton() {
  const costly = game.players[game.viewer].effect === 'costlyCounter'
  button(costly ? '无懈＋基本牌' : '打出无懈可击', counter).disabled = !has('counter')
}

function responseButton(card: '杀' | '闪') {
  const options = game.actions.filter(a => a.type === 'dodge' || a.type === 'respond')
  if (game.players[game.viewer].effect === 'swap') {
    const via = card === '杀' ? '闪' : '杀'
    const normal = options.find(a => !a.via)
    const swap = options.find(a => a.via === via)
    button(`打出${card}`, () => send(normal!)).disabled = !normal
    button(`${via}当${card}`, () => send(swap!)).disabled = !swap
    return
  }
  const single = options.length === 1 ? options[0] : null
  const label = single?.via ? `${single.via}当${card}` : `打出${card}`
  button(label, () => {
    if (single) return send(single)
    pickAction(`打出${card}`, '选择要打出的手牌。', options.map(a => [a.via ? `${a.via}当${card}` : card, a]))
  }).disabled = !options.length
}

function spearButton() {
  if (!has('spear')) return
  button('丈八蛇矛', () => {
    usingSpear = true
    selected.clear()
    showHand()
    showPlayers()
    showDecision()
  })
}

function showSpear() {
  const responding = game.phase === 'trick'
  let hint = `任选两张手牌当杀，已选 ${selected.size} 张`
  if (selected.size === 2) {
    const extraWine = game.hand.length >= 3 && game.hand.includes('酒')
    hint = responding ? `打出杀响应「${game.trick}」` : extraWine ? '点目标出杀，选满三张可加酒' : '点击高亮头像出杀'
  } else if (selected.size === 3) hint = '已加酒，点击高亮头像出杀'
  decision('丈八蛇矛', hint)
  button('取消选择', clearSelection, true)
  if (responding) {
    const response = spearAction()
    button('打出杀', () => send(response!)).disabled = !response
  }
}

function showCounter() {
  const card = game.trick!
  if (game.actor !== game.viewer) {
    decision(card, `等待${game.players[game.actor!].name}响应`)
    return
  }
  const opponent = game.viewer === game.turn ? game.target! : game.turn
  const against = game.counterDepth ? '无懈可击' : card
  decision(card, `抵消${game.players[opponent].name}的「${against}」？`)
  button('放弃抵消', () => send({ type: 'pass' }), true)
  counterButton()
}

function discardCount() {
  return game.actions.find(a => a.type === 'discard')?.cards.length ?? 0
}

function selectedAction(type: 'discard' | 'activate') {
  const cards = [...selected].map(i => game.hand[i]).sort()
  return game.actions.find(action => action.type === type &&
    action.cards.length === cards.length && action.cards.toSorted().every((card, i) => card === cards[i]))
}

function chooseEffectGear() {
  const disable = game.players[game.viewer].effect === 'disable'
  const options = game.actions.filter(a => a.type === 'activateGear')
  pickAction(disable ? '令装备无效' : '弃装备增强杀', disable
    ? '该装备暂时无效，下次准备阶段收回手牌。' : '弃掉一件装备，本阶段主动使用的杀伤害加 1。',
    options.map(a => [a.card, a]))
}

function showActivation() {
  const effect = game.players[game.viewer].effect
  const hint = effect === 'exchange' ? '弃 1 至 2 张手牌，摸等量牌'
    : effect === 'boost' ? '弃 1 张牌，本阶段杀伤害加 1' : '弃 1 张锦囊牌，摸 1 张牌'
  decision('武将效果', hint)
  const match = selectedAction('activate')
  button('取消', clearSelection, true)
  if (has('activateGear')) button('改弃装备', chooseEffectGear, true)
  button('确认发动', () => send(match!)).disabled = !match
}

function showDiscard() {
  const count = discardCount()
  const match = selectedAction('discard')
  if (game.phase === 'prepare' || game.phase === 'pierce') {
    const recover = game.phase === 'prepare'
    decision(recover ? '准备阶段' : '无视防具', recover ? `弃 2 张手牌回复 1 点体力，已选 ${selected.size} 张`
      : `弃 1 张手牌，本次无视「${game.players[game.target!].armor}」`)
    button('放弃发动', () => send({ type: 'pass' }), true)
  } else if (game.trick === '围营') {
    const user = game.players[game.turn].name
    decision('围营', `弃置 1 张手牌，或让${user}摸 2 张牌`)
    button('让对方摸牌', () => send({ type: 'pass' }), true)
  } else if (game.trick === '卸甲') {
    const hint = game.hand.length < 2 ? '手牌不足 2 张' : `弃牌保留 ${selected.size}/2`
    decision('卸甲', `「${game.equipment}」${hint}`)
    button('弃置装备', () => send({ type: 'pass' }), true)
  } else {
    decision(game.trick ?? '弃牌阶段', `${game.skipPlay ? '跳过出牌，' : ''}需弃 ${count} 张，已选 ${selected.size} 张`)
  }
  button(game.trick === '卸甲' ? '弃两张手牌' : '确认弃牌', () => send(match!)).disabled = !match
  if (game.phase === 'trick' && !game.counterDepth && game.hand.length) counterButton()
}

function showTrickResponse() {
  const card = game.trick!
  const required = card === '万箭齐发' ? '闪' : '杀'
  const opponent = game.viewer === game.turn ? game.targets[0] : game.turn
  const name = game.players[opponent].name
  const allowCounter = card !== '决斗' && !game.counterDepth && game.hand.length > 0
  const duel = card === '决斗'
  const hint = allowCounter ? `应对${name}，可出${required}或无懈可击` : `应对${name}，请打出一张「${required}」`
  decision(card, duel ? `应对${name}，请出杀或认输` : hint)
  const me = game.players[game.viewer]
  const mirror = me.armor === '护心镜' && me.disabled !== me.armor
  button(duel ? '认输' : mirror ? `不出${required}` : '承受伤害', () => send({ type: 'pass' }), true)
  responseButton(required)
  spearButton()
  if (allowCounter) counterButton()
}

function showDecision() {
  const me = game.players[game.viewer]
  byId('my-effect').innerHTML = effectDescription(me, me.effect ?? draftEffect)
  if (me.left) {
    decision('已退出本局', '此席位已停止参与对局')
    button('返回首页', () => location.assign('/'))
    return
  }
  const current = game.players[game.turn]
  const target = game.target === null ? null : game.players[game.target]
  if (game.winner) {
    const winner = game.winner
    const won = typeof winner === 'string' ? winner.includes(me.role!) : winner.seat === me.seat
    const draw = typeof winner !== 'string' && winner.seat === null
    const title = draw ? '平局' : game.mode === 'local' ? '对局结束' : won ? '你赢了' : '你输了'
    decision(title, game.log.at(-1)!.text)
    button('再来一局', () => start(game.mode, game.players.length))
    return
  }
  if (game.phase === 'counter') return showCounter()
  if (game.phase === 'judge' || game.phase === 'reroll') {
    const { card, source } = current.judgments[0]
    if (current !== me) return decision(card, `等待${current.name}掷骰判定`)
    const effect = card === '闪电' ? '♣ 梅花受伤' : '非 ♥ 红桃跳过出牌'
    if (game.phase === 'reroll') {
      decision(card, `掷出${game.lastRoll!.suit} · ${effect}`)
      button('保留结果', () => send({ type: 'pass' }), true)
      button('重掷一次', () => send({ type: 'roll' }))
      return
    }
    decision(card, `来自${game.players[source].name} · ${effect}`)
    button('掷骰判定', () => send({ type: 'roll' }))
    return
  }
  if (game.phase === 'setup' && !selected.size) {
    const first = game.players.length === 2 ? (game.viewer === game.firstSeat ? '你先手 · ' : '对方先手 · ') : ''
    if (game.actor !== game.viewer) {
      const waiting = first ? '等待对方确认' : `等待其余 ${game.setupPending.length} 人确认`
      return decision('已完成初始化', first + waiting)
    }
    const choice = game.actions.find(a => a.type === 'confirmSetup' && a.effect === draftEffect)
    const hint = draftEffect ? `已选 · ${effects[draftEffect].timing}` : '从五种效果中选一种'
    decision('初始化', first + hint + (has('equip') ? '，可装备' : ''))
    button(choice ? '改选效果' : '选择效果', () => showEffects(true), !!choice)
    button('完成初始化', () => send(choice!)).disabled = !choice
    return
  }
  if (game.actor !== game.viewer) {
    let title = `${current.name}的回合`
    if (game.phase === 'rescue') title = `等待${game.players[game.actor!].name}救援`
    if (game.phase === 'dodge') title = `${target!.name}响应中`
    if (game.phase === 'armor') title = '护心镜'
    if (game.phase === 'bow') title = '麒麟弓'
    if (game.phase === 'armor' || game.phase === 'bow') return decision(title, `等待${game.players[game.actor!].name}选择`)
    if (game.phase === 'discard') title = `${current.name}弃牌`
    if (game.phase === 'trick') {
      decision(game.trick!, `等待${target!.name}响应`)
      return
    }
    decision(title, game.log.at(-1)!.text)
    return
  }

  if (usingSpear) return showSpear()
  if (usingEffect) return showActivation()
  if (game.phase === 'prepare' || game.phase === 'pierce') return showDiscard()
  if (game.phase === 'armor') {
    decision('护心镜', `弃置防具，抵消本次 ${game.attackDamage} 点伤害？`)
    button('承受伤害', () => send({ type: 'pass' }), true)
    button('弃置护心镜', () => send({ type: 'mirror' }))
    return
  }
  if (game.phase === 'bow') {
    decision('麒麟弓', `可弃置${target!.name}的一匹坐骑`)
    button('放弃', () => send({ type: 'pass' }), true)
    for (const action of game.actions) {
      if (action.type === 'dismount') button(`弃置${action.card}`, () => send(action))
    }
    return
  }
  if (game.phase === 'discard' || (game.phase === 'trick' && (game.trick === '围营' || game.trick === '卸甲'))) return showDiscard()
  if (game.phase === 'trick') return showTrickResponse()
  if (game.phase === 'dodge') {
    const piercing = game.ignoreArmor && me.armor
    const hint = piercing ? `${game.attackWeapon === '青釭剑' ? '青釭剑' : '本次'}无视防具，伤害 ${game.attackDamage} 点`
      : `${current.name}对你出杀，伤害 ${game.attackDamage} 点`
    decision('遭到攻击', hint)
    button(!piercing && me.armor === '护心镜' && me.disabled !== me.armor ? '不出闪' : '承受伤害', () => send({ type: 'pass' }), true)
    responseButton('闪')
    return
  }
  if (game.phase === 'rescue') {
    const recipient = target === me ? '你已濒死' : `${target!.name}濒死`
    decision(target === me ? '濒死自救' : '濒死救援', `${recipient}，一张桃或酒即可救回`)
    button('放弃救援', () => send({ type: 'pass' }), true)
    for (const card of ['桃', '酒'] as const) {
      const action = rescueAction(card)
      button(`使用${card}`, () => send(action!)).disabled = !action
    }
    return
  }
  const card = game.hand[[...selected][0]]
  if (card === '杀' || card === '闪' || card === '酒') {
    if (selected.size === 2) decision('酒与杀', `点击高亮头像，基础伤害 ${game.boosted ? 3 : 2} 点`)
    else if (card === '闪') decision('闪当杀', '点击目标出杀，可加选酒')
    else if (card === '酒') decision('酒', '再选择一张「杀」一起打出')
    else decision('选择目标', playable('酒') ? '点击头像出杀，或加选酒增强伤害' : '点击高亮头像使用「杀」')
    button('取消选择', clearSelection, true)
  } else if (card === '桃') {
    decision('回复体力', `当前体力 ${me.hp} / ${me.maxHp}`)
    button('取消', clearSelection, true)
    button('使用桃', () => send({ type: 'heal' }))
  } else if (isWeapon(card) || isArmor(card) || card === '赤兔' || card === '的卢') {
    const replacing = isWeapon(card) ? me.weapon : isArmor(card) ? me.armor : me.mounts.find(c => c === card)
    decision(card, replacing === card ? '已装备同名牌，替换后原牌弃置' : cardLabel(card))
    button('取消选择', clearSelection, true)
    button(replacing ? '确认替换' : '确认装备', () => send({ type: 'equip', card }))
  } else if (card) {
    const single = game.actions.find(a => a.type === 'trick' && a.card === card && a.target === undefined)
    decision(card, cardLabel(card))
    button('取消选择', clearSelection, true)
    if (single) button('确认使用', () => send(single))
    if (card === '闪电') {
      const self = actionFor(game.viewer)
      if (self) button('对自己使用', () => send(self))
    }
  } else {
    const last = game.log.at(-1)!
    const prompt = game.actions.some(a => a.type !== 'end' && a.type !== 'unequip') ? '请选择手牌' : '暂无可用手牌'
    const hint = game.boosted ? '本阶段主动出杀伤害加 1'
      : me.effect === 'doubleAttack' && game.attackLimit !== null ? `本回合还可出 ${Math.max(0, game.attackLimit - game.attacks)} 张杀`
      : game.attacks || last.private ? last.text : prompt
    decision('你的回合', hint)
    if (has('activate') || has('activateGear')) button('发动效果', () => {
      if (!has('activate')) return chooseEffectGear()
      usingEffect = true
      refreshCards()
    })
    button('结束出牌', () => send({ type: 'end' }))
    if (has('unequip')) button('弃置装备', () => chooseEquipment(game.viewer), true)
    spearButton()
  }
}

function clearSelection() {
  usingSpear = false
  usingEffect = false
  selected.clear()
  refreshCards()
}

function refreshCards() {
  showHand()
  showPlayers()
  showDecision()
}

function choose(index: number) {
  if (busy || table.dataset.screen !== 'playing' || game.actor !== game.viewer) return
  const card = game.hand[index]
  if (!selected.has(index) && !playable(card)) {
    if (game.phase === 'play' && !selected.size && !usingEffect) {
      const attackReason = game.attackLimit !== null && game.attacks >= game.attackLimit ? '本回合用杀次数已用完' : '攻击范围内没有目标'
      const reasons: Partial<Record<Card, string>> = {
        闪: game.players[game.viewer].effect === 'swap' ? attackReason : '需要响应时才可使用「闪」', 桃: '体力已满', 杀: attackReason,
        酒: has('spear') ? '先发动丈八蛇矛，再加选酒' : game.hand.includes('杀') ? attackReason : '出牌时需与「杀」一起使用',
        围营: '攻击范围内没有目标',
        顺手牵羊: '其他玩家都没有手牌',
        卸甲: '其他玩家都没有装备',
        驰援: '没有其他受伤的玩家',
      }
      byId('hint').textContent = reasons[card] ?? cardLabel(card)
    }
    return
  }
  if (!usingSpear && !usingEffect) {
    if (game.phase === 'rescue') return send(rescueAction(card)!)
    if (card === '无懈可击' && !has('discard')) return counter()
    const response = game.actions.find(a => responseCard(a) === card)
    if (response) return send(response)
  }
  if (usingSpear) {
    if (!selected.delete(index)) selected.add(index)
  } else if (usingEffect) {
    if (!selected.delete(index)) {
      if (game.players[game.viewer].effect !== 'exchange') selected.clear()
      if (selected.size < 2) selected.add(index)
    }
  } else if (!selected.delete(index)) {
    if (game.phase === 'play' || game.phase === 'setup') {
      // 酒和杀可以任意顺序选中，同名牌只能选一张。
      const partners = card === '酒' ? ['杀', '闪'] : card === '杀' || card === '闪' ? ['酒'] : []
      for (const i of selected) if (!partners.includes(game.hand[i])) selected.delete(i)
    } else if (discardCount() === 1) selected.clear()
    else if (selected.size >= discardCount()) return
    selected.add(index)
  }
  showHand()
  showPlayers()
  showDecision()
  byId('hand').querySelectorAll('button')[index].focus({ preventScroll: true })
}

function roundLabel(round: number) {
  return round === 0 ? '初始化' : `第 ${round} 轮`
}

function showLog() {
  byId('log').innerHTML = game.log.toReversed().map(entry =>
    `<li><span>${roundLabel(entry.round)}</span>${entry.text}</li>`).join('')
}

function showSize(size: number) {
  table.dataset.size = String(size)
  byId('size').textContent = size === 2 ? '单挑' : size === 5 ? '五人局' : '八人局'
  document.title = `山河局 · ${byId('size').textContent}`
}

function render(keepSelection = false) {
  table.dataset.screen = 'playing'
  if (game.players[game.viewer].left || (game.mode === 'local' && game.winner)) chat.hide()
  else chat.update(game, game.messages)
  showSize(game.players.length)
  byId('round-label').textContent = roundLabel(game.round)
  byId('deck').textContent = String(game.deckCount)
  byId('discard').textContent = String(game.discardCount)
  const role = game.players[game.viewer].role
  byId('goal').textContent = role ? `你的身份是${role}，目标是${goals[role]}。` : `本局由${game.players[game.firstSeat].name}先手。`
  byId('loadout').innerHTML = game.players.flatMap(player => {
    const delays = player.judgments.map(j => `${j.card}（来自${game.players[j.source].name}）`)
    const items = [player.weapon, player.armor, ...player.mounts, ...delays].filter(Boolean)
    const label = player.name === player.character ? player.name : `${player.name}（${player.character}）`
    return items.length || player.name !== player.character ? [`<b>${label}</b>　${items.join('、')}`] : []
  }).join('<br>')
  if (keepSelection) refreshCards()
  else clearSelection()
  if (dialog('history').open) showLog()
  if (dialog('effects').open && !(keepSelection && dialog('effects').dataset.choosing === 'true')) showEffects()
}

function showLobby(room: Lobby) {
  table.dataset.screen = 'waiting'
  showSize(room.size)
  byId('joined').textContent = `已入座 ${room.joined} / ${room.size}`
  byId('seats').innerHTML = Array.from({ length: room.size }, (_, seat) => {
    const picture = seat < room.joined ? portrait(seat) : '<span class="vacant">待加入</span>'
    const name = room.names[seat] ?? `${seat + 1} 号位`
    return `<div${seat === room.viewer ? ' class="mine"' : ''}>${picture}<span title="${name}">${name}</span></div>`
  }).join('')
  const link = byId('link') as HTMLInputElement
  if (!link.value) {
    link.value = location.href
    if (['localhost', '127.0.0.1'].includes(location.hostname)) {
      byId('share-tip').textContent = '此链接限本机使用。跨设备请运行 npm run lan，从局域网地址开房。'
    }
  }
}

function conceal() {
  chat.hide()
  effectTip.hidden = true
  effectTip.replaceChildren()
  dialog('effects').close()
  dialog('disarm').close()
  for (const id of ['effects-hint', 'effect-list', 'disarm-options']) byId(id).replaceChildren()
  dialog('history').close()
  byId('log').replaceChildren()
  selected.clear()
  for (const id of ['self', 'rivals', 'hand', 'goal', 'loadout', 'my-effect']) byId(id).replaceChildren()
  table.dataset.screen = 'message'
}

function showCountdown(milliseconds: number) {
  window.clearInterval(countdown)
  const label = byId('countdown')
  label.textContent = ''
  byId('decision').toggleAttribute('data-counter', milliseconds > 0)
  if (!milliseconds) return
  const end = performance.now() + milliseconds
  function tick() {
    const seconds = Math.max(0, Math.ceil((end - performance.now()) / 1000))
    label.textContent = `${seconds} 秒`
    if (!seconds) window.clearInterval(countdown)
  }
  countdown = window.setInterval(tick, 200)
  tick()
}

let rollTimer: number | undefined
function showRoll(roll: NonNullable<GameView['lastRoll']>) {
  const banner = byId('roll')
  const suit = { 红桃: '♥', 方块: '♦', 梅花: '♣', 黑桃: '♠' }[roll.suit]
  banner.innerHTML = `${game.players[roll.seat].name} · ${roll.card} <b>${suit} ${roll.suit}</b> ${roll.result}`
  banner.hidden = false
  window.clearTimeout(rollTimer)
  rollTimer = window.setTimeout(() => { banner.hidden = true }, 4000)
}

function showState(state: Lobby | Table) {
  dialog('disarm').close()
  byId('leave').hidden = state.mode !== 'online' ||
    (!('joined' in state) && (!!state.winner || !state.players[state.viewer].alive))
  if ('joined' in state) {
    showLobby(state)
    return
  }
  if (!game && state.mode === 'local') {
    for (const player of state.players) {
      const field = player.seat === 0 ? username : seatInputs[player.seat - 1]
      field.value = player.name === player.character ? '' : player.name
    }
  }
  const switching = game?.viewer !== state.viewer || table.dataset.screen !== 'playing'
  if (game?.viewer !== state.viewer || state.phase !== 'setup') draftEffect = null
  if (game?.viewer !== state.viewer) favicon.href = seatIcons[state.viewer]
  const keepSelection = !switching && state.setupPending.includes(state.viewer) &&
    game.phase === 'setup' && game.hand.length === state.hand.length
  const rolled = state.lastRoll && state.lastRoll.version > (game?.version ?? state.version - 1)
  game = state
  if (rolled) showRoll(state.lastRoll!)
  showCountdown(game.counterMs)
  if (switching && game.mode === 'local' && !game.winner) {
    conceal()
    const player = game.players[game.viewer]
    const prompt = game.phase === 'setup' ? '初始化' : game.phase === 'judge' ? '判定' : game.phase === 'play' ? '出牌' : '响应'
    decision(`轮到${player.name}`, `请交给 ${player.seat + 1} 号位${prompt}`)
    button('查看手牌', () => render())
  } else {
    render(keepSelection)
  }
}

function randomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function request(path: string, key: string, body?: object) {
  const headers = {
    Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
    'X-Chat-Id': String(chat.lastId()),
  }
  return fetch(path, {
    headers, method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  })
}

function showError(message: string, retry: () => void) {
  conceal()
  showCountdown(0)
  decision('暂时无法进入', message)
  button('重试', retry)
}

async function start(nextMode: Mode, size: number) {
  if (busy) return
  if (!validName(username)) return
  const names = [username.value.trim()]
  if (nextMode === 'local') {
    for (const field of seatInputs.slice(0, size - 1)) {
      if (!validName(field, names)) return
      names.push(field.value.trim())
    }
  }
  busy = true
  window.clearTimeout(timer)
  dialog('new').close()
  try {
    const key = randomKey()
    const response = await request('/api/games', key, { size, mode: nextMode, username: names[0], localNames: names.slice(1) })
    if (!response.ok) throw new Error()
    const { id } = await response.json()
    localStorage.setItem('username', names[0])
    sessionStorage.setItem(id, key)
    location.assign(`?room=${id}`)
  } catch {
    busy = false
    showError('无法创建对局', () => start(nextMode, size))
  }
}

async function sync(route: 'view' | 'join' | 'actions' | 'leave', action?: Action): Promise<void> {
  if (!roomId || busy) return
  const joining = route === 'join' && table.dataset.screen === 'joining'
  if (joining && !validName(username)) return
  busy = true
  window.clearTimeout(timer)
  const key = sessionStorage.getItem(roomId) ?? randomKey()
  sessionStorage.setItem(roomId, key)
  try {
    const body = action ? { version: game.version, action } : route === 'view' ? undefined : route === 'join' ? { username: username.value.trim() } : {}
    const response = await request(`/api/games/${encodeURIComponent(roomId)}/${route}`, key, body)
    if (response.status === 409 && route === 'actions') {
      busy = false
      return sync('view')
    }
    if (!response.ok) {
      const { error } = await response.json()
      if (route === 'join' && response.status === 400) {
        sessionStorage.removeItem(roomId)
        showJoin(error)
        return
      }
      conceal()
      showCountdown(0)
      decision('无法加入', error)
      button('返回首页', () => location.assign('/'))
      return
    }
    if (route === 'leave') {
      location.replace('/')
      return
    }
    const state: Lobby | Table = await response.json()
    if (nameField.parentElement === byId('decision')) byId('home').append(nameField)
    if ('joined' in state || state.version !== game?.version || table.dataset.screen !== 'playing') {
      showState(state)
    } else {
      chat.receive(state.messages)
    }
    if ('joined' in state || (state.mode === 'online' && !state.players[state.viewer].left)) {
      const delay = 'joined' in state || state.actor !== state.viewer ? 900 : 1500
      const remaining = 'joined' in state || state.phase !== 'counter' ? delay : state.counterMs + 20
      timer = window.setTimeout(() => sync('view'), Math.min(delay, remaining))
    } else if (state.mode === 'local' && state.phase === 'counter') {
      timer = window.setTimeout(() => sync('view'), state.counterMs + 20)
    }
  } catch {
    const reconnect = () => sync(route === 'join' ? 'join' : 'view')
    showError('连接中断，正在尝试重连', reconnect)
    timer = window.setTimeout(reconnect, 2000)
  } finally {
    busy = false
  }
}

function send(action: Action) {
  return sync('actions', action)
}

function selectMode(value: Mode) {
  mode = value
  localNames.hidden = mode !== 'local'
  byId('mode-info').after(nameField)
  for (const option of document.querySelectorAll<HTMLButtonElement>('#new [data-mode]')) {
    option.setAttribute('aria-pressed', String(option.dataset.mode === mode))
  }
  byId('mode-info').textContent = mode === 'local'
    ? '同机轮流操作，交接时隐藏手牌。你的用户名用于 1 号位。'
    : '创建房间并分享链接，每人用自己的浏览器入座。'
  if (!dialog('new').open) dialog('new').showModal()
}

byId('hand').onclick = event => {
  const card = (event.target as Element).closest<HTMLElement>('[data-index]')
  if (card) choose(Number(card.dataset.index))
}
function pickAction(title: string, hint: string, choices: [string, Action][]) {
  const picker = dialog('disarm')
  byId('disarm-title').textContent = title
  byId('disarm-hint').textContent = hint
  const options = byId('disarm-options')
  options.replaceChildren()
  for (const [label, choice] of choices) {
    const item = document.createElement('button')
    item.textContent = label
    item.onclick = () => {
      picker.close()
      send(choice)
    }
    options.append(item)
  }
  picker.showModal()
}

function chooseEquipment(seat: number) {
  const own = seat === game.viewer
  const player = game.players[seat]
  const options: [string, Action][] = []
  for (const choice of game.actions) {
    const card = own ? (choice.type === 'unequip' && choice.card)
      : (choice.type === 'trick' && choice.target === seat && choice.equipment)
    if (!card) continue
    let label = own ? `弃置${card}` : card
    if (own && card === '白银狮子' && player.hp < player.maxHp) label += '（回复 1 点体力）'
    options.push([label, choice])
  }
  pickAction(own ? '弃置装备' : `卸甲 · ${player.name}`,
    own ? '选中的装备将直接进入弃牌堆。' : '选择要卸下的装备。对方可以弃置 2 张手牌保留它。', options)
}

byId('rivals').onclick = event => {
  const target = (event.target as Element).closest<HTMLElement>('[data-seat]')
  if (!target) return
  const seat = Number(target.dataset.seat)
  const action = actionFor(seat)
  if (action?.type === 'trick' && action.card === '卸甲') return chooseEquipment(seat)
  if (action) send(action)
}
for (const opener of document.querySelectorAll<HTMLButtonElement>('[data-dialog]')) {
  opener.onclick = () => {
    const id = opener.dataset.dialog!
    if (id === 'new') return selectMode(game?.mode ?? 'online')
    if (id === 'history') showLog()
    dialog(id).showModal()
  }
}
for (const option of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
  option.onclick = () => selectMode(option.dataset.mode as Mode)
}
for (const option of document.querySelectorAll<HTMLButtonElement>('button[data-size]')) {
  option.onclick = () => start(mode, Number(option.dataset.size))
}
byId('leave').onclick = () => {
  if (busy || !confirm('确定退出房间？已开始的对局将无法重新入座。')) return
  dialog('new').close()
  sync('leave')
}
byId('copy').onclick = async () => {
  const link = byId('link') as HTMLInputElement
  try {
    await navigator.clipboard.writeText(link.value)
    byId('share-tip').textContent = '链接已复制，人齐后自动开局。'
  } catch {
    link.select()
    byId('share-tip').textContent = '链接已选中，请复制后发给其他玩家。'
  }
}
document.addEventListener('keydown', event => {
  if (!event.defaultPrevented && event.key === 'Escape' && (selected.size || usingSpear || usingEffect) && !document.querySelector('dialog[open]')) clearSelection()
})

function showJoin(hint = '加入好友的牌局') {
  table.dataset.screen = 'joining'
  decision('多人联机', hint)
  byId('controls').before(nameField)
  button('加入房间', () => sync('join'))
}

if (roomId) {
  table.dataset.screen = 'message'
  if (sessionStorage.getItem(roomId)) {
    sync('join')
  } else {
    showJoin()
  }
}
