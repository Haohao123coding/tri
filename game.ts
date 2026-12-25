import { isDeepStrictEqual } from 'node:util'

export type Role = '主公' | '忠臣' | '反贼' | '内奸'
export type Card = '杀' | '闪' | '桃'
type Winner = '主公与忠臣' | '反贼' | '内奸'
type Phase = 'play' | 'dodge' | 'rescue' | 'discard' | 'over'

export type Action =
  | { type: 'attack', target: number }
  | { type: 'discard', cards: Card[] }
  | { type: 'heal' | 'dodge' | 'rescue' | 'pass' | 'end' }

interface Player {
  seat: number
  name: string
  role: Role
  hp: number
  maxHp: number
  alive: boolean
  left: boolean
  hand: Card[]
}

export interface Game {
  players: Player[]
  deck: Card[]
  discard: Card[]
  round: number
  turn: number
  phase: Phase
  attacked: boolean
  target: number | null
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
    return { seat, name: names[seat], role, maxHp, hp: maxHp, alive: true, left: false, hand: [] }
  })
  const deck: Card[] = [
    ...Array<Card>(54).fill('杀'),
    ...Array<Card>(18).fill('闪'),
    ...Array<Card>(8).fill('桃'),
  ]
  const game: Game = {
    players, deck: shuffle(deck), discard: [], round: 0,
    turn: players.findIndex(player => player.role === '主公'),
    phase: 'play', attacked: false, target: null, rescuers: [],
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
      game.deck = shuffle(game.discard)
      game.discard = []
      record(game, '弃牌堆洗成了新的牌堆')
    }
    player.hand.push(game.deck.pop()!)
  }
}

function discard(game: Game, player: Player, card: Card) {
  player.hand.splice(player.hand.indexOf(card), 1)
  game.discard.push(card)
}

// 从当前回合玩家开始，座位编号沿逆时针增加。
function turnOrder(game: Game) {
  const { players, turn } = game
  return [...players.slice(turn), ...players.slice(0, turn)].filter(player => player.alive)
}

function beginTurn(game: Game) {
  const player = game.players[game.turn]
  if (player.role === '主公') game.round++
  game.phase = 'play'
  game.attacked = false
  draw(game, player, 2)
  record(game, `${player.name}的回合，摸了 2 张牌`)
}

function nextTurn(game: Game) {
  game.turn = turnOrder(game).find(player => player.seat !== game.turn)!.seat
  beginTurn(game)
}

export function actorSeat(game: Game) {
  if (game.phase === 'over') return null
  if (game.phase === 'dodge') return game.target
  if (game.phase === 'rescue') return game.rescuers[0]
  return game.turn
}

// 同名牌等价，只列出不同的弃牌组合。
function discardChoices(hand: Card[], count: number): Action[] {
  const amounts = (card: Card) => hand.filter(item => item === card).length
  const choices: Action[] = []
  for (let kills = Math.min(count, amounts('杀')); kills >= 0; kills--) {
    for (let dodges = Math.min(count - kills, amounts('闪')); dodges >= 0; dodges--) {
      const heals = count - kills - dodges
      if (heals > amounts('桃')) continue
      const cards: Card[] = [
        ...Array<Card>(kills).fill('杀'),
        ...Array<Card>(dodges).fill('闪'),
        ...Array<Card>(heals).fill('桃'),
      ]
      choices.push({ type: 'discard', cards })
    }
  }
  return choices
}

function choices(game: Game, player: Player): Action[] {
  switch (game.phase) {
    case 'play': {
      const actions: Action[] = []
      if (player.hp < player.maxHp && player.hand.includes('桃')) actions.push({ type: 'heal' })
      if (!game.attacked && player.hand.includes('杀')) {
        const living = turnOrder(game)
        const adjacent = new Set([living[1], living.at(-1)!])
        for (const target of adjacent) actions.push({ type: 'attack', target: target.seat })
      }
      actions.push({ type: 'end' })
      return actions
    }
    case 'discard':
      return discardChoices(player.hand, player.hand.length - player.hp)
    case 'dodge':
      if (!player.hand.includes('闪')) return [{ type: 'pass' }]
      return [{ type: 'dodge' }, { type: 'pass' }]
    case 'rescue':
      return [{ type: 'rescue' }, { type: 'pass' }]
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
    game.phase = 'over'
    game.target = null
    game.rescuers = []
    record(game, `${game.winner}获胜`)
  }
  return game.winner
}

function eliminate(game: Game, victim: Player) {
  victim.alive = false
  game.discard.push(...victim.hand.splice(0))
  record(game, `${victim.name}阵亡，身份为${victim.role}`)
  if (settleWinner(game)) return
  const killer = game.players[game.turn]
  if (!killer.alive) return
  if (victim.role === '反贼') {
    draw(game, killer, 3)
    record(game, `${killer.name}击杀反贼，摸了 3 张牌`)
  } else if (victim.role === '忠臣' && killer.role === '主公') {
    game.discard.push(...killer.hand.splice(0))
    record(game, '主公击杀忠臣，弃掉了全部手牌')
  }
}

function finishAttack(game: Game) {
  game.target = null
  game.rescuers = []
  game.phase = 'play'
}

function checkRescue(game: Game, target: Player) {
  if (target.hp > 0) {
    finishAttack(game)
    return
  }
  if (game.rescuers.length) {
    game.phase = 'rescue'
    return
  }
  finishAttack(game)
  eliminate(game, target)
}

function damage(game: Game, target: Player) {
  target.hp--
  record(game, `${game.players[game.turn].name}对${target.name}造成了 1 点伤害`)
  if (target.hp <= 0) {
    record(game, `${target.name}濒死，等待救援`)
    game.rescuers = turnOrder(game).filter(player => player.hand.includes('桃')).map(player => player.seat)
  }
  checkRescue(game, target)
}

function perform(game: Game, player: Player, action: Action) {
  switch (action.type) {
    case 'attack': {
      const target = game.players[action.target]
      discard(game, player, '杀')
      game.attacked = true
      game.target = action.target
      record(game, `${player.name}对${target.name}使用了「杀」`)
      // 每次攻击都等待目标确认，避免通过响应时机暴露手牌。
      game.phase = 'dodge'
      break
    }
    case 'dodge':
      discard(game, player, '闪')
      record(game, `${player.name}打出「闪」，躲过了攻击`)
      finishAttack(game)
      break
    case 'pass':
      if (game.phase === 'dodge') damage(game, player)
      else {
        game.rescuers.shift()
        checkRescue(game, game.players[game.target!])
      }
      break
    case 'heal':
    case 'rescue': {
      const target = game.players[game.target ?? player.seat]
      discard(game, player, '桃')
      target.hp++
      const recipient = target === player ? '自己' : target.name
      record(game, `${player.name}用「桃」为${recipient}回复了 1 点体力`)
      if (game.phase === 'rescue') {
        if (!player.hand.includes('桃')) game.rescuers.shift()
        checkRescue(game, target)
      }
      break
    }
    case 'end':
      if (player.hand.length > player.hp) game.phase = 'discard'
      else nextTurn(game)
      break
    case 'discard':
      for (const card of action.cards) discard(game, player, card)
      record(game, `${player.name}弃置了 ${action.cards.length} 张牌`)
      nextTurn(game)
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
    game.discard.push(...player.hand.splice(0))
    record(game, `${player.name}${reason}，身份为${player.role}`)
  }
  game.version++
  if (settleWinner(game)) return
  if (game.target !== null && !game.players[game.target].alive) {
    finishAttack(game)
  } else if (game.phase === 'rescue') {
    game.rescuers = game.rescuers.filter(seat => game.players[seat].alive)
    checkRescue(game, game.players[game.target!])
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
  const actions = actor === viewer ? choices(game, game.players[viewer]) : []
  return {
    viewer, version: game.version, round: game.round, turn: game.turn, actor,
    phase: game.phase, target: game.target, winner: game.winner, attacked: game.attacked,
    deckCount: game.deck.length, discardCount: game.discard.length,
    players: game.players.map(({ seat, name, role, alive, left, hp, maxHp, hand }) => ({
      seat, name, alive, left, hp, maxHp, handCount: hand.length,
      role: seat === viewer || role === '主公' || !alive || game.winner ? role : null,
    })),
    hand: [...game.players[viewer].hand], actions, log: game.log,
  }
}

export type GameView = ReturnType<typeof view>
