// 客户端左侧栏里的看板页面。由 Antigravity 客户端按 sidecars/board/sidecar.json 启动，
// 提供页面、转发页面的请求，并把客户端会话服务的地址报给后台
import { timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataDir } from './files.ts'
import { daemonScript, Wire } from './wire.ts'

const dist = path.dirname(fileURLToPath(import.meta.url))
const wire = new Wire(dataDir(), daemonScript(dist), APP_VERSION)
// 启动目录在插件的安装目录里，Windows 不能移动正在使用的目录，不离开就无法升级和卸载
process.chdir(os.homedir())
const { ANTIGRAVITY_SIDECAR_WEB_PORT: port, ANTIGRAVITY_SIDECAR_UI_TOKEN: pass = '', ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token, ANTIGRAVITY_AGENTAPI_EXE: exe } = process.env
const MAX_BODY = 4 << 20
const HEARTBEAT = 3000
/** 页面一直保持一个请求，中断超过这个时间就当作页面已经关闭 */
const HOLD = 2e4

const log = (m: string) => console.log(`[agy-tasks] ${m}`)
if (!Number(port) || !address || !token || !pass) {
  console.error('[agy-tasks] 缺少客户端提供的连接信息，这个程序只能由 Antigravity 客户端启动')
  process.exit(1)
}

/** 保持中的页面数量，以及最近一次有页面的时间 */
let holding = 0
let seenAt = 0
const same = (given: string) => {
  const [a, b] = [Buffer.from(given), Buffer.from(pass)]
  return a.length === b.length && timingSafeEqual(a, b)
}
/** 读取请求内容，超过上限时返回空 */
async function bodyOf(q: IncomingMessage) {
  const parts: Buffer[] = []
  let size = 0
  for await (const d of q) {
    size += (d as Buffer).length
    if (size > MAX_BODY) return undefined
    parts.push(d as Buffer)
  }
  return Buffer.concat(parts).toString('utf8')
}

const server = createServer(async (q, r) => {
  r.setHeader('Cache-Control', 'no-store')
  r.setHeader('X-Content-Type-Options', 'nosniff')
  r.setHeader('Referrer-Policy', 'no-referrer')
  try {
    const url = new URL(q.url ?? '/', 'http://localhost')
    // 客户端打开页面时在地址里带上口令，页面之后的请求放在请求头里
    if (!same(String(q.headers['x-sidecar-token'] ?? url.searchParams.get('token') ?? ''))) return void r.writeHead(401).end()
    if (q.method === 'GET' && url.pathname === '/') {
      r.setHeader('Content-Type', 'text/html; charset=utf-8')
      r.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'")
      return void r.end(await readFile(path.join(dist, 'board.html')))
    }
    if (q.method === 'POST' && url.pathname === '/hold') {
      holding++
      const timer = setTimeout(() => r.writeHead(204).end(), HOLD)
      r.on('close', () => {
        clearTimeout(timer)
        holding--
        seenAt = Date.now()
      })
      return void beat()
    }
    if (q.method !== 'POST' || url.pathname !== '/call') return void r.writeHead(404).end()
    const text = await bodyOf(q)
    if (text === undefined) return void r.writeHead(413).end()
    let out: unknown
    try {
      const m = JSON.parse(text)
      if (String(m.method).startsWith('client.')) throw new Error('不支持的操作 ' + m.method)
      out = { value: (await wire.call(String(m.method), m.params ?? {})) ?? null }
    } catch (e) {
      const { message, code } = e as Error & { code?: string }
      out = { error: { message, code } }
    }
    r.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(out))
  } catch (e) {
    console.error('[agy-tasks] 处理页面请求失败：' + (e as Error).message)
    if (r.headersSent) r.end()
    else r.writeHead(500).end()
  }
})
server.on('error', (e) => {
  console.error('[agy-tasks] 看板页面没有启动成功：' + e.message)
  process.exit(1)
})
server.listen(Number(port), '127.0.0.1', () => log(`看板页面已启动，端口 ${port}`))

let failed = false
/** 定时把会话服务的地址报给后台，后台重启后也能重新连上 */
async function beat() {
  try {
    await wire.call('client.hello', { address, token, exe, page: holding ? Date.now() : seenAt })
    if (failed) log('已重新连接后台')
    failed = false
  } catch (e) {
    if (!failed) console.error('[agy-tasks] 连接后台失败：' + (e as Error).message)
    failed = true
  }
}
void beat()
setInterval(() => void beat(), HEARTBEAT)
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, () => {
    wire.close()
    process.exit(0)
  })
