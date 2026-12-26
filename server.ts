import { readFile } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import { networkInterfaces } from 'node:os'
import type { ViteDevServer } from 'vite'
import { postMessage, type ChatMessage } from './chat.ts'
import { characters, usernameError } from './names.ts'
import { actorSeat, createGame, expireCounters, leaveGame, submit, view, type Game, type GameSize } from './game.ts'

const lan = process.argv.includes('--lan') && !process.argv.includes('--dev')
const port = Number(process.env.PORT ?? 56790)
const server = createServer()
const contentTypes = new Map([
  ['.html', 'text/html'],
  ['.js', 'text/javascript'],
  ['.css', 'text/css'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
])

let vite: ViteDevServer | undefined
if (process.argv.includes('--dev')) {
  const { createServer: createViteServer } = await import('vite')
  vite = await createViteServer({
    root: 'web',
    server: { middlewareMode: true, hmr: { server } },
  })
}

interface Room {
  mode: 'local' | 'online'
  size: GameSize
  members: { key: string, lastSeen: number, username: string }[]
  game: Game | null
  inboxes: ChatMessage[][]
  lastUse: number
}

const rooms = new Map<string, Room>()
const disconnectTimeout = 60_000

function updateRoom(room: Room, now: number) {
  if (room.game) expireCounters(room.game, now)
  if (room.mode !== 'online' || room.game?.winner) return
  const cutoff = now - disconnectTimeout
  if (!room.game) {
    room.members = room.members.filter(member => member.lastSeen > cutoff)
    return
  }
  const expired = room.game.players
    .filter(player => player.alive && room.members[player.seat].lastSeen <= cutoff)
    .map(player => player.seat)
  if (expired.length) leaveGame(room.game, expired, '掉线超时退出')
}

setInterval(() => {
  const now = Date.now()
  for (const room of rooms.values()) updateRoom(room, now)
}, 1000).unref()

setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000
  for (const [id, room] of rooms) {
    if (room.lastUse < cutoff) rooms.delete(id)
  }
}, 60 * 60 * 1000).unref()

async function api(request: IncomingMessage, response: ServerResponse, path: string) {
  function send(status: number, data: unknown) {
    response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    response.end(JSON.stringify(data))
  }

  const method = request.method
  if (method === 'GET' && path === '/api/health') return send(200, { ok: true })
  const key = request.headers.authorization?.match(/^Bearer ([a-f0-9]{32})$/)?.[1]
  if (!key) return send(401, { error: '缺少席位凭证' })
  let body: { size?: unknown, mode?: unknown, version?: unknown, action?: unknown, text?: unknown, viewer?: unknown, username?: unknown, localNames?: unknown } = {}
  if (method === 'POST') {
    let text = ''
    request.setEncoding('utf8')
    for await (const chunk of request) {
      text += chunk
      if (text.length > 4096) return send(413, { error: '请求过长' })
    }
    try {
      body = JSON.parse(text) ?? {}
    } catch {
      return send(400, { error: '请求需要 JSON 格式' })
    }
  }

  const username = typeof body.username === 'string' ? body.username.trim() : ''
  if (method === 'POST' && path === '/api/games') {
    const { mode, size } = body
    if (size !== 2 && size !== 5 && size !== 8) return send(400, { error: '请选择单挑、五人局或八人局' })
    if (mode !== 'local' && mode !== 'online') return send(400, { error: '请选择对局模式' })
    const names = [username]
    if (mode === 'local' && Array.isArray(body.localNames)) {
      for (const name of body.localNames.slice(0, size - 1)) names.push(typeof name === 'string' ? name.trim() : '')
    }
    for (const [index, name] of names.entries()) {
      const error = usernameError(name, names.slice(0, index))
      if (error) return send(400, { error })
    }
    const id = crypto.randomUUID()
    const game = mode === 'local' ? createGame(size, mode, names) : null
    const now = Date.now()
    const inboxes = Array.from({ length: size }, () => [])
    rooms.set(id, { mode, size, members: [{ key, lastSeen: now, username }], game, inboxes, lastUse: now })
    return send(201, { id })
  }
  const match = path.match(/^\/api\/games\/([^/]+)\/(view|actions|join|leave|chat)$/)
  if (!match) return send(404, { error: '接口不存在' })
  const [, id, route] = match
  const room = rooms.get(id)
  if (!room) return send(404, { error: '对局已失效' })
  if (method !== (route === 'view' ? 'GET' : 'POST')) return send(405, { error: '请求方法不正确' })

  const now = Date.now()
  updateRoom(room, now)
  const { members, size, mode } = room
  let seat = members.findIndex(member => member.key === key)
  if (route === 'join' && seat < 0) {
    if (mode === 'local') return send(403, { error: '同机对局仅可在原设备操作' })
    if (room.game) return send(409, { error: '房间已满' })
    const error = usernameError(username, members.map(member => member.username))
    if (error) return send(400, { error })
    seat = members.push({ key, lastSeen: now, username }) - 1
    if (members.length === size) room.game = createGame(size, mode, members.map(member => member.username))
  }
  if (seat < 0) return send(403, { error: '请先加入房间' })
  room.lastUse = now
  members[seat].lastSeen = now
  const { game } = room
  if (!game) {
    if (route === 'actions' || route === 'chat') return send(409, { error: '正在等待其他玩家' })
    if (route === 'leave') {
      members.splice(seat, 1)
      return send(200, { left: true })
    }
    const names = members.map((member, i) => member.username || characters[i])
    return send(200, { id, mode, size, joined: members.length, viewer: seat, names })
  }

  const viewer = () => mode === 'local' ? actorSeat(game) ?? game.turn : seat
  if (route === 'chat') {
    const from = viewer()
    if (game.players[from].left) return send(403, { error: '你已退出本局' })
    if (mode === 'local' && (game.winner || from !== body.viewer || game.version !== body.version)) {
      return send(409, { error: '牌局已更新，请确认当前席位' })
    }
    const error = postMessage(game, room.inboxes, from, body.text)
    if (error) return send(400, { error })
    return send(200, { messages: room.inboxes[from] })
  }
  if (route === 'leave') {
    if (mode === 'local') return send(400, { error: '仅联机玩家可退出席位' })
    leaveGame(game, [seat], '主动退出')
  } else if (route === 'actions') {
    // 开局装备互不影响，其他席位的操作不会使本人的请求过期。
    const minimum = game.setupVersions?.get(seat) ?? game.version
    if (typeof body.version !== 'number' || !Number.isInteger(body.version) ||
        body.version < minimum || body.version > game.version) return send(409, { error: '牌局已更新' })
    if (!submit(game, viewer(), body.action)) return send(400, { error: '当前无法执行此操作' })
  }
  const current = viewer()
  const inbox = room.inboxes[current]
  const unchanged = mode === 'online' && request.headers['x-chat-id'] === String(inbox.at(-1)?.id ?? 0)
  const messages = unchanged || game.players[current].left || (mode === 'local' && game.winner) ? undefined : inbox
  send(200, { id, mode, ...view(game, current), messages })
}

server.on('request', (request, response) => {
  const path = request.url?.split('?')[0] ?? '/'
  if (path === '/api' || path.startsWith('/api/')) {
    api(request, response, path).catch(error => {
      console.error(error)
      response.writeHead(500).end()
    })
    return
  }

  if (vite) {
    vite.middlewares(request, response)
    return
  }

  servePage(path, response)
})

function servePage(path: string, response: ServerResponse) {
  const file = path === '/' ? '/index.html' : path
  const type = contentTypes.get(extname(file))
  if (!type || (file !== '/index.html' && !/^\/assets\/[\w.-]+$/.test(file))) {
    response.writeHead(404).end()
    return
  }

  readFile(new URL(`./web/dist${file}`, import.meta.url), (error, data) => {
    if (error) {
      response.writeHead(404).end()
      return
    }

    response.writeHead(200, { 'Content-Type': type })
    response.end(data)
  })
}

server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  if (lan) {
    for (const address of Object.values(networkInterfaces()).flat()) {
      if (address?.family === 'IPv4' && !address.internal) {
        console.log(`局域网 http://${address.address}:${port}`)
      }
    }
  }
  console.log(`本机 http://127.0.0.1:${port}`)
})
