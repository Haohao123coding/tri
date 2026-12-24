import { readFile } from 'node:fs'
import { createServer, type ServerResponse } from 'node:http'
import { extname } from 'node:path'
import type { ViteDevServer } from 'vite'

const port = Number(process.env.PORT ?? 3000)
const server = createServer()
const contentTypes = new Map([
  ['.html', 'text/html'],
  ['.js', 'text/javascript'],
  ['.css', 'text/css'],
])

let vite: ViteDevServer | undefined
if (process.argv.includes('--dev')) {
  const { createServer: createViteServer } = await import('vite')
  vite = await createViteServer({
    root: 'web',
    server: { middlewareMode: true, hmr: { server } },
  })
}

server.on('request', (request, response) => {
  const path = request.url?.split('?')[0] ?? '/'

  if (request.method === 'GET' && path === '/api/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ ok: true }))
    return
  }

  if (path === '/api' || path.startsWith('/api/')) {
    response.writeHead(404, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ error: '接口不存在' }))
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

    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` })
    response.end(data)
  })
}

server.listen(port, '127.0.0.1', () => {
  console.log(`http://127.0.0.1:${port}`)
})
