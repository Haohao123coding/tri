import type { Action, Card, GameView, Role } from '../game.ts'
import seal from './art/seal-playing.svg?raw'

type Mode = 'online' | 'local'
type Table = GameView & { id: string, mode: Mode }
type Lobby = { id: string, mode: 'online', size: number, joined: number, viewer: number }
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
  整军: '摸 3 张牌，再从全部手牌中弃 2 张',
  合粮: '选择一名其他玩家，各摸 1 张，不能被抵消',
  围营: '范围内的目标弃 1 张牌，或让你摸 2 张',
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
const table = byId('table')
const roomId = new URLSearchParams(location.search).get('room')

function has(type: Action['type']) {
  return game.actions.some(action => action.type === type)
}

function actionFor(seat: number) {
  const cards = [...selected].map(i => game.hand[i])
  return game.actions.find(action => {
    if (action.type === 'attack') {
      return action.target === seat && cards.includes('杀') && !!action.wine === cards.includes('酒')
    }
    return action.type === 'trick' && action.card === cards[0] && action.target === seat
  })
}

function portrait(seat: number, mounts: Player['mounts'] = []) {
  const index = art[seat]
  const position = `${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 100}%`
  const badges = mounts.map(card => `<span data-mount="${card}" title="${labels[card]}">${card}</span>`).join('')
  return `<span class="portrait" style="background-position:${position}">${badges ? `<span class="mounts">${badges}</span>` : ''}</span>`
}

function health(player: Player) {
  if (player.left) return '<span class="dead">已退出</span>'
  if (!player.alive) return '<span class="dead">阵亡</span>'
  if (player.hp <= 0) return '<span class="dead">濒死</span>'
  const hearts = Array.from({ length: player.maxHp }, (_, i) =>
    `<span class="${i < player.hp ? '' : 'empty'}">${icon('heart')}</span>`)
  return `<span class="health" aria-label="体力 ${player.hp} / ${player.maxHp}">${hearts.join('')}</span>`
}

function showPlayers() {
  const me = game.players[game.viewer]
  const rivals = [...game.players.slice(game.viewer + 1), ...game.players.slice(0, game.viewer)]
  byId('self').classList.toggle('out', !me.alive)
  const showDistance = game.phase === 'play' && [...selected].some(i => ['杀', '围营'].includes(game.hand[i]))
  byId('self').innerHTML = `${portrait(me.seat, me.mounts)}
    <div><span class="identity">${me.role}</span><strong>${me.name}</strong>${health(me)}</div>`
  byId('rivals').innerHTML = rivals.map(player => {
    const { seat, name, alive, handCount, role } = player
    const target = actionFor(seat)
    const active = alive && !game.winner && (game.turn === seat || game.actor === seat)
    const state = [active && 'active', target && 'target', !alive && 'out'].filter(Boolean).join(' ')
    const status = player.left ? '已退出' : '阵亡'
    const description = `${name}，${role ?? '身份未知'}，${alive ? `体力 ${player.hp}，手牌 ${handCount} 张` : status}`
    const details = [...player.mounts, player.distance !== null && `距离 ${player.distance}`].filter(Boolean).join('，')
    return `<button class="player ${state}" data-seat="${seat}" ${target ? '' : 'disabled'}
        aria-label="${target ? '选择目标' : ''}${description}${details ? '，' + details : ''}">
        ${portrait(seat, player.mounts)}
        <span class="badge ${role ? 'known' : ''}">${role ?? '?'}</span>
        ${showDistance && player.distance !== null ? `<span class="distance">距${player.distance}</span>` : ''}
        <strong>${name}</strong>
        <span class="count">${icon('cards')}${handCount}</span>
        ${health(player)}
      </button>`
  }).join('')
}

function rescueAction(card: Card) {
  if (card !== '桃' && card !== '酒') return
  return game.actions.find(a => a.type === 'rescue' && !!a.wine === (card === '酒'))
}

function playable(card: Card) {
  if (has('discard')) return true
  if (game.phase === 'rescue') return !!rescueAction(card)
  if (card === '无懈可击') return has('counter')
  if (game.phase === 'trick') return game.actions.some(a => a.type === 'respond' && a.card === card)
  if (card === '杀') return has('attack')
  if (card === '闪') return has('dodge')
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
    return `<button class="card${card.length > 1 ? ' tactic' : ''}" data-card="${card}" data-index="${i}" style="${style}"
        aria-label="${card}" aria-pressed="${selected.has(i)}"
        aria-disabled="${!playable(card)}" title="${card} · ${labels[card]}"></button>`
  }).join('')
}

function decision(title: string, hint: string) {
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

function counterButton() {
  button('打出无懈可击', () => send({ type: 'counter' })).disabled = !has('counter')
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
  if (game.trick === '围营') return 1
  if (game.trick === '整军') return 2
  return game.hand.length - game.players[game.viewer].hp
}

function showDiscard() {
  const count = discardCount()
  const cards = [...selected].map(i => game.hand[i]).sort()
  const match = game.actions.find(action => action.type === 'discard' &&
    action.cards.length === cards.length && action.cards.toSorted().every((card, i) => card === cards[i]))
  if (game.trick === '围营') {
    const user = game.players[game.turn].name
    decision('围营', `弃置 1 张手牌，或让${user}摸 2 张牌`)
    button('让对方摸牌', () => send({ type: 'pass' }), true)
  } else {
    decision(game.trick ?? '弃牌阶段', `需弃 ${count} 张，已选 ${selected.size} 张`)
  }
  button('确认弃牌', () => send(match!)).disabled = !match
  if (game.trick === '围营' && !game.counterDepth) counterButton()
}

function showTrickResponse() {
  const card = game.trick!
  const required = card === '万箭齐发' ? '闪' : '杀'
  const opponent = game.viewer === game.turn ? game.targets[0] : game.turn
  const name = game.players[opponent].name
  const response = game.actions.find(action => action.type === 'respond')
  const allowCounter = card !== '决斗' && !game.counterDepth
  const duel = card === '决斗'
  const hint = allowCounter ? `应对${name}，可出${required}或无懈可击` : `应对${name}，请打出一张「${required}」`
  decision(card, hint)
  button('承受伤害', () => send({ type: 'pass' }), true)
  button(`打出${required}`, () => send(response!)).disabled = !response
  if (allowCounter) counterButton()
}

function showDecision() {
  const me = game.players[game.viewer]
  if (me.left) {
    decision('已退出本局', '此席位已停止参与对局')
    button('返回首页', () => location.assign('/'))
    return
  }
  const current = game.players[game.turn]
  const target = game.target === null ? null : game.players[game.target]
  if (game.winner) {
    const won = game.winner.includes(me.role!)
    const title = game.mode === 'local' ? '对局结束' : won ? '你赢了' : '你输了'
    decision(title, `${game.winner}获胜`)
    button('再来一局', () => start(game.mode, game.players.length))
    return
  }
  if (game.phase === 'counter') return showCounter()
  if (game.actor !== game.viewer) {
    let title = `${current.name}的回合`
    if (game.phase === 'rescue') title = `等待${game.players[game.actor!].name}救援`
    if (game.phase === 'dodge') title = `${target!.name}响应中`
    if (game.phase === 'discard') title = `${current.name}弃牌`
    if (game.phase === 'trick') {
      decision(game.trick!, `等待${target!.name}响应`)
      return
    }
    decision(title, game.log.at(-1)!.text)
    return
  }

  if (game.phase === 'discard' || (game.phase === 'trick' && game.trick === '围营')) return showDiscard()
  if (game.phase === 'trick') return showTrickResponse()
  if (game.phase === 'dodge') {
    const hint = game.attackDamage === 2 ? `${current.name}用酒和杀，将造成 2 点伤害`
      : `${current.name}对你使用了「杀」，是否打出「闪」？`
    decision('遭到攻击', hint)
    button('承受伤害', () => send({ type: 'pass' }), true)
    button('打出闪', () => send({ type: 'dodge' })).disabled = !has('dodge')
    return
  }
  if (game.phase === 'rescue') {
    const recipient = target === me ? '你已濒死' : `${target!.name}濒死`
    decision(target === me ? '濒死自救' : '濒死救援', `${recipient}，还需回复 ${1 - target!.hp} 点体力`)
    button('放弃救援', () => send({ type: 'pass' }), true)
    for (const card of ['桃', '酒'] as const) {
      const action = rescueAction(card)
      button(`使用${card}`, () => send(action!)).disabled = !action
    }
    return
  }
  const card = game.hand[[...selected][0]]
  if (card === '杀' || card === '酒') {
    if (selected.size === 2) decision('酒与杀', '点击高亮头像，造成 2 点伤害')
    else if (card === '酒') decision('酒', '再选择一张「杀」一起打出')
    else decision('选择目标', playable('酒') ? '点击头像出杀，或加选酒增强伤害' : '点击高亮头像使用「杀」')
    button('取消选择', clearSelection, true)
  } else if (card === '桃') {
    decision('回复体力', `当前体力 ${me.hp} / ${me.maxHp}`)
    button('取消', clearSelection, true)
    button('使用桃', () => send({ type: 'heal' }))
  } else if (card === '赤兔' || card === '的卢') {
    const replacing = me.mounts.includes(card)
    decision(card, replacing ? '已装备同名坐骑，替换后原牌弃置' : labels[card])
    button('取消选择', clearSelection, true)
    button(replacing ? '确认替换' : '确认装备', () => send({ type: 'equip', card }))
  } else if (card) {
    const single = game.actions.find(a => a.type === 'trick' && a.card === card && a.target === undefined)
    decision(card, labels[card])
    button('取消选择', clearSelection, true)
    if (single) button('确认使用', () => send(single))
  } else {
    const last = game.log.at(-1)!.text
    const prompt = game.actions.some(a => a.type !== 'end') ? '请选择手牌' : '暂无可用手牌'
    decision('你的回合', game.attacked ? last : prompt)
    button('结束出牌', () => send({ type: 'end' }))
  }
}

function clearSelection() {
  selected.clear()
  showHand()
  showPlayers()
  showDecision()
}

function choose(index: number) {
  if (busy || table.dataset.screen !== 'playing' || game.actor !== game.viewer) return
  const card = game.hand[index]
  if (!playable(card)) {
    if (game.phase === 'play' && !selected.size) {
      const attackReason = game.attacked ? '本回合已使用过「杀」' : '攻击范围内没有目标'
      const reasons: Partial<Record<Card, string>> = {
        闪: '需要响应时才可使用「闪」', 桃: '体力已满', 杀: attackReason,
        酒: game.hand.includes('杀') ? attackReason : '出牌时需与「杀」一起使用',
        围营: '攻击范围内没有目标',
      }
      byId('hint').textContent = reasons[card] ?? labels[card]
    }
    return
  }
  if (game.phase === 'dodge') return send({ type: 'dodge' })
  if (game.phase === 'rescue') return send(rescueAction(card)!)
  if (card === '无懈可击' && !has('discard')) return send({ type: 'counter' })
  if (game.phase === 'trick' && game.trick !== '围营') {
    return send(game.actions.find(a => a.type === 'respond')!)
  }
  if (selected.has(index)) selected.delete(index)
  else {
    if (game.phase === 'play') {
      // 酒和杀可以任意顺序选中，同名牌只能选一张。
      const partner = card === '酒' ? '杀' : card === '杀' ? '酒' : null
      for (const i of selected) if (game.hand[i] !== partner) selected.delete(i)
    } else if (game.trick === '围营') selected.clear()
    else if (selected.size >= discardCount()) return
    selected.add(index)
  }
  showHand()
  showPlayers()
  showDecision()
  byId('hand').querySelectorAll('button')[index].focus({ preventScroll: true })
}

function showLog() {
  byId('log').innerHTML = game.log.toReversed().map(entry =>
    `<li><span>第 ${entry.round} 轮</span>${entry.text}</li>`).join('')
}

function render() {
  table.dataset.screen = 'playing'
  const size = game.players.length
  byId('table').dataset.size = String(size)
  byId('size').textContent = size === 5 ? '五人局' : '八人局'
  byId('round').textContent = `第 ${game.round} 轮`
  byId('deck').textContent = String(game.deckCount)
  byId('discard').textContent = String(game.discardCount)
  const role = game.players[game.viewer].role!
  byId('goal').textContent = `你的身份是${role}，目标是${goals[role]}。`
  clearSelection()
  if (dialog('history').open) showLog()
}

function showLobby(room: Lobby) {
  table.dataset.screen = 'waiting'
  table.dataset.size = String(room.size)
  byId('size').textContent = room.size === 5 ? '五人局' : '八人局'
  byId('joined').textContent = `已入座 ${room.joined} / ${room.size}`
  byId('seats').innerHTML = Array.from({ length: room.size }, (_, seat) => {
    const picture = seat < room.joined ? portrait(seat) : '<span class="vacant">待加入</span>'
    return `<div>${picture}${seat === room.viewer ? '我' : `${seat + 1} 号位`}</div>`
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
  selected.clear()
  for (const id of ['self', 'rivals', 'hand', 'goal']) byId(id).replaceChildren()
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

function showState(state: Lobby | Table) {
  byId('leave').hidden = state.mode !== 'online' ||
    (!('joined' in state) && (!!state.winner || !state.players[state.viewer].alive))
  if ('joined' in state) {
    showLobby(state)
    return
  }
  const switching = game?.viewer !== state.viewer || table.dataset.screen !== 'playing'
  if (game?.viewer !== state.viewer) favicon.href = seatIcons[state.viewer]
  game = state
  showCountdown(game.counterMs)
  if (switching && game.mode === 'local' && !game.winner) {
    conceal()
    const player = game.players[game.viewer]
    const prompt = game.phase === 'play' ? '出牌' : '响应'
    decision(`轮到${player.name}`, `请交给 ${player.seat + 1} 号位${prompt}`)
    button('查看手牌', render)
  } else {
    render()
  }
}

function randomKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function request(path: string, key: string, body?: object) {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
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
  busy = true
  window.clearTimeout(timer)
  dialog('new').close()
  try {
    const key = randomKey()
    const response = await request('/api/games', key, { size, mode: nextMode })
    if (!response.ok) throw new Error()
    const { id } = await response.json()
    sessionStorage.setItem(id, key)
    location.assign(`?room=${id}`)
  } catch {
    busy = false
    showError('无法创建对局', () => start(nextMode, size))
  }
}

async function sync(route: 'view' | 'join' | 'actions' | 'leave', action?: Action): Promise<void> {
  if (!roomId || busy) return
  busy = true
  window.clearTimeout(timer)
  const key = sessionStorage.getItem(roomId) ?? randomKey()
  sessionStorage.setItem(roomId, key)
  try {
    const body = action ? { version: game.version, action } : route === 'view' ? undefined : {}
    const response = await request(`/api/games/${encodeURIComponent(roomId)}/${route}`, key, body)
    if (response.status === 409 && route === 'actions') {
      busy = false
      return sync('view')
    }
    if (!response.ok) {
      const { error } = await response.json()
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
    if ('joined' in state || state.version !== game?.version || table.dataset.screen !== 'playing') {
      showState(state)
    }
    if ('joined' in state || (state.mode === 'online' && !state.winner && !state.players[state.viewer].left)) {
      const delay = 'joined' in state || state.actor !== state.viewer ? 900 : 5000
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
  for (const option of document.querySelectorAll<HTMLButtonElement>('#new [data-mode]')) {
    option.setAttribute('aria-pressed', String(option.dataset.mode === mode))
  }
  byId('mode-info').textContent = mode === 'local'
    ? '在同一台设备上轮流操作，交接时隐藏手牌和身份。'
    : '创建房间并分享链接，每人用自己的浏览器入座。'
  if (!dialog('new').open) dialog('new').showModal()
}

byId('hand').onclick = event => {
  const card = (event.target as Element).closest<HTMLElement>('[data-index]')
  if (card) choose(Number(card.dataset.index))
}
byId('rivals').onclick = event => {
  const target = (event.target as Element).closest<HTMLElement>('[data-seat]')
  if (!target) return
  const action = actionFor(Number(target.dataset.seat))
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
  if (event.key === 'Escape' && selected.size && !document.querySelector('dialog[open]')) clearSelection()
})

if (roomId) {
  table.dataset.screen = 'message'
  if (sessionStorage.getItem(roomId)) {
    sync('join')
  } else {
    decision('多人联机', '加入好友的牌局')
    button('加入房间', () => sync('join'))
  }
}
