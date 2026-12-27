import { isDeepStrictEqual } from 'node:util'
import { characters } from './names.ts'
import { isArmor, isWeapon, weaponRange, type Armor, type Equipment, type Mount, type Weapon } from './equipment.ts'

export type Role = '主公' | '忠臣' | '反贼' | '内奸'
export type GameSize = 2 | 5 | 8
const delayed = ['乐不思蜀', '闪电'] as const
type Delayed = typeof delayed[number]
const suits = ['红桃', '方块', '梅花', '黑桃'] as const
const tricks = ['整军', '合粮', '围营', '决斗', '南蛮入侵', '万箭齐发', '无懈可击', '顺手牵羊', '卸甲', '驰援', ...delayed] as const
type Trick = typeof tricks[number]
type PlayableTrick = Exclude<Trick, '无懈可击'>
export type Card = '杀' | '闪' | '桃' | '酒' | Trick | Equipment
type Winner = '主公与忠臣' | '反贼' | '内奸' | { seat: number | null }
type Phase = 'setup' | 'judge' | 'play' | 'dodge' | 'armor' | 'bow' | 'rescue' | 'discard' | 'counter' | 'trick' | 'over'

export type Action =
  | { type: 'roll' }
  | { type: 'equip', card: Equipment }
  | { type: 'unequip', card: Equipment }
  | { type: 'dismount', card: Mount }
  | { type: 'mirror' }
  | { type: 'spear', cards: Card[], target?: number, wine?: true }
  | { type: 'attack', target: number, wine?: true }
  | { type: 'rescue', wine?: true }
  | { type: 'trick', card: PlayableTrick, target?: number, equipment?: Equipment }
  | { type: 'respond', card: '杀' | '闪' }
  | { type: 'discard', cards: Card[] }
  | { type: 'heal' | 'dodge' | 'pass' | 'counter' | 'end' }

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
  attacked: boolean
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
    phase: 'setup', attacked: false, attackDamage: 1, attackWeapon: null, target: null, trick: null, rescuers: [],
    skipPlay: false, lightningSource: null, lastRoll: null,
    winner: null, version: 0, log: [],
  }
  for (const player of players) draw(game, player, 4)
  if (mode === 'online') game.setupVersions = new Map(players.map(p => [p.seat, 0]))
  if (size === 2) record(game, `单挑开始，${players[firstSeat].name}先手`)
  record(game, mode === 'online' ? '每人获得 4 张起手牌，所有人同时装备' : `每人获得 4 张起手牌，从${players[firstSeat].name}开始依次装备`)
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

function removeArmor(game: Game, player: Player) {
  const armor = player.armor
  if (!armor) return
  player.armor = null
  game.discard.push(armor)
  if (armor === '白银狮子' && player.alive && player.hp < player.maxHp) {
    player.hp++
    record(game, `${player.name}失去「白银狮子」，回复了 1 点体力`)
  }
}

function removeEquipment(game: Game, player: Player, card: Equipment) {
  if (isArmor(card)) return removeArmor(game, player)
  if (isWeapon(card)) player.weapon = null
  else delete player.mounts[card === '赤兔' ? 'offense' : 'defense']
  game.discard.push(card)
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
  game.discard.push(...player.hand.splice(0), ...Object.values(player.mounts))
  player.mounts = {}
  if (player.weapon) game.discard.push(player.weapon)
  player.weapon = null
  removeArmor(game, player)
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
  const offense = living[0].mounts.offense ? 1 : 0
  const defense = target.mounts.defense ? 1 : 0
  return Math.max(1, base - offense + defense)
}

function beginTurn(game: Game) {
  if (game.turn === game.firstSeat) game.round++
  game.attacked = false
  game.skipPlay = false
  continueTurn(game)
}

function continueTurn(game: Game) {
  const player = game.players[game.turn]
  if (player.judgments.length) {
    game.phase = 'judge'
    return
  }
  game.phase = 'play'
  const drawn = draw(game, player, 2)
  record(game, `${player.name}的回合，摸了 ${drawn} 张牌`)
  if (game.skipPlay) {
    record(game, `${player.name}受「乐不思蜀」影响，跳过出牌阶段`)
    if (player.hand.length > player.hp) game.phase = 'discard'
    else nextTurn(game)
  }
}

function rollJudgment(game: Game, player: Player) {
  const item = player.judgments.shift()!
  const { card, source } = item
  const suit = suits[Math.floor(Math.random() * suits.length)]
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
  return player.weapon ? weaponRange[player.weapon] : 1
}

function equipped(player: Player) {
  return [player.weapon, player.armor, ...Object.values(player.mounts)].filter(card => card != null)
}

function playChoices(game: Game, player: Player): Action[] {
  const actions: Action[] = []
  const hand = new Set(player.hand)
  for (const card of hand) {
    if (isWeapon(card) || isArmor(card) || card === '赤兔' || card === '的卢') {
      actions.push({ type: 'equip', card })
    }
  }
  if (game.phase === 'setup') return [...actions, { type: 'end' }]

  for (const card of equipped(player)) actions.push({ type: 'unequip', card })
  const living = turnOrder(game)
  const others = living.slice(1)
  const inRange = game.players.length === 2 ? others : others.filter(target => distance(living, target) <= attackRange(player))
  if (player.hp < player.maxHp && hand.has('桃')) actions.push({ type: 'heal' })
  if (!game.attacked || player.weapon === '诸葛连弩') {
    const pairs = player.weapon === '丈八蛇矛' ? discardChoices(player.hand, 2) : []
    const wines = player.hand.filter(card => card === '酒').length
    for (const target of inRange) {
      if (hand.has('杀')) {
        actions.push({ type: 'attack', target: target.seat })
        if (wines) actions.push({ type: 'attack', target: target.seat, wine: true })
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
    case 'setup':
    case 'play':
      return playChoices(game, player)
    case 'discard':
      return discardChoices(player.hand, game.trick ? 2 : player.hand.length - player.hp)
    case 'counter':
      return player.hand.includes('无懈可击') ? [{ type: 'counter' }, pass] : [pass]
    case 'trick': {
      const { card, depth } = game.trick!
      const actions: Action[] = [pass]
      if (card !== '决斗' && !depth && player.hand.includes('无懈可击')) actions.push({ type: 'counter' })
      if (card === '围营') return [...discardChoices(player.hand, 1), ...actions]
      if (card === '卸甲') return [...discardChoices(player.hand, 2), ...actions]
      const required = card === '万箭齐发' ? '闪' : '杀'
      if (required === '杀' && player.weapon === '丈八蛇矛') {
        for (const { cards } of discardChoices(player.hand, 2)) actions.push({ type: 'spear', cards })
      }
      if (!player.hand.includes(required)) return actions
      const response: Action = { type: 'respond', card: required }
      return [response, ...actions]
    }
    case 'dodge':
      return player.hand.includes('闪') ? [{ type: 'dodge' }, pass] : [pass]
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

function damage(game: Game, target: Player) {
  const armor = game.attackWeapon === '青釭剑' ? null : target.armor
  if (armor === '护心镜' && game.phase !== 'armor') {
    game.phase = 'armor'
    return
  }
  const amount = armor === '白银狮子' ? 1 : game.attackDamage
  if (amount < game.attackDamage) record(game, `${target.name}的「白银狮子」将伤害减至 1 点`)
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
  game.attackDamage = wine ? 2 : 1
  game.attackWeapon = player.weapon
  game.attacked = true
  game.target = seat
  record(game, `${player.name}对${target.name}使用了${wine ? '「酒」和' : ''}「杀」`)
  if (player.weapon === '青釭剑' && target.armor) record(game, `「青釭剑」令「${target.armor}」本次无效`)
  // 每次攻击都等待目标确认，避免通过响应时机暴露手牌。
  game.phase = 'dodge'
}

function finishResponse(game: Game, player: Player) {
  if (game.trick!.card === '决斗') {
    game.target = player.seat === game.turn ? game.trick!.targets[0] : game.turn
  } else {
    finishTarget(game)
  }
}

function perform(game: Game, player: Player, action: Action) {
  switch (action.type) {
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
      removeArmor(game, player)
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
      discard(game, player, action.card)
      record(game, `${player.name}打出了「${action.card}」`)
      finishResponse(game, player)
      break
    case 'attack':
      discard(game, player, '杀')
      attack(game, player, action.target, action.wine)
      break
    case 'dodge':
      discard(game, player, '闪')
      record(game, `${player.name}打出「闪」，躲过了攻击`)
      finishTarget(game)
      break
    case 'pass':
      if (game.phase === 'counter') {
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
      if (game.setupVersions) finishSetup(game, [player.seat])
      else if (game.phase === 'play' && player.hand.length > player.hp) game.phase = 'discard'
      else nextTurn(game)
      break
    case 'discard':
      for (const card of action.cards) discard(game, player, card)
      record(game, `${player.name}弃置了 ${action.cards.length} 张牌`)
      if (game.trick) finishTrick(game)
      else nextTurn(game)
      break
  }
}

// 攻击者退出时，先让其他玩家完成正在进行的响应或救援。
function skipDepartedTurn(game: Game) {
  if (!game.players[game.turn].alive && (game.phase === 'setup' || game.phase === 'judge' || game.phase === 'play' || game.phase === 'discard')) {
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
  } else if (game.phase === 'bow' && !game.players[game.turn].alive) {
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
    phase: game.phase, target: game.target, winner: game.winner, attacked: game.attacked,
    lastRoll: game.lastRoll, skipPlay: game.skipPlay,
    attackDamage: game.phase === 'dodge' || game.phase === 'armor' ? game.attackDamage : null,
    attackWeapon: game.attackWeapon,
    trick: game.trick?.card ?? null,
    equipment: game.trick?.equipment ?? null,
    targets: game.trick ? [...game.trick.targets] : [],
    counterDepth: game.trick?.depth ?? 0,
    counterMs: game.phase === 'counter' ? Math.max(0, game.trick!.deadline - Date.now()) : 0,
    deckCount: game.deck.length, discardCount: game.discard.length,
    players: game.players.map(({ seat, name, role, alive, left, hp, maxHp, hand, mounts, weapon, armor, judgments }) => ({
      judgments,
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
