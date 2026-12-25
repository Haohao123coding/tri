import type { Action, Card, GameView, Role } from '../game.ts'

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
const labels: Record<Card, string> = {
  杀: '选择一名相邻玩家进行攻击',
  闪: '受到攻击时抵消伤害',
  桃: '回复一点体力，或救援濒死玩家',
}

let game: Table
let busy = false
let mode: Mode = 'local'
let timer: number | undefined
const selected = new Set<number>()
const table = byId('table')
const roomId = new URLSearchParams(location.search).get('room')

function has(type: Action['type']) {
  return game.actions.some(action => action.type === type)
}

function attackFor(seat: number) {
  return game.actions.find(action => action.type === 'attack' && action.target === seat)
}

function portrait(seat: number) {
  const index = art[seat]
  const position = `${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 100}%`
  return `<span class="portrait" style="background-position:${position}"></span>`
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
  byId('self').innerHTML = `${portrait(me.seat)}
    <div><span class="identity">${me.role}</span><strong>${me.name}</strong>${health(me)}</div>`
  const picking = game.phase === 'play' && selectedCard() === '杀'
  byId('rivals').innerHTML = rivals.map(player => {
    const { seat, name, alive, handCount, role } = player
    const target = picking && attackFor(seat)
    const active = alive && (game.actor === seat || (game.turn === seat && !game.winner))
    const state = [active && 'active', target && 'target', !alive && 'out'].filter(Boolean).join(' ')
    const status = player.left ? '已退出' : '阵亡'
    const description = `${name}，${role ?? '身份未知'}，${alive ? `体力 ${player.hp}，手牌 ${handCount} 张` : status}`
    return `<button class="player ${state}" data-seat="${seat}" ${target ? '' : 'disabled'}
        aria-label="${target ? '攻击' : ''}${description}">
        ${portrait(seat)}
        <span class="badge ${role ? 'known' : ''}">${role ?? '?'}</span>
        <strong>${name}</strong>
        <span class="count">${icon('cards')}${handCount}</span>
        ${health(player)}
      </button>`
  }).join('')
}

function selectedCard() {
  return game.hand[[...selected][0]]
}

function playable(card: Card) {
  if (has('discard')) return true
  if (card === '杀') return has('attack')
  if (card === '闪') return has('dodge')
  return has('heal') || has('rescue')
}

function showHand() {
  const hand = byId('hand')
  const count = game.hand.length
  hand.style.setProperty('--gaps', String(count - 1))
  hand.classList.toggle('crowded', count > 6)
  hand.innerHTML = game.hand.map((card, i) => {
    const offset = (i - (count - 1) / 2) / Math.max(2.5, (count - 1) / 2)
    const style = `--angle:${offset * 7}deg; --drop:${offset ** 2 * 8}%;`
    return `<button class="card" data-card="${card}" data-index="${i}" style="${style}"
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
  if (game.actor !== game.viewer) {
    let title = `${current.name}的回合`
    if (game.phase === 'rescue') title = `等待${game.players[game.actor!].name}救援`
    if (game.phase === 'dodge') title = `${target!.name}响应中`
    if (game.phase === 'discard') title = `${current.name}弃牌`
    decision(title, game.log.at(-1)!.text)
    return
  }

  if (game.phase === 'discard') {
    const count = game.hand.length - me.hp
    decision('弃牌阶段', `需弃 ${count} 张，已选 ${selected.size} 张`)
    const cards = [...selected].map(i => game.hand[i]).sort(cardOrder)
    const match = game.actions.find(action => action.type === 'discard' &&
      action.cards.length === cards.length &&
      action.cards.every((card, i) => card === cards[i]))
    button('确认弃牌', () => send(match!)).disabled = !match
    return
  }
  if (game.phase === 'dodge' || game.phase === 'rescue') {
    const dodge = game.phase === 'dodge'
    const title = dodge ? '遭到攻击' : '濒死救援'
    const hint = dodge ? `${current.name}对你使用了「杀」，是否打出「闪」？` : `${target!.name}濒死，是否用「桃」救援？`
    decision(title, hint)
    button(dodge ? '承受伤害' : '放弃救援', () => send({ type: 'pass' }), true)
    const response = game.phase
    button(dodge ? '打出闪' : '使用桃', () => send({ type: response })).disabled = !has(response)
    return
  }
  if (selectedCard() === '杀') {
    decision('选择目标', '点击高亮头像使用「杀」')
    button('取消选择', clearSelection, true)
  } else if (selectedCard() === '桃') {
    decision('回复体力', `当前体力 ${me.hp} / ${me.maxHp}`)
    button('取消', clearSelection, true)
    button('使用桃', () => send({ type: 'heal' }))
  } else {
    const last = game.log.at(-1)!.text
    const prompt = has('attack') || has('heal') ? '请选择手牌' : '暂无可用手牌'
    decision('你的回合', game.attacked ? last : prompt)
    button('结束出牌', () => send({ type: 'end' }))
  }
}

function cardOrder(a: Card, b: Card) {
  return '杀闪桃'.indexOf(a) - '杀闪桃'.indexOf(b)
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
      byId('hint').textContent = { 闪: '受到攻击时才可使用「闪」', 桃: '体力已满', 杀: '本回合已使用过「杀」' }[card]
    }
    return
  }
  if (game.phase === 'dodge' || game.phase === 'rescue') {
    send({ type: game.phase })
    return
  }
  if (selected.has(index)) selected.delete(index)
  else {
    if (game.phase === 'play') selected.clear()
    if (game.phase === 'discard' && selected.size >= game.hand.length - game.players[game.viewer].hp) return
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

function showState(state: Lobby | Table) {
  byId('leave').hidden = state.mode !== 'online' ||
    (!('joined' in state) && (!!state.winner || !state.players[state.viewer].alive))
  if ('joined' in state) {
    showLobby(state)
    return
  }
  const switching = game?.viewer !== state.viewer || table.dataset.screen !== 'playing'
  game = state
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
      timer = window.setTimeout(() => sync('view'), delay)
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
  const attack = attackFor(Number(target?.dataset.seat))
  if (attack && selectedCard() === '杀') send(attack)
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
