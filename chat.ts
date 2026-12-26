import type { Game } from './game.ts'
import { characters } from './names.ts'

export interface ChatMessage {
  id: number
  from: number
  to: number | null
  text: string
}

// 每个席位的消息独立编号、保留，私信不会影响其他人的历史或未读数。
export function postMessage(game: Game, inboxes: ChatMessage[][], from: number, input: unknown) {
  if (typeof input !== 'string' || !input.trim()) return '请输入消息'
  let text = input.trim()
  if (text.length > 300) return '消息不能超过 300 个字符'
  let to: number | null = null
  if (/^[/／]/.test(text)) {
    const match = text.match(/^[/／]w\s+(\S+)\s+([\s\S]+)$/i)
    if (!match) return '私信格式为 /w 玩家 消息内容'
    const name = match[1].replace(/^<(.+)>$/, '$1')
    const number = name.match(/^(\d+)(?:号位)?$/)
    const player = game.players.find(p => p.name === name || characters[p.seat] === name ||
      `${p.name}（${characters[p.seat]}）` === name) ?? (number ? game.players[Number(number[1]) - 1] : undefined)
    if (!player) return '找不到该玩家，请检查用户名、角色名或座号'
    if (player.left) return '这名玩家已退出'
    if (player.seat === from) return '不能给自己发私信'
    to = player.seat
    text = match[2].trim()
  }
  for (const player of game.players) {
    if (player.left || (to !== null && player.seat !== from && player.seat !== to)) continue
    const inbox = inboxes[player.seat]
    inbox.push({ id: (inbox.at(-1)?.id ?? 0) + 1, from, to, text })
    if (inbox.length > 100) inbox.shift()
  }
}
