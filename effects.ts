// short 对应规则表中的简称，键只用于通信和结算。
export const effects = {
  emptyDraw: { short: '无牌摸 4', hp: 0, timing: '摸牌阶段', text: '若摸牌前没有手牌，改为摸 4 张牌。' },
  extraHand: { short: '牌限 +2', hp: 0, timing: '弃牌阶段', text: '手牌上限为当前体力加 2。' },
  exchange: { short: '换牌 1-2', hp: -1, timing: '出牌阶段，限一次', text: '可以弃置 1 至 2 张手牌，再摸等量的牌。' },
  disable: { short: '收回装备', hp: 0, timing: '出牌阶段，限一次', text: '可以令自己的一件装备无效。下次准备阶段将其收回手牌，照常结算装备离开时的效果。' },
  pierce: { short: '弃牌无效防御', hp: 0, timing: '出牌阶段，限一次', text: '用【杀】指定目标后，可以额外弃置 1 张手牌，使目标的防具对此次攻击无效。' },
  dodgedDraw: { short: '被闪摸 1', hp: 0, timing: '出牌阶段，限一次', text: '你的【杀】被【闪】躲过后，摸 1 张牌。' },
  gearDodge: { short: '装备当闪', hp: 1, timing: '响应时，每轮限一次', text: '可以将手中的 1 张装备牌当作【闪】打出，也可响应【万箭齐发】。' },
  responseDraw: { short: '锦囊出杀摸 1', hp: 0, timing: '响应时，每轮限一次', text: '在【决斗】或【南蛮入侵】中打出【杀】后，摸 1 张牌。包括用【丈八蛇矛】打出的【杀】。' },
  reroll: { short: '判定重掷', hp: 0, timing: '判定阶段，限一次', text: '看到自己的花色骰结果后，可以重掷一次，必须采用第二次的结果。' },
  hurtDraw: { short: '受伤摸 2', hp: -1, timing: '受伤后，每轮限一次', text: '实际扣减体力后，若仍在场，摸 2 张牌。若濒死，先结算救援，获救后再摸牌。' },
  recover: { short: '1 血弃 2 回 1', hp: 0, timing: '准备阶段', text: '若体力为 1，可以弃置 2 张手牌，回复 1 点体力。' },
  peacefulDraw: { short: '未杀摸牌', hp: 0, timing: '结束阶段', text: '若本回合未跳过出牌阶段且未主动使用【杀】，摸 1 张牌。此后无需再弃牌。' },
  swap: { short: '杀当闪闪当杀', hp: -1, timing: '出牌阶段及响应时', text: '可以将【杀】当作【闪】，或将【闪】当作【杀】使用或打出。' },
  doubleAttack: { short: '2 次出杀', hp: -1, timing: '出牌阶段', text: '每回合可以使用 2 张【杀】。装备【诸葛连弩】期间仍不限次数。' },
  costlyCounter: { short: '无效需牌 牌限 -1', hp: 2, timing: '响应时及弃牌阶段', text: '使用【无懈可击】需额外支付 1 张基本牌。手牌上限为当前体力减 1。' },
  damageCap: { short: '最大 2 伤', hp: 1, timing: '受到伤害时', text: '单次最多受到 2 点伤害。' },
  boost: { short: '弃牌加伤', hp: -1, timing: '出牌前，每轮限一次', text: '出牌阶段出牌前，可以弃置 1 张牌，使本阶段主动使用的所有【杀】伤害加 1。' },
  cycleTrick: { short: '锦囊重铸', hp: 0, timing: '出牌阶段，限一次', text: '可以弃置手中的任意 1 张锦囊牌，再摸 1 张牌。' },
} as const

export type Effect = keyof typeof effects
export const effectIds = Object.keys(effects) as Effect[]
