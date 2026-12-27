import assert from 'node:assert/strict'
import test from 'node:test'
import { actorSeat, createGame, leaveGame, submit, view, type Action, type Game } from './game.ts'
import { effectIds, effects, type Effect } from './effects.ts'

function act(game: Game, action: Action) {
  assert.ok(submit(game, actorSeat(game)!, action), `${game.phase} ${JSON.stringify(action)}`)
}

function duel(first: Effect, second: Effect) {
  const game = createGame(2)
  const a = game.players[game.firstSeat]
  const b = game.players[1 - game.firstSeat]
  for (const [player, effect] of [[a, first], [b, second]] as const) {
    player.offers[0] = effect
    player.hand = []
    act(game, { type: 'confirmSetup', effect })
  }
  return { game, a, b }
}

test('各模式初始化必须五选一，确认后锁定，全部确认后才公开并调整体力', () => {
  for (const size of [2, 5, 8] as const) {
    const game = createGame(size, 'online')
    const first = game.firstSeat
    const other = (first + 1) % size
    for (const p of game.players) {
      const choices = view(game, p.seat).actions.filter(a => a.type === 'confirmSetup')
      assert.deepEqual(choices.map(a => a.effect), p.offers)
      assert.equal(new Set(p.offers).size, 5)
      const invalid = effectIds.find(id => !p.offers.includes(id))!
      assert.equal(submit(game, p.seat, { type: 'confirmSetup', effect: invalid }), false)
      assert.equal(submit(game, p.seat, { type: 'end' }), false)
    }
    const me = game.players[first]
    me.hand = ['青釭剑', '杀', '酒', '闪']
    const offers = [...me.offers]
    assert.ok(submit(game, first, { type: 'equip', card: '青釭剑' }))
    assert.deepEqual(me.offers, offers)
    me.offers[0] = 'doubleAttack'
    const alternate = structuredClone(game)
    alternate.players[first].offers[0] = 'costlyCounter'
    assert.ok(submit(game, first, { type: 'confirmSetup', effect: 'doubleAttack' }))
    assert.ok(submit(alternate, first, { type: 'confirmSetup', effect: 'costlyCounter' }))
    assert.deepEqual(view(game, other), view(alternate, other))
    assert.equal(view(game, other).players[first].effect, null)
    assert.equal(view(game, first).players[first].effect, 'doubleAttack')
    assert.equal(submit(game, first, { type: 'confirmSetup', effect: me.offers[1] }), false)
    for (const p of game.players) {
      if (p !== me) assert.ok(submit(game, p.seat, { type: 'confirmSetup', effect: p.offers[0] }))
    }
    assert.equal(game.round, 1)
    for (const p of view(game, other).players) {
      assert.equal(p.effect, game.players[p.seat].effect)
      assert.equal(p.maxHp, (p.role === '主公' ? 5 : 4) + effects[p.effect!].hp)
      assert.equal(p.hp, p.maxHp)
      assert.ok(!('offers' in p))
    }
  }
})

test('开局空手摸四张，调整手牌上限，结束摸牌在弃牌之后', () => {
  const { game, a, b } = duel('emptyDraw', 'peacefulDraw')
  assert.equal(a.hand.length, 4)
  a.effect = 'extraHand'
  a.hand.push('闪', '闪')
  act(game, { type: 'end' })
  assert.equal(game.turn, b.seat)
  b.hand = ['杀', '杀', '杀', '杀', '杀']
  act(game, { type: 'end' })
  act(game, { type: 'discard', cards: ['杀'] })
  assert.equal(b.hand.length, 5)
  assert.equal(game.turn, a.seat)
})

test('主动换牌只限一次，锦囊换牌包含无懈和延时锦囊', () => {
  const { game, a, b } = duel('exchange', 'cycleTrick')
  a.hand = ['杀', '杀']
  act(game, { type: 'activate', cards: ['杀', '杀'] })
  assert.equal(a.hand.length, 2)
  assert.ok(!view(game, a.seat).actions.some(a => a.type === 'activate'))
  act(game, { type: 'end' })
  b.hand = ['酒', '无懈可击', '闪电']
  assert.equal(submit(game, b.seat, { type: 'activate', cards: ['酒'] }), false)
  act(game, { type: 'activate', cards: ['无懈可击'] })
  assert.equal(b.hand.length, 3)
})

test('无效的防具不减伤，准备阶段收回白银狮子时回血', () => {
  const { game, a, b } = duel('disable', 'extraHand')
  a.armor = '白银狮子'
  act(game, { type: 'activateGear', card: '白银狮子' })
  act(game, { type: 'end' })
  b.hand = ['酒', '杀']
  act(game, { type: 'attack', target: a.seat, wine: true })
  act(game, { type: 'pass' })
  assert.equal(a.hp, 2)
  act(game, { type: 'end' })
  assert.equal(a.hp, 3)
  assert.equal(a.disabled, null)
  assert.equal(a.armor, null)
  assert.ok(a.hand.includes('白银狮子'))
  assert.ok(!game.discard.includes('白银狮子'))
})

test('额外弃牌使本次防具无效，受伤摸牌等到濒死者获救', () => {
  const { game, a, b } = duel('pierce', 'hurtDraw')
  a.hand = ['杀', '酒', '闪']
  b.hp = 1
  b.armor = '护心镜'
  b.hand = ['桃']
  act(game, { type: 'attack', target: b.seat, wine: true })
  assert.equal(game.phase, 'pierce')
  assert.equal(submit(game, a.seat, { type: 'discard', cards: ['酒'] }), false)
  act(game, { type: 'discard', cards: ['闪'] })
  act(game, { type: 'pass' })
  assert.equal(game.phase, 'rescue')
  assert.deepEqual(b.hand, ['桃'])
  act(game, { type: 'rescue' })
  assert.equal(b.hand.length, 2)
  assert.equal(b.armor, '护心镜')
  assert.equal(game.ignoreArmor, false)
})

test('手中装备用作闪和杀被躲过摸牌受各自次数限制', () => {
  const { game, a, b } = duel('dodgedDraw', 'gearDodge')
  a.weapon = '诸葛连弩'
  a.hand = ['杀', '杀']
  b.hand = ['闪', '护心镜', '麒麟弓']
  act(game, { type: 'attack', target: b.seat })
  act(game, { type: 'dodge', via: '护心镜' })
  act(game, { type: 'attack', target: b.seat })
  assert.equal(submit(game, b.seat, { type: 'dodge', via: '麒麟弓' }), false)
  act(game, { type: 'dodge' })
  assert.equal(a.hand.length, 1)
  act(game, { type: 'end' })
  act(game, { type: 'end' })
  a.hand = ['万箭齐发']
  act(game, { type: 'trick', card: '万箭齐发' })
  act(game, { type: 'respond', card: '闪', via: '麒麟弓' })
  assert.equal(b.hp, b.maxHp)
})

test('决斗与南蛮中的响应摸牌共用每轮次数，支持蛇矛和杀闪互换', () => {
  const { game, a, b } = duel('swap', 'responseDraw')
  a.hand = ['决斗', '闪', '南蛮入侵', '闪', '酒']
  b.hand = ['桃', '酒', '杀', '杀']
  b.weapon = '丈八蛇矛'
  act(game, { type: 'trick', card: '决斗', target: b.seat })
  act(game, { type: 'pass' })
  act(game, { type: 'spear', cards: ['桃', '酒'] })
  assert.equal(b.hand.length, 3)
  act(game, { type: 'respond', card: '杀', via: '闪' })
  act(game, { type: 'respond', card: '杀' })
  act(game, { type: 'pass' })
  act(game, { type: 'trick', card: '南蛮入侵' })
  act(game, { type: 'respond', card: '杀' })
  assert.equal(b.hand.length, 1)
  act(game, { type: 'attack', target: b.seat, via: '闪', wine: true })
  assert.equal(game.attackDamage, 2)
  assert.deepEqual(a.hand, [])
})

test('准备阶段先弃牌回血，判定重掷可保留到第二张判定，重掷后必须采用结果', t => {
  const { game, a, b } = duel('reroll', 'recover')
  b.hand = ['杀', '杀']
  b.hp = 1
  act(game, { type: 'end' })
  assert.equal(game.phase, 'prepare')
  act(game, { type: 'discard', cards: ['杀', '杀'] })
  assert.equal(b.hp, 2)
  assert.equal(b.hand.length, 2)
  a.judgments = Array.from({ length: 3 }, () => ({ card: '乐不思蜀', source: b.seat }))
  act(game, { type: 'end' })
  const rolls = [0, .75, 0, 0]
  t.mock.method(Math, 'random', () => rolls.shift()!)
  act(game, { type: 'roll' })
  act(game, { type: 'pass' })
  act(game, { type: 'roll' })
  assert.equal(game.lastRoll?.suit, '黑桃')
  assert.equal(game.skipPlay, false)
  act(game, { type: 'roll' })
  assert.equal(game.lastRoll?.suit, '红桃')
  act(game, { type: 'roll' })
  assert.equal(game.phase, 'play')
  assert.equal(rolls.length, 0)
})

test('双杀次数、诸葛连弩与杀当闪', () => {
  const { game, a, b } = duel('doubleAttack', 'swap')
  a.hand = ['杀', '杀', '杀', '杀', '诸葛连弩']
  b.hand = ['杀']
  const attack = { type: 'attack', target: b.seat } as const
  act(game, attack)
  act(game, { type: 'dodge', via: '杀' })
  act(game, attack)
  act(game, { type: 'pass' })
  assert.equal(submit(game, a.seat, attack), false)
  act(game, { type: 'equip', card: '诸葛连弩' })
  act(game, attack)
  act(game, { type: 'pass' })
  act(game, { type: 'unequip', card: '诸葛连弩' })
  assert.equal(submit(game, a.seat, attack), false)
})

test('无懈及反制均须补基本牌，弃牌上限减一', () => {
  const { game, a, b } = duel('costlyCounter', 'costlyCounter')
  a.hand = ['乐不思蜀', '无懈可击', '酒']
  b.hand = ['无懈可击', '桃']
  act(game, { type: 'trick', card: '乐不思蜀', target: b.seat })
  assert.equal(submit(game, b.seat, { type: 'counter' }), false)
  act(game, { type: 'counter', cost: '桃' })
  assert.equal(submit(game, a.seat, { type: 'counter' }), false)
  act(game, { type: 'counter', cost: '酒' })
  assert.deepEqual([a.hand, b.hand], [[], []])
  assert.equal(b.judgments.length, 1)
  a.hand = Array(6).fill('杀')
  act(game, { type: 'end' })
  assert.deepEqual(view(game, a.seat).actions, [{ type: 'discard', cards: ['杀'] }])
})

test('出牌前增强能与酒叠加，所有主动杀都生效，伤害上限逐次结算', () => {
  const { game, a, b } = duel('boost', 'damageCap')
  a.hand = ['诸葛连弩', '杀', '杀', '酒', '桃']
  const late = structuredClone(game)
  act(late, { type: 'equip', card: '诸葛连弩' })
  assert.equal(submit(late, a.seat, { type: 'activate', cards: ['桃'] }), false)
  act(game, { type: 'activate', cards: ['桃'] })
  act(game, { type: 'equip', card: '诸葛连弩' })
  act(game, { type: 'attack', target: b.seat, wine: true })
  assert.equal(game.attackDamage, 3)
  assert.equal(view(game, b.seat).attackDamage, 2)
  act(game, { type: 'pass' })
  act(game, { type: 'attack', target: b.seat })
  act(game, { type: 'pass' })
  assert.equal(b.hp, 1)
  act(game, { type: 'end' })
  assert.equal(game.boosted, false)
})

test('联机初始化跳过退出席位，留场玩家正常公开效果', () => {
  const game = createGame(5, 'online')
  const leaving = game.players.find(p => p.role === '忠臣')!
  for (const p of game.players) {
    if (p !== leaving) assert.ok(submit(game, p.seat, { type: 'confirmSetup', effect: p.offers[0] }))
  }
  leaveGame(game, [leaving.seat], '掉线超时退出')
  assert.equal(game.round, 1)
  assert.equal(game.phase, 'play')
  assert.equal(leaving.effect, null)
})

test('跳过出牌阶段时仍按上限弃牌，不触发结束摸牌', t => {
  const { game, a, b } = duel('extraHand', 'peacefulDraw')
  b.judgments = [{ card: '乐不思蜀', source: a.seat }]
  b.hand = ['杀', '杀', '杀']
  act(game, { type: 'end' })
  t.mock.method(Math, 'random', () => .75)
  act(game, { type: 'roll' })
  assert.equal(game.phase, 'discard')
  act(game, { type: 'discard', cards: ['杀'] })
  assert.equal(b.hand.length, 4)
  assert.equal(game.turn, a.seat)
})

test('无效装备可以被替换，不会重复收回或令新装备无效', () => {
  const { game, a } = duel('disable', 'emptyDraw')
  a.weapon = '丈八蛇矛'
  a.hand = ['麒麟弓', '酒']
  act(game, { type: 'activateGear', card: '丈八蛇矛' })
  assert.ok(!view(game, a.seat).actions.some(action => action.type === 'spear'))
  act(game, { type: 'equip', card: '麒麟弓' })
  assert.equal(a.disabled, null)
  assert.equal(a.weapon, '麒麟弓')
  assert.deepEqual(game.discard, ['丈八蛇矛'])
  act(game, { type: 'end' })
  act(game, { type: 'end' })
  assert.equal(a.hand.length, 3)
})

test('防具失效可以放弃，青釭剑已无视防具时不重复询问', () => {
  const { game, a, b } = duel('pierce', 'hurtDraw')
  a.weapon = '诸葛连弩'
  a.hand = ['杀', '杀', '闪']
  b.armor = '护心镜'
  act(game, { type: 'attack', target: b.seat })
  act(game, { type: 'pass' })
  act(game, { type: 'pass' })
  act(game, { type: 'mirror' })
  assert.equal(b.hand.length, 0)
  assert.equal(a.usedRound, 0)
  b.armor = '白银狮子'
  act(game, { type: 'attack', target: b.seat })
  assert.equal(game.phase, 'pierce')
  const other = duel('pierce', 'damageCap')
  other.a.weapon = '青釭剑'
  other.a.hand = ['杀', '闪']
  other.b.armor = '护心镜'
  act(other.game, { type: 'attack', target: other.b.seat })
  assert.equal(other.game.phase, 'dodge')
  assert.equal(other.game.ignoreArmor, true)
})
