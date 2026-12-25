import { isDeepStrictEqual } from 'node:util'

export type Role = '主公' | '忠臣' | '反贼' | '内奸'
const tricks = ['整军', '合粮', '围营', '决斗', '南蛮入侵', '万箭齐发', '无懈可击'] as const
type Trick = typeof tricks[number]
type PlayableTrick = Exclude<Trick, '无懈可击'>
type Mount = '赤兔' | '的卢'
export type Card = '杀' | '闪' | '桃' | '酒' | Trick | Mount
type Winner = '主公与忠臣' | '反贼' | '内奸'
type Phase = 'play' | 'dodge' | 'rescue' | 'discard' | 'counter' | 'trick' | 'over'

export type Action =
  | { type: 'equip', card: Mount }
  | { type: 'attack', target: number, wine?: true }
  | { type: 'rescue', wine?: true }
  | { type: 'trick', card: PlayableTrick, target?: number }
  | { type: 'respond', card: '杀' | '闪' }
  | { type: 'discard', cards: Card[] }
  | { type: 'heal' | 'dodge' | 'pass' | 'counter' | 'end' }

interface PendingTrick {
  card: PlayableTrick
  targets: number[]
  counters: number // 整张锦囊结算完后一起弃置
  depth: number // 当前目标这一轮打出的无懈可击张数
  deadline: number
}

interface Player {
  seat: number
  name: string
  role: Role
  hp: number
  maxHp: number
  alive: boolean
  left: boolean
  hand: Card[]
  mounts: { offense?: '赤兔', defense?: '的卢' }
}

export interface Game {
  players: Player[]
  deck: Card[]
  discard: Card[]
  round: number
  turn: number
  phase: Phase
  attacked: boolean
  attackDamage: 1 | 2
  target: number | null
  trick: PendingTrick | null
  rescuers: number[]
  winner: Winner | null
  version: number
  log: { round: number, text: string }[]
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

export function createGame(size: 5 | 8): Game {
  const roles: Role[] = ['主公', '忠臣', '反贼', '反贼', '内奸']
  if (size === 8) roles.push('忠臣', '反贼', '反贼')
  const names = ['丹枫', '玄羽', '赤焰', '霜白', '青岚', '长林', '夜影', '凌霄']
  const players = shuffle(roles).map((role, seat): Player => {
    const maxHp = role === '主公' ? 5 : 4
    return { seat, name: names[seat], role, maxHp, hp: maxHp, alive: true, left: false, hand: [], mounts: {} }
  })
  const deck: Card[] = [
    ...Array<Card>(54).fill('杀'),
    ...Array<Card>(18).fill('闪'),
    ...Array<Card>(8).fill('桃'),
    ...Array<Card>(8).fill('酒'),
    '赤兔', '赤兔', '的卢', '的卢',
    ...tricks.flatMap(card => [card, card, card]),
  ]
  const game: Game = {
    players, deck: shuffle(deck), discard: [], round: 0,
    turn: players.findIndex(player => player.role === '主公'),
    phase: 'play', attacked: false, attackDamage: 1, target: null, trick: null, rescuers: [],
    winner: null, version: 0, log: [],
  }
  for (const player of players) draw(game, player, 4)
  beginTurn(game)
  return game
}

function record(game: Game, text: string) {
  game.log.push({ round: game.round, text })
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

function discardAll(game: Game, player: Player) {
  game.discard.push(...player.hand.splice(0), ...Object.values(player.mounts))
  player.mounts = {}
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
  const player = game.players[game.turn]
  if (player.role === '主公') game.round++
  game.phase = 'play'
  game.attacked = false
  const drawn = draw(game, player, 2)
  record(game, `${player.name}的回合，摸了 ${drawn} 张牌`)
}

function nextTurn(game: Game) {
  game.turn = turnOrder(game).find(player => player.seat !== game.turn)!.seat
  beginTurn(game)
}

export function actorSeat(game: Game) {
  if (game.phase === 'over') return null
  if (game.phase === 'counter') return game.trick!.depth % 2 ? game.turn : game.target
  if (game.phase === 'dodge' || game.phase === 'trick') return game.target
  if (game.phase === 'rescue') return game.rescuers[0]
  return game.turn
}

// 同名牌等价，按牌名分组，避免生成同一组合的不同排列。
function discardChoices(hand: Card[], count: number): Action[] {
  if (count > hand.length) return []
  const groups = new Map<Card, number>()
  for (const card of hand) groups.set(card, (groups.get(card) ?? 0) + 1)
  const entries = [...groups]
  const actions: Action[] = []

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

function playChoices(game: Game, player: Player) {
  const actions: Action[] = []
  const living = turnOrder(game)
  const others = living.slice(1)
  const inRange = others.filter(target => distance(living, target) <= 1)
  const hand = new Set(player.hand)
  if (player.hp < player.maxHp && hand.has('桃')) actions.push({ type: 'heal' })
  if (!game.attacked && hand.has('杀')) {
    for (const target of inRange) {
      actions.push({ type: 'attack', target: target.seat })
      if (hand.has('酒')) actions.push({ type: 'attack', target: target.seat, wine: true })
    }
  }
  for (const card of hand) {
    switch (card) {
      case '赤兔':
      case '的卢':
        actions.push({ type: 'equip', card })
        break
      case '整军':
      case '南蛮入侵':
      case '万箭齐发':
        actions.push({ type: 'trick', card })
        break
      case '合粮':
      case '决斗':
      case '围营':
        for (const target of card === '围营' ? inRange : others) {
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
      const required = card === '万箭齐发' ? '闪' : '杀'
      if (!player.hand.includes(required)) return actions
      const response: Action = { type: 'respond', card: required }
      return [response, ...actions]
    }
    case 'dodge':
      return player.hand.includes('闪') ? [{ type: 'dodge' }, pass] : [pass]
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
    game.phase = 'over'
    game.target = null
    game.rescuers = []
    record(game, `${game.winner}获胜`)
  }
  return game.winner
}

function damageSource(game: Game, victim: Player) {
  if (game.trick?.card === '决斗' && victim.seat === game.turn) {
    return game.players[game.trick.targets[0]]
  }
  return game.players[game.turn]
}

function eliminate(game: Game, victim: Player) {
  victim.alive = false
  discardAll(game, victim)
  record(game, `${victim.name}阵亡，身份为${victim.role}`)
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

function finishTrick(game: Game) {
  const trick = game.trick!
  game.discard.push(trick.card)
  for (let i = 0; i < trick.counters; i++) game.discard.push('无懈可击')
  game.trick = null
  game.target = null
  game.phase = 'play'
}

function startTrick(game: Game, user: Player, action: Extract<Action, { type: 'trick' }>) {
  const { card, target } = action
  const others = turnOrder(game).slice(1).map(player => player.seat)
  let targets = others
  if (card === '整军') targets = [user.seat]
  else if (target !== undefined) targets = [target]
  user.hand.splice(user.hand.indexOf(card), 1)
  game.trick = { card, targets, counters: 0, depth: 0, deadline: 0 }
  const names = targets.map(seat => game.players[seat].name).join('、')
  record(game, `${user.name}对${names}使用了「${card}」`)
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
    case '合粮':
      drawForEffect(game, user, 1)
      drawForEffect(game, game.players[targets[0]], 1)
      finishTrick(game)
      break
    default:
      game.target = targets[0]
      if (card === '决斗') askCounter(game)
      else game.phase = 'trick'
  }
}

function askCounter(game: Game) {
  game.phase = 'counter'
  game.trick!.deadline = Date.now() + 15_000
}

function resolveCounters(game: Game) {
  const { card, depth } = game.trick!
  const target = game.players[game.target!].name
  if (depth % 2) {
    record(game, `「${card}」对${target}的效果被抵消`)
    finishTarget(game)
  } else {
    if (depth) record(game, `「${card}」对${target}继续生效`)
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
  game.rescuers = []
  game.phase = 'play'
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
    finishTarget(game)
    return
  }
  if (game.rescuers.length) {
    game.phase = 'rescue'
    return
  }
  eliminate(game, target)
  if (!game.winner) finishTarget(game)
}

function damage(game: Game, target: Player) {
  const amount = game.phase === 'dodge' ? game.attackDamage : 1
  target.hp -= amount
  record(game, `${damageSource(game, target).name}对${target.name}造成了 ${amount} 点伤害`)
  if (target.hp <= 0) {
    record(game, `${target.name}濒死，等待救援`)
    // 包括濒死者本人，询问顺序不透露谁持有桃。
    game.rescuers = turnOrder(game).map(player => player.seat)
  }
  checkRescue(game, target)
}

function perform(game: Game, player: Player, action: Action) {
  switch (action.type) {
    case 'equip': {
      const { card } = action
      const old = card === '赤兔' ? player.mounts.offense : player.mounts.defense
      if (old) game.discard.push(old)
      player.hand.splice(player.hand.indexOf(card), 1)
      if (card === '赤兔') player.mounts.offense = card
      else player.mounts.defense = card
      record(game, `${player.name}${old ? '替换' : '装备'}了「${card}」`)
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
      if (game.trick!.card === '决斗') {
        game.target = player.seat === game.turn ? game.trick!.targets[0] : game.turn
      } else {
        finishTarget(game)
      }
      break
    case 'attack': {
      const target = game.players[action.target]
      discard(game, player, '杀')
      if (action.wine) discard(game, player, '酒')
      game.attackDamage = action.wine ? 2 : 1
      game.attacked = true
      game.target = action.target
      record(game, `${player.name}对${target.name}使用了${action.wine ? '「酒」和' : ''}「杀」`)
      // 每次攻击都等待目标确认，避免通过响应时机暴露手牌。
      game.phase = 'dodge'
      break
    }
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
      } else if (game.trick?.card === '围营') {
        drawForEffect(game, game.players[game.turn], 2)
        finishTrick(game)
      } else {
        if (game.trick?.card === '决斗') record(game, `${player.name}在决斗中认输`)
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
      if (player.hand.length > player.hp) game.phase = 'discard'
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
  if (!game.players[game.turn].alive && (game.phase === 'play' || game.phase === 'discard')) {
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
    record(game, `${player.name}${reason}，身份为${player.role}`)
  }
  game.version++
  if (settleWinner(game)) return
  const trick = game.trick
  if (trick) {
    // 已经造成的伤害仍需完成救援，后面尚未轮到的离场玩家直接跳过。
    trick.targets = trick.targets.filter((seat, index) => index === 0 || game.players[seat].alive)
  }
  if (game.phase === 'rescue' && game.players[game.target!].alive) {
    game.rescuers = game.rescuers.filter(seat => game.players[seat].alive)
    checkRescue(game, game.players[game.target!])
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
  if (actorSeat(game) !== seat) return false
  const player = game.players[seat]
  const action = choices(game, player).find(choice => isDeepStrictEqual(choice, input))
  if (!action) return false
  perform(game, player, action)
  skipDepartedTurn(game)
  game.version++
  return true
}

export function view(game: Game, viewer: number) {
  const actor = actorSeat(game)
  const living = turnOrder(game, viewer)
  const actions = actor === viewer ? choices(game, game.players[viewer]) : []
  return {
    viewer, version: game.version, round: game.round, turn: game.turn, actor,
    phase: game.phase, target: game.target, winner: game.winner, attacked: game.attacked,
    attackDamage: game.phase === 'dodge' ? game.attackDamage : null,
    trick: game.trick?.card ?? null,
    targets: game.trick ? [...game.trick.targets] : [],
    counterDepth: game.trick?.depth ?? 0,
    counterMs: game.phase === 'counter' ? Math.max(0, game.trick!.deadline - Date.now()) : 0,
    deckCount: game.deck.length, discardCount: game.discard.length,
    players: game.players.map(({ seat, name, role, alive, left, hp, maxHp, hand, mounts }) => ({
      seat, name, alive, left, hp, maxHp, handCount: hand.length,
      mounts: Object.values(mounts),
      distance: alive && game.players[viewer].alive && seat !== viewer ? distance(living, game.players[seat]) : null,
      role: seat === viewer || role === '主公' || !alive || game.winner ? role : null,
    })),
    hand: [...game.players[viewer].hand], actions, log: game.log,
  }
}

export type GameView = ReturnType<typeof view>
