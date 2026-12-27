export const weaponRange = { 诸葛连弩: 1, 青釭剑: 2, 丈八蛇矛: 3, 麒麟弓: 5 } as const
export type Weapon = keyof typeof weaponRange
export type Armor = '护心镜' | '白银狮子'
export type Mount = '赤兔' | '的卢'
export type Equipment = Weapon | Armor | Mount

export function isWeapon(card: string): card is Weapon {
  return Object.hasOwn(weaponRange, card)
}

export function isArmor(card: string): card is Armor {
  return card === '护心镜' || card === '白银狮子'
}

export function isEquipment(card: string): card is Equipment {
  return isWeapon(card) || isArmor(card) || card === '赤兔' || card === '的卢'
}
