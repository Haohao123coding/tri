import { isDeepStrictEqual } from 'node:util'
import { characters } from './names.ts'
import { isArmor, isEquipment, isWeapon, weaponRange, type Armor, type Equipment, type Mount, type Weapon } from './equipment.ts'
import { effects, effectIds, type Effect } from './effects.ts'

export type Role = '主公' | '忠臣' | '反贼' | '内奸'
export type GameSize = 2 | 5 | 8
const delayed = ['乐不思蜀', '闪电'] as const
type Delayed = typeof delayed[number]
const suits = ['红桃', '方块', '梅花', '黑桃'] as const
const tricks = ['整军', '合粮', '围营', '决斗', '南蛮入侵', '万箭齐发', '无懈可击', '顺手牵羊', '卸甲', '驰援', ...delayed] as const
type Trick = typeof tricks[number]
type PlayableTrick = Exclude<Trick, '无懈可击'>
type Basic = '杀' | '闪' | '桃' | '酒'
export type Card = Basic | Trick | Equipment
type Winner = '主公与忠臣' | '反贼' | '内奸' | { seat: number | null }
type Phase = 'setup' | 'prepare' | 'judge' | 'reroll' | 'play' | 'pierce' | 'dodge' | 'armor' | 'bow' | 'rescue' | 'discard' | 'counter' | 'trick' | 'over'

export type Action =
  | { type: 'confirmSetup', effect: Effect }
  | { type: 'activate', cards: Card[] }
  | { type: 'activateGear', card: Equipment }
  | { type: 'roll' }
  | { type: 'equip', card: Equipment }
  | { type: 'unequip', card: Equipment }
  | { type: 'dismount', card: Mount }
  | { type: 'mirror' }
  | { type: 'spear', cards: Card[], target?: number, wine?: true }
  | { type: 'attack', target: number, wine?: true, via?: '闪' }
  | { type: 'rescue', wine?: true }
  | { type: 'trick', card: PlayableTrick, target?: number, equipment?: Equipment }
  | { type: 'respond', card: '杀' | '闪', via?: Card }
  | { type: 'dodge', via?: Card }
  | { type: 'counter', cost?: Basic }
  | { type: 'discard', cards: Card[] }
  | { type: 'heal' | 'pass' | 'end' }

interface PendingTrick {
  card: PlayableTrick
  equipment?: Equipment
  targets: number[]
  counters: number // 整张锦囊结算完后一起弃置
  depth: number // 当前目标这一轮打出的无懈可击张数
  deadline: number
}

interface Player {
  seat: number
  name: string
  role: Role | null
  hp: number
  maxHp: number
  alive: boolean
  left: boolean
  hand: Card[]
  offers: Effect[]
  effect: Effect | null
  usedRound: number
  disabled: Equipment | null
  judgments: { card: Delayed, source: number }[]
  weapon: Weapon | null
  armor: Armor | null
  mounts: { offense?: '赤兔', defense?: '的卢' }
}

export interface Game {
  players: Player[]
  deck: Card[]
  discard: Card[]
  round: number
  firstSeat: number
  turn: number
  phase: Phase
  attacks: number
  boosted: boolean
  playStarted: boolean
  ignoreArmor: boolean
  attackDamage: 1 | 2 | 3
  skipPlay: boolean
  lightningSource: number | null
  lastRoll: { version: number, seat: number, card: Delayed, suit: typeof suits[number], result: string } | null
  attackWeapon: Weapon | null
  target: number | null
  trick: PendingTrick | null
  rescuers: number[]
  winner: Winner | null
  version: number
  // 联机开局时，记录每个未完成席位上次操作后的版本号。
  setupVersions?: Map<number, number>
  log: { round: number, text: string, transfer?: { from: number, to: number, card: Card } }[]
}

function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const saved = items[i]
    items[i] = items[j]
    items[j] = saved
  }
  return items
}

export function createGame(size: GameSize, mode: 'local' | 'online' = 'local', usernames: string[] = []): Game {
  const roles: (Role | null)[] = size === 2 ? [null, null] : ['主公', '忠臣', '反贼', '反贼', '内奸']
  if (size === 8) roles.push('忠臣', '反贼', '反贼')
  const players = shuffle(roles).map((role, seat): Player => {
    const maxHp = role === '主公' ? 5 : 4
    return {
      seat, name: usernames[seat] || characters[seat], role, maxHp, hp: maxHp, alive: true, left: false,
      hand: [], judgments: [], weapon: null, armor: null, mounts: {},
      offers: shuffle([...effectIds]).slice(0, 5), effect: null, usedRound: 0, disabled: null,
    }
  })
  const mounts: Mount[] = size === 2 ? [] : ['赤兔', '赤兔', '的卢', '的卢']
  const deck: Card[] = [
    ...Array<Card>(54).fill('杀'),
    ...Array<Card>(18).fill('闪'),
    ...Array<Card>(8).fill('桃'),
    ...Array<Card>(8).fill('酒'),
    ...mounts,
    ...Object.keys(weaponRange) as Weapon[],
    '护心镜', '护心镜', '白银狮子',
    ...tricks.flatMap(card => [card, card, card]),
  ]
  const firstSeat = size === 2 ? Math.floor(Math.random() * 2) : players.findIndex(player => player.role === '主公')
  const game: Game = {
    players, deck: shuffle(deck), discard: [], round: 0,
    firstSeat, turn: firstSeat,
    phase: 'setup', attacks: 0, boosted: false, playStarted: false, ignoreArmor: false,
    attackDamage: 1, attackWeapon: null, target: null, trick: null, rescuers: [],
    skipPlay: false, lightningSource: null, lastRoll: null,
    winner: null, version: 0, log: [],
  }
  for (const player of players) draw(game, player, 4)
  if (mode === 'online') game.setupVersions = new Map(players.map(p => [p.seat, 0]))
  if (size === 2) record(game, `单挑开始，${players[firstSeat].name}先手`)
  record(game, mode === 'online' ? '每人获得 4 张起手牌，同时选择效果和装备' : `每人获得 4 张起手牌，从${players[firstSeat].name}开始依次选择效果和装备`)
  return game
}

function record(game: Game, text: string, transfer?: Game['log'][number]['transfer']) {
  game.log.push({ round: game.round, text, transfer })
}

function draw(game: Game, player: Player, count: number) {
  for (let i = 0; i < count; i++) {
    if (!game.deck.length) {
      if (!game.discard.length) return i
      game.deck = shuffle(game.discard)
      game.discard = []
      record(game, '弃牌堆洗成了新的牌堆')
    }
    player.hand.push(game.deck.pop()!)
  }
  return count
}

function drawForEffect(game: Game, player: Player, count: number) {
  const drawn = draw(game, player, count)
  record(game, `${player.name}摸了 ${drawn} 张牌`)
}

function discard(game: Game, player: Player, card: Card) {
  player.hand.splice(player.hand.indexOf(card), 1)
  game.discard.push(card)
}

function removeEquipment(game: Game, player: Player, card: Equipment, recover = false) {
  if (isArmor(card)) player.armor = null
  else if (isWeapon(card)) player.weapon = null
  else delete player.mounts[card === '赤兔' ? 'offense' : 'defense']
  if (player.disabled === card) player.disabled = null
  if (recover) player.hand.push(card)
  else game.discard.push(card)
  if (card === '白银狮子' && player.alive && player.hp < player.maxHp) {
    player.hp++
    record(game, `${player.name}失去「白银狮子」，回复了 1 点体力`)
  }
}

function activeWeapon(player: Player) {
  return player.disabled === player.weapon ? null : player.weapon
}

function activeArmor(player: Player) {
  return player.disabled === player.armor ? null : player.armor
}

function equip(game: Game, player: Player, card: Equipment) {
  player.hand.splice(player.hand.indexOf(card), 1)
  const old = isWeapon(card) ? player.weapon : isArmor(card) ? player.armor
    : card === '赤兔' ? player.mounts.offense : player.mounts.defense
  if (old) removeEquipment(game, player, old)
  if (isWeapon(card)) player.weapon = card
  else if (isArmor(card)) player.armor = card
  else if (card === '赤兔') player.mounts.offense = card
  else player.mounts.defense = card
  record(game, `${player.name}装备了「${card}」${old ? `，替换「${old}」` : ''}`)
}

function discardAll(game: Game, player: Player) {
  // 主公误杀忠臣的惩罚只涉及手牌和装备。
  if (!player.alive) game.discard.push(...player.judgments.splice(0).map(item => item.card))
  game.discard.push(...player.hand.splice(0))
  for (const card of equipped(player)) removeEquipment(game, player, card)
}

// 从当前回合玩家开始，座位编号沿逆时针增加。
function turnOrder(game: Game, start = game.turn) {
  const { players } = game
  return [...players.slice(start), ...players.slice(0, start)].filter(player => player.alive)
}

// living 从距离的起算者开始排列。先合并双方坐骑修正，再取下限。
function distance(living: Player[], target: Player) {
  const steps = living.indexOf(target)
  const base = Math.min(steps, living.length - steps)
  const offense = living[0].mounts.offense && living[0].disabled !== '赤兔' ? 1 : 0
  const defense = target.mounts.defense && target.disabled !== '的卢' ? 1 : 0
  return Math.max(1, base - offense + defense)
}

function handLimit(player: Player) {
  const delta = player.effect === 'extraHand' ? 2 : player.effect === 'costlyCounter' ? -1 : 0
  return Math.max(0, player.hp + delta)
}

// 每人只有一个效果，每轮各阶段至多进行一次。放弃发动时不写入次数。
function trigger(game: Game, player: Player, result: string) {
  player.usedRound = game.round
  record(game, `${player.name}发动武将效果，${result}`)
}

function beginTurn(game: Game) {
  if (!game.round) {
    for (const player of turnOrder(game)) {
      player.maxHp += effects[player.effect!].hp
      player.hp = player.maxHp
    }
    record(game, '所有人完成初始化，武将效果已公开')
  }
  if (game.turn === game.firstSeat) game.round++
  game.attacks = 0
  game.boosted = false
  game.playStarted = false
  game.skipPlay = false
  const player = game.players[game.turn]
  if (player.disabled) {
    record(game, `${player.name}将「${player.disabled}」收回手牌`)
    removeEquipment(game, player, player.disabled, true)
  }
  if (player.effect === 'recover' && player.hp === 1 && player.hand.length >= 2) {
    game.phase = 'prepare'
    return
  }
  continueTurn(game)
}

function continueTurn(game: Game) {
  const player = game.players[game.turn]
  if (player.judgments.length) {
    game.phase = 'judge'
    return
  }
  game.phase = 'play'
  const extra = player.effect === 'emptyDraw' && !player.hand.length
  if (extra) trigger(game, player, '空手时改为摸 4 张牌')
  const drawn = draw(game, player, extra ? 4 : 2)
  record(game, `${player.name}的回合，摸了 ${drawn} 张牌`)
  if (game.skipPlay) {
    record(game, `${player.name}受「乐不思蜀」影响，跳过出牌阶段`)
    endPlay(game, player)
  }
}

function endPlay(game: Game, player: Player) {
  const limit = handLimit(player)
  if (limit !== player.hp) trigger(game, player, `手牌上限为 ${limit} 张`)
  if (player.hand.length > limit) game.phase = 'discard'
  else finishTurn(game, player)
}

function finishTurn(game: Game, player: Player) {
  if (player.effect === 'peacefulDraw' && !game.attacks && !game.skipPlay) {
    trigger(game, player, '未主动使用「杀」')
    drawForEffect(game, player, 1)
  }
  nextTurn(game)
}

function rollJudgment(game: Game, player: Player, keep = false) {
  const suit = keep ? game.lastRoll!.suit : suits[Math.floor(Math.random() * suits.length)]
  if (game.phase === 'judge' && player.effect === 'reroll' && player.usedRound !== game.round) {
    const card = player.judgments[0].card
    game.lastRoll = { version: game.version + 1, seat: player.seat, card, suit, result: '待确认' }
    game.phase = 'reroll'
    return
  }
  if (!keep && game.phase === 'reroll') trigger(game, player, `将${game.lastRoll!.suit}重掷为${suit}`)
  const item = player.judgments.shift()!
  const { card, source } = item
  const hit = card === '闪电' && suit === '梅花'
  let result: string
  if (card === '乐不思蜀') {
    if (suit !== '红桃') game.skipPlay = true
    result = suit === '红桃' ? '未生效' : '跳过出牌'
    game.discard.push(card)
  } else if (hit) {
    result = '命中'
    game.discard.push(card)
  } else {
    const next = turnOrder(game)[1]
    next.judgments.push(item)
    result = `传给${next.name}`
  }
  game.lastRoll = { version: game.version + 1, seat: player.seat, card, suit, result }
  record(game, `${player.name}的「${card}」判定为${suit}，${result}`)
  if (hit) {
    game.lightningSource = source
    game.attackDamage = 3
    game.target = player.seat
    damage(game, player)
  } else {
    continueTurn(game)
  }
}

function nextTurn(game: Game) {
  game.turn = turnOrder(game).find(player => player.seat !== game.turn)!.seat
  // 同机初始化时，回到先手席位才进入第一轮并摸牌。
  if (game.phase === 'setup' && game.turn !== game.firstSeat) return
  beginTurn(game)
}

function finishSetup(game: Game, seats: number[]) {
  for (const seat of seats) game.setupVersions!.delete(seat)
  if (!game.setupVersions!.size) {
    delete game.setupVersions
    beginTurn(game)
  }
}

export function actorSeat(game: Game, viewer?: number) {
  if (game.phase === 'over') return null
  if (game.setupVersions) return viewer !== undefined && game.setupVersions.has(viewer) ? viewer : null
  if (game.phase === 'counter') return game.trick!.depth % 2 ? game.turn : game.target
  if (game.phase === 'dodge' || game.phase === 'trick' || game.phase === 'armor') return game.target
  if (game.phase === 'rescue') return game.rescuers[0]
  return game.turn
}

// 同名牌等价，按牌名分组，避免生成同一组合的不同排列。
function discardChoices(hand: Card[], count: number): Extract<Action, { type: 'discard' }>[] {
  if (count > hand.length) return []
  const groups = new Map<Card, number>()
  for (const card of hand) groups.set(card, (groups.get(card) ?? 0) + 1)
  const entries = [...groups]
  const actions: Extract<Action, { type: 'discard' }>[] = []

  function collect(index: number, picked: Card[], remaining: number) {
    const need = count - picked.length
    if (need === 0) {
      actions.push({ type: 'discard', cards: picked })
      return
    }
    const [card, copies] = entries[index]
    const rest = remaining - copies
    for (let take = Math.min(need, copies); take >= Math.max(0, need - rest); take--) {
      collect(index + 1, picked.concat(Array<Card>(take).fill(card)), rest)
    }
  }
  collect(0, [], hand.length)
  return actions
}

function attackRange(player: Player) {
  const weapon = activeWeapon(player)
  return weapon ? weaponRange[weapon] : 1
}

function equipped(player: Player) {
  return [player.weapon, player.armor, ...Object.values(player.mounts)].filter(card => card != null)
}

function effectChoices(game: Game, player: Player): Action[] {
  if (player.usedRound === game.round) return []
  const actions: Action[] = []
  const { hand, effect } = player
  if (effect === 'disable' || (effect === 'boost' && !game.playStarted)) {
    for (const card of equipped(player)) actions.push({ type: 'activateGear', card })
  }
  if (effect === 'exchange' || (effect === 'boost' && !game.playStarted) || effect === 'cycleTrick') {
    for (const card of new Set(hand)) {
      if (effect !== 'cycleTrick' || tricks.includes(card as Trick)) actions.push({ type: 'activate', cards: [card] })
    }
    if (effect === 'exchange') {
      for (const { cards } of discardChoices(hand, 2)) actions.push({ type: 'activate', cards })
    }
  }
  return actions
}

function counterChoices(player: Player): Action[] {
  if (!player.hand.includes('无懈可击')) return []
  if (player.effect !== 'costlyCounter') return [{ type: 'counter' }]
  const basics: Basic[] = ['杀', '闪', '桃', '酒']
  return basics.filter(card => player.hand.includes(card)).map(cost => ({ type: 'counter', cost }))
}

function responses(game: Game, player: Player, card: '杀' | '闪'): Action[] {
  const actions: Action[] = []
  for (const held of new Set(player.hand)) {
    const convert = player.effect === 'swap' && held === (card === '杀' ? '闪' : '杀')
    const gear = card === '闪' && player.effect === 'gearDodge' && player.usedRound !== game.round && isEquipment(held)
    if (held !== card && !convert && !gear) continue
    const via = held === card ? {} : { via: held }
    actions.push(game.phase === 'dodge' ? { type: 'dodge', ...via } : { type: 'respond', card, ...via })
  }
  return actions
}

function attackLimit(player: Player) {
  if (activeWeapon(player) === '诸葛连弩') return null
  return player.effect === 'doubleAttack' ? 2 : 1
}

function playChoices(game: Game, player: Player): Action[] {
  const actions: Action[] = []
  const hand = new Set(player.hand)
  for (const card of hand) {
    if (isEquipment(card)) actions.push({ type: 'equip', card })
  }
  if (game.phase === 'setup') {
    for (const effect of player.offers) actions.push({ type: 'confirmSetup', effect })
    return actions
  }

  actions.push(...effectChoices(game, player))
  for (const card of equipped(player)) actions.push({ type: 'unequip', card })
  const living = turnOrder(game)
  const others = living.slice(1)
  const inRange = game.players.length === 2 ? others : others.filter(target => distance(living, target) <= attackRange(player))
  if (player.hp < player.maxHp && hand.has('桃')) actions.push({ type: 'heal' })
  const limit = attackLimit(player)
  if (limit === null || game.attacks < limit) {
    const pairs = activeWeapon(player) === '丈八蛇矛' ? discardChoices(player.hand, 2) : []
    const wines = player.hand.filter(card => card === '酒').length
    for (const target of inRange) {
      for (const card of ['杀', '闪'] as const) {
        if (!hand.has(card) || (card === '闪' && player.effect !== 'swap')) continue
        const action: Action = { type: 'attack', target: target.seat }
        if (card === '闪') action.via = card
        actions.push(action)
        if (wines) actions.push({ ...action, wine: true })
      }
      for (const { cards } of pairs) {
        actions.push({ type: 'spear', cards, target: target.seat })
        if (wines > cards.filter(card => card === '酒').length) {
          actions.push({ type: 'spear', cards, target: target.seat, wine: true })
        }
      }
    }
  }
  for (const card of hand) {
    switch (card) {
      case '整军':
      case '南蛮入侵':
      case '万箭齐发':
        actions.push({ type: 'trick', card })
        break
      case '卸甲':
        for (const target of others) {
          for (const equipment of equipped(target)) {
            actions.push({ type: 'trick', card, target: target.seat, equipment })
          }
        }
        break
      case '闪电':
        actions.push({ type: 'trick', card, target: player.seat })
        for (const target of others) actions.push({ type: 'trick', card, target: target.seat })
        break
      case '乐不思蜀':
      case '顺手牵羊':
      case '驰援':
      case '合粮':
      case '决斗':
      case '围营':
        for (const target of card === '围营' ? inRange : others) {
          if (card === '顺手牵羊' && !target.hand.length) continue
          if (card === '驰援' && target.hp >= target.maxHp) continue
          actions.push({ type: 'trick', card, target: target.seat })
        }
        break
    }
  }
  actions.push({ type: 'end' })
  return actions
}

function choices(game: Game, player: Player): Action[] {
  const pass: Action = { type: 'pass' }
  switch (game.phase) {
    case 'judge':
      return [{ type: 'roll' }]
    case 'reroll':
      return [{ type: 'roll' }, pass]
    case 'prepare':
    case 'pierce':
      return [...discardChoices(player.hand, game.phase === 'prepare' ? 2 : 1), pass]
    case 'setup':
    case 'play':
      return playChoices(game, player)
    case 'discard':
      return discardChoices(player.hand, game.trick ? 2 : player.hand.length - handLimit(player))
    case 'counter':
      return [...counterChoices(player), pass]
    case 'trick': {
      const { card, depth } = game.trick!
      const actions: Action[] = [pass]
      if (card !== '决斗' && !depth) actions.push(...counterChoices(player))
      if (card === '围营') return [...discardChoices(player.hand, 1), ...actions]
      if (card === '卸甲') return [...discardChoices(player.hand, 2), ...actions]
      const required = card === '万箭齐发' ? '闪' : '杀'
      if (required === '杀' && activeWeapon(player) === '丈八蛇矛') {
        for (const { cards } of discardChoices(player.hand, 2)) actions.push({ type: 'spear', cards })
      }
      return [...responses(game, player, required), ...actions]
    }
    case 'dodge':
      return [...responses(game, player, '闪'), pass]
    case 'armor':
      return [{ type: 'mirror' }, pass]
    case 'bow': {
      const actions: Action[] = [pass]
      for (const card of Object.values(game.players[game.target!].mounts)) actions.push({ type: 'dismount', card })
      return actions
    }
    case 'rescue': {
      const actions: Action[] = [pass]
      if (player.hand.includes('桃')) actions.push({ type: 'rescue' })
      if (player.hand.includes('酒')) actions.push({ type: 'rescue', wine: true })
      return actions
    }
    case 'over':
      return []
  }
}

function checkWinner(players: Player[]): Winner | null {
  const living = players.filter(player => player.alive)
  if (players.length === 2) return living.length === 2 ? null : { seat: living[0]?.seat ?? null }
  if (!living.some(player => player.role === '主公')) {
    return living.length === 1 && living[0].role === '内奸' ? '内奸' : '反贼'
  }
  if (living.every(player => player.role === '主公' || player.role === '忠臣')) return '主公与忠臣'
  return null
}

function settleWinner(game: Game) {
  game.winner = checkWinner(game.players)
  if (game.winner) {
    if (game.trick) finishTrick(game)
    delete game.setupVersions
    game.phase = 'over'
    game.target = null
    game.rescuers = []
    const winner = game.winner
    if (typeof winner === 'string') record(game, `${winner}获胜`)
    else record(game, winner.seat === null ? '双方均已离场，平局' : `${game.players[winner.seat].name}获胜`)
  }
  return game.winner
}

function damageSource(game: Game, victim: Player) {
  if (game.lightningSource !== null) return game.players[game.lightningSource]
  if (game.trick?.card === '决斗' && victim.seat === game.turn) {
    return game.players[game.trick.targets[0]]
  }
  return game.players[game.turn]
}

function eliminate(game: Game, victim: Player) {
  victim.alive = false
  discardAll(game, victim)
  record(game, `${victim.name}阵亡${victim.role ? `，身份为${victim.role}` : ''}`)
  if (settleWinner(game)) return
  const killer = damageSource(game, victim)
  if (!killer.alive) return
  if (victim.role === '反贼') {
    const drawn = draw(game, killer, 3)
    record(game, `${killer.name}击杀反贼，摸了 ${drawn} 张牌`)
  } else if (victim.role === '忠臣' && killer.role === '主公') {
    discardAll(game, killer)
    record(game, '主公击杀忠臣，弃掉了全部手牌和装备')
  }
}

function finishTrick(game: Game, placeOn?: Player) {
  const trick = game.trick!
  if (placeOn && (trick.card === '乐不思蜀' || trick.card === '闪电')) {
    placeOn.judgments.push({ card: trick.card, source: game.turn })
    record(game, `「${trick.card}」进入${placeOn.name}的判定区`)
  } else game.discard.push(trick.card)
  for (let i = 0; i < trick.counters; i++) game.discard.push('无懈可击')
  game.trick = null
  game.target = null
  game.phase = 'play'
}

function startTrick(game: Game, user: Player, action: Extract<Action, { type: 'trick' }>) {
  const { card, target, equipment } = action
  const others = turnOrder(game).slice(1).map(player => player.seat)
  let targets = others
  if (card === '整军') targets = [user.seat]
  else if (target !== undefined) targets = [target]
  user.hand.splice(user.hand.indexOf(card), 1)
  game.trick = { card, targets, equipment, counters: 0, depth: 0, deadline: 0 }
  const names = targets.map(seat => game.players[seat].name).join('、')
  record(game, `${user.name}对${names}使用了「${card}」${equipment ? `，指定「${equipment}」` : ''}`)
  switch (card) {
    case '整军':
      drawForEffect(game, user, 3)
      if (user.hand.length >= 2) {
        game.phase = 'discard'
      } else {
        record(game, `${user.name}弃置了 ${user.hand.length} 张牌`)
        game.discard.push(...user.hand.splice(0))
        finishTrick(game)
      }
      break
    case '驰援': {
      const recipient = game.players[targets[0]]
      recipient.hp++
      record(game, `${recipient.name}回复了 1 点体力`)
      drawForEffect(game, user, 1)
      finishTrick(game)
      break
    }
    case '合粮':
      drawForEffect(game, user, 1)
      drawForEffect(game, game.players[targets[0]], 1)
      finishTrick(game)
      break
    default:
      game.target = targets[0]
      if (card === '闪电' && target === user.seat) finishTrick(game, user)
      else if (card === '决斗' || card === '顺手牵羊' || card === '乐不思蜀' || card === '闪电') askCounter(game)
      else game.phase = 'trick'
  }
}

function askCounter(game: Game) {
  game.phase = 'counter'
  // 只看公开的手牌数，首次询问和每次反制都跳过空手玩家。
  if (!game.players[actorSeat(game)!].hand.length) return resolveCounters(game)
  game.trick!.deadline = Date.now() + 15_000
}

function resolveCounters(game: Game) {
  const { card, depth } = game.trick!
  const target = game.players[game.target!]
  if (depth % 2) {
    record(game, `「${card}」对${target.name}的效果被抵消`)
    finishTarget(game)
  } else {
    if (depth) record(game, `「${card}」对${target.name}继续生效`)
    if (card === '乐不思蜀' || card === '闪电') return finishTrick(game, target)
    if (card === '顺手牵羊') {
      const user = game.players[game.turn]
      // 反制过程中目标可能已打出最后一张手牌。
      if (target.hand.length) {
        const index = Math.floor(Math.random() * target.hand.length)
        const [taken] = target.hand.splice(index, 1)
        user.hand.push(taken)
        record(game, `${user.name}从${target.name}处获得了 1 张手牌`, { from: target.seat, to: user.seat, card: taken })
      } else {
        record(game, `${target.name}已没有手牌可供抽取`)
      }
      return finishTrick(game)
    }
    game.phase = 'trick'
  }
}

export function expireCounters(game: Game, now: number) {
  if (game.phase !== 'counter' || now < game.trick!.deadline) return
  resolveCounters(game)
  game.version++
}

function finishTarget(game: Game) {
  game.target = null
  game.ignoreArmor = false
  game.attackDamage = 1
  game.attackWeapon = null
  game.rescuers = []
  game.phase = 'play'
  // 闪电的防具、濒死和救援都结束后，继续剩余判定，再摸牌。
  if (game.lightningSource !== null) {
    game.lightningSource = null
    if (game.players[game.turn].alive) continueTurn(game)
    return
  }
  if (!game.trick) return
  game.trick.targets.shift()
  if (!game.players[game.turn].alive || !game.trick.targets.length) {
    finishTrick(game)
    return
  }
  game.target = game.trick.targets[0]
  game.trick.depth = 0
  game.phase = 'trick'
}

function checkRescue(game: Game, target: Player) {
  if (target.hp > 0) {
    if (target.effect === 'hurtDraw' && target.usedRound !== game.round) {
      trigger(game, target, '受到伤害后仍在场')
      drawForEffect(game, target, 2)
    }
    // 麒麟弓只在实际造成伤害且目标存活时发动，濒死救援优先。
    if (game.attackWeapon === '麒麟弓' && game.players[game.turn].alive && Object.keys(target.mounts).length) {
      game.rescuers = []
      game.phase = 'bow'
      return
    }
    finishTarget(game)
    return
  }
  // 跳过空手或已离场的玩家。
  game.rescuers = game.rescuers.filter(seat => game.players[seat].alive && game.players[seat].hand.length > 0)
  if (game.rescuers.length) {
    game.phase = 'rescue'
    return
  }
  eliminate(game, target)
  if (!game.winner) finishTarget(game)
}

function damageAmount(game: Game, target: Player) {
  if (!game.ignoreArmor && activeArmor(target) === '白银狮子') return 1
  return target.effect === 'damageCap' ? Math.min(2, game.attackDamage) : game.attackDamage
}

function damage(game: Game, target: Player) {
  const armor = game.ignoreArmor ? null : activeArmor(target)
  if (armor === '护心镜' && game.phase !== 'armor') {
    game.phase = 'armor'
    return
  }
  const amount = damageAmount(game, target)
  if (amount < game.attackDamage) {
    if (amount === 1) record(game, `${target.name}的「白银狮子」将伤害减至 1 点`)
    else trigger(game, target, '将伤害减至 2 点')
  }
  // 体力最低为 0，一张桃或酒就能结束本次救援。
  target.hp = Math.max(0, target.hp - amount)
  record(game, `${damageSource(game, target).name}对${target.name}造成了 ${amount} 点伤害`)
  if (target.hp <= 0) {
    record(game, `${target.name}濒死，等待救援`)
    // 包括濒死者本人，不根据是否持有桃或酒筛选。
    game.rescuers = turnOrder(game).map(player => player.seat)
  }
  checkRescue(game, target)
}

function attack(game: Game, player: Player, seat: number, wine = false) {
  const target = game.players[seat]
  if (wine) discard(game, player, '酒')
  game.attackDamage = wine && game.boosted ? 3 : wine || game.boosted ? 2 : 1
  game.attackWeapon = activeWeapon(player)
  game.ignoreArmor = game.attackWeapon === '青釭剑'
  game.attacks++
  game.target = seat
  if (game.attacks === 2 && player.effect === 'doubleAttack' && attackLimit(player) !== null) {
    trigger(game, player, '可使用第 2 张「杀」')
  }
  record(game, `${player.name}对${target.name}使用了${wine ? '「酒」和' : ''}「杀」`)
  if (activeArmor(target)) {
    if (game.ignoreArmor) record(game, `「青釭剑」令「${target.armor}」本次无效`)
    else if (player.effect === 'pierce' && player.usedRound !== game.round && player.hand.length) {
      game.phase = 'pierce'
      return
    }
  }
  // 每次攻击都等待目标确认，避免通过响应时机暴露手牌。
  game.phase = 'dodge'
}

function finishResponse(game: Game, player: Player) {
  if (player.effect === 'responseDraw' && player.usedRound !== game.round &&
      (game.trick!.card === '决斗' || game.trick!.card === '南蛮入侵')) {
    trigger(game, player, `响应「${game.trick!.card}」打出「杀」`)
    drawForEffect(game, player, 1)
  }
  if (game.trick!.card === '决斗') {
    game.target = player.seat === game.turn ? game.trick!.targets[0] : game.turn
  } else {
    finishTarget(game)
  }
}

function spendAs(game: Game, player: Player, card: '杀' | '闪', via?: Card) {
  discard(game, player, via ?? card)
  if (via) trigger(game, player, `将「${via}」当作「${card}」`)
}

function activate(game: Game, player: Player, action: Extract<Action, { type: 'activate' | 'activateGear' }>) {
  if (action.type === 'activateGear') {
    if (player.effect === 'disable') {
      player.disabled = action.card
      trigger(game, player, `令「${action.card}」无效，下次准备阶段收回`)
      return
    }
    record(game, `${player.name}弃置了「${action.card}」`)
    removeEquipment(game, player, action.card)
  } else {
    for (const card of action.cards) discard(game, player, card)
    if (player.effect !== 'boost') {
      trigger(game, player, player.effect === 'cycleTrick' ? '弃置了 1 张锦囊牌' : `弃置了 ${action.cards.length} 张手牌`)
      drawForEffect(game, player, action.cards.length)
      return
    }
  }
  game.boosted = true
  trigger(game, player, '弃牌使本阶段主动使用的「杀」伤害加 1')
}

function perform(game: Game, player: Player, action: Action) {
  if (game.phase === 'play' && action.type !== 'unequip') game.playStarted = true
  switch (action.type) {
    case 'confirmSetup':
      player.effect = action.effect
      if (game.setupVersions) finishSetup(game, [player.seat])
      else nextTurn(game)
      break
    case 'activate':
    case 'activateGear':
      activate(game, player, action)
      break
    case 'roll':
      rollJudgment(game, player)
      break
    case 'equip':
      equip(game, player, action.card)
      break
    case 'unequip':
      record(game, `${player.name}主动弃置了「${action.card}」`)
      removeEquipment(game, player, action.card)
      break
    case 'spear':
      for (const card of action.cards) discard(game, player, card)
      record(game, `${player.name}发动「丈八蛇矛」，将两张手牌当作「杀」`)
      if (action.target === undefined) finishResponse(game, player)
      else attack(game, player, action.target, action.wine)
      break
    case 'mirror':
      removeEquipment(game, player, '护心镜')
      record(game, `${player.name}弃置「护心镜」，抵消了 ${game.attackDamage} 点伤害`)
      finishTarget(game)
      break
    case 'dismount': {
      const target = game.players[game.target!]
      removeEquipment(game, target, action.card)
      record(game, `${player.name}发动「麒麟弓」，弃置了${target.name}的「${action.card}」`)
      finishTarget(game)
      break
    }
    case 'counter': {
      const trick = game.trick!
      const against = trick.depth ? '无懈可击' : trick.card
      if (action.cost) {
        discard(game, player, action.cost)
        trigger(game, player, `为「无懈可击」额外支付「${action.cost}」`)
      }
      player.hand.splice(player.hand.indexOf('无懈可击'), 1)
      trick.counters++
      trick.depth++
      record(game, `${player.name}对「${against}」使用了「无懈可击」`)
      askCounter(game)
      break
    }
    case 'trick':
      startTrick(game, player, action)
      break
    case 'respond':
      spendAs(game, player, action.card, action.via)
      record(game, `${player.name}打出了「${action.card}」`)
      finishResponse(game, player)
      break
    case 'attack':
      spendAs(game, player, '杀', action.via)
      attack(game, player, action.target, action.wine)
      break
    case 'dodge': {
      spendAs(game, player, '闪', action.via)
      record(game, `${player.name}打出「闪」，躲过了攻击`)
      const attacker = game.players[game.turn]
      if (attacker.alive && attacker.effect === 'dodgedDraw' && attacker.usedRound !== game.round) {
        trigger(game, attacker, '使用的「杀」被躲过')
        drawForEffect(game, attacker, 1)
      }
      finishTarget(game)
      break
    }
    case 'pass':
      if (game.phase === 'prepare') {
        continueTurn(game)
      } else if (game.phase === 'reroll') {
        rollJudgment(game, player, true)
      } else if (game.phase === 'pierce') {
        game.phase = 'dodge'
      } else if (game.phase === 'counter') {
        resolveCounters(game)
      } else if (game.phase === 'rescue') {
        game.rescuers.shift()
        checkRescue(game, game.players[game.target!])
      } else if (game.phase === 'bow') {
        finishTarget(game)
      } else if (game.trick?.card === '卸甲') {
        const equipment = game.trick.equipment!
        record(game, `${player.name}弃置了「${equipment}」`)
        removeEquipment(game, player, equipment)
        finishTrick(game)
      } else if (game.trick?.card === '围营') {
        drawForEffect(game, game.players[game.turn], 2)
        finishTrick(game)
      } else {
        if (game.phase === 'trick' && game.trick?.card === '决斗') record(game, `${player.name}在决斗中认输`)
        damage(game, player)
      }
      break
    case 'heal':
    case 'rescue': {
      const target = game.players[game.target ?? player.seat]
      const card = action.type === 'rescue' && action.wine ? '酒' : '桃'
      discard(game, player, card)
      target.hp++
      const recipient = target === player ? '自己' : target.name
      record(game, `${player.name}用「${card}」为${recipient}回复了 1 点体力`)
      if (game.phase === 'rescue') checkRescue(game, target)
      break
    }
    case 'end':
      endPlay(game, player)
      break
    case 'discard':
      for (const card of action.cards) discard(game, player, card)
      if (game.phase === 'prepare') {
        player.hp++
        trigger(game, player, '弃置 2 张手牌，回复 1 点体力')
        continueTurn(game)
        break
      }
      if (game.phase === 'pierce') {
        game.ignoreArmor = true
        trigger(game, player, '弃置 1 张手牌，令目标的防具本次无效')
        game.phase = 'dodge'
        break
      }
      record(game, `${player.name}弃置了 ${action.cards.length} 张牌`)
      if (game.trick) finishTrick(game)
      else finishTurn(game, player)
      break
  }
}

// 攻击者退出时，先让其他玩家完成正在进行的响应或救援。
function skipDepartedTurn(game: Game) {
  if (!game.players[game.turn].alive && ['setup', 'prepare', 'judge', 'reroll', 'play', 'discard'].includes(game.phase)) {
    nextTurn(game)
  }
}

export function leaveGame(game: Game, seats: number[], reason: '主动退出' | '掉线超时退出') {
  if (game.winner) return
  const leaving = game.players.filter(player => player.alive && seats.includes(player.seat))
  if (!leaving.length) return
  for (const player of leaving) {
    player.left = true
    player.alive = false
    discardAll(game, player)
    record(game, `${player.name}${reason}${player.role ? `，身份为${player.role}` : ''}`)
  }
  game.version++
  if (settleWinner(game)) return
  if (game.setupVersions) return finishSetup(game, seats)
  const trick = game.trick
  if (trick) {
    // 已经造成的伤害仍需完成救援，后面尚未轮到的离场玩家直接跳过。
    trick.targets = trick.targets.filter((seat, index) => index === 0 || game.players[seat].alive)
  }
  if (game.phase === 'rescue' && game.players[game.target!].alive) {
    checkRescue(game, game.players[game.target!])
  } else if ((game.phase === 'bow' || game.phase === 'pierce') && !game.players[game.turn].alive) {
    finishTarget(game)
  } else if (trick && !game.players[game.turn].alive) {
    finishTrick(game)
  } else if (game.target !== null && !game.players[game.target].alive) {
    finishTarget(game)
  } else if (trick?.card === '决斗' && !game.players[trick.targets[0]].alive) {
    finishTrick(game)
  }
  skipDepartedTurn(game)
}

export function submit(game: Game, seat: number, input: unknown) {
  if (actorSeat(game, seat) !== seat) return false
  const player = game.players[seat]
  const action = choices(game, player).find(choice => isDeepStrictEqual(choice, input))
  if (!action) return false
  perform(game, player, action)
  skipDepartedTurn(game)
  game.version++
  if (game.setupVersions?.has(seat)) game.setupVersions.set(seat, game.version)
  return true
}

export function view(game: Game, viewer: number) {
  const usesDistance = game.players.length !== 2
  const actor = actorSeat(game, viewer)
  const living = turnOrder(game, viewer)
  const actions = actor === viewer ? choices(game, game.players[viewer]) : []
  return {
    viewer, version: game.version, round: game.round, firstSeat: game.firstSeat, turn: game.turn, actor,
    setupPending: game.setupVersions ? [...game.setupVersions.keys()] : [],
    phase: game.phase, target: game.target, winner: game.winner,
    attacked: game.attacks > 0, attacks: game.attacks, boosted: game.boosted,
    attackLimit: game.round ? attackLimit(game.players[game.turn]) : null,
    lastRoll: game.lastRoll, skipPlay: game.skipPlay,
    attackDamage: game.phase === 'dodge' || game.phase === 'armor' ? damageAmount(game, game.players[game.target!]) : null,
    ignoreArmor: game.ignoreArmor,
    attackWeapon: game.attackWeapon,
    trick: game.trick?.card ?? null,
    equipment: game.trick?.equipment ?? null,
    targets: game.trick ? [...game.trick.targets] : [],
    counterDepth: game.trick?.depth ?? 0,
    counterMs: game.phase === 'counter' ? Math.max(0, game.trick!.deadline - Date.now()) : 0,
    deckCount: game.deck.length, discardCount: game.discard.length,
    players: game.players.map(({ seat, name, role, alive, left, hp, maxHp, hand, mounts, weapon, armor, judgments, effect, disabled }) => ({
      judgments,
      effect: game.round || seat === viewer ? effect : null,
      effectUsed: game.round > 0 && game.players[seat].usedRound === game.round,
      ready: !!effect, disabled, handLimit: game.round ? handLimit(game.players[seat]) : hp,
      seat, name, character: characters[seat], alive, left, hp, maxHp, handCount: hand.length,
      mounts: Object.values(mounts), weapon, armor, range: usesDistance ? attackRange(game.players[seat]) : null,
      distance: usesDistance && alive && game.players[viewer].alive && seat !== viewer ? distance(living, game.players[seat]) : null,
      role: seat === viewer || role === '主公' || !alive || game.winner ? role : null,
    })),
    hand: [...game.players[viewer].hand], actions,
    log: game.log.map(({ round, text, transfer }) => {
      if (transfer && (viewer === transfer.from || viewer === transfer.to)) {
        return { round, text: `${text}「${transfer.card}」`, private: true }
      }
      return { round, text }
    }),
  }
}

export type GameView = ReturnType<typeof view>
