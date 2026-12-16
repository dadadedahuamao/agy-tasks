// 浏览器里的看板。只在本机可用，并且只有看板自己打开的网页才能访问
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

interface Options {
  key: string
  /** 页面文件 */
  page: string
  call: (method: string, params: Record<string, unknown>) => Promise<unknown>
  log: (m: string) => void
}
/** 固定端口，后台重启后已经打开的网页还能接着用。被占用时依次换下一个 */
const PORT = Number(process.env.AGY_TASKS_PORT) || 4717
const TRIES = 10
const TICKET_FOR = 2 * 6e4
const MAX_BODY = 4 << 20
const NAME = 'agy-tasks'

export class Web {
  /** 最近一次被使用的时间 */
  usedAt = 0
  private o: Options
  private server?: Promise<Server>
  private port = 0
  /** 写在地址里的一次性口令，换成 Cookie 后立刻作废 */
  private tickets = new Map<string, number>()
  private pass: string
  constructor(o: Options) {
    this.o = o
    this.pass = createHmac('sha256', o.key).update('web').digest('hex')
  }
  get address() {
    return `http://127.0.0.1:${this.port}/`
  }
  async url() {
    this.server ??= this.listen()
    await this.server.catch((e) => {
      this.server = undefined
      throw e
    })
    this.usedAt = Date.now()
    for (const [k, at] of this.tickets) if (Date.now() - at > TICKET_FOR) this.tickets.delete(k)
    const ticket = randomBytes(18).toString('base64url')
    this.tickets.set(ticket, Date.now())
    return `${this.address}?t=${ticket}`
  }
  close() {
    void this.server?.then((s) => {
      s.close()
      s.closeAllConnections()
    }, () => {})
  }

  private async listen() {
    for (let i = 0; ; i++) {
      const s = createServer((q, r) => void this.serve(q, r).catch((e) => (this.o.log('网页请求失败：' + e.message), r.headersSent ? r.end() : r.writeHead(500).end())))
      const error = await new Promise<NodeJS.ErrnoException | null>((ok) => s.once('error', ok).listen(PORT + i, '127.0.0.1', () => ok(null)))
      if (!error) {
        this.port = PORT + i
        return s
      }
      // Windows 会保留一些端口，报的是没有权限
      if (!['EADDRINUSE', 'EACCES'].includes(error.code ?? '') || i >= TRIES) throw new Error('网页没有启动成功：' + error.message)
    }
  }
  private same(given: string | undefined) {
    const a = Buffer.from(given ?? '')
    const b = Buffer.from(this.pass)
    return a.length === b.length && timingSafeEqual(a, b)
  }
  private async serve(q: IncomingMessage, r: ServerResponse) {
    const host = `127.0.0.1:${this.port}`
    r.setHeader('Cache-Control', 'no-store')
    r.setHeader('X-Content-Type-Options', 'nosniff')
    r.setHeader('Referrer-Policy', 'no-referrer')
    // 域名解析到本机的其他网站不能访问
    if (q.headers.host !== host) return void r.writeHead(403).end()
    const url = new URL(q.url ?? '/', this.address)
    const cookie = new RegExp(`(?:^|;\\s*)${NAME}=([0-9a-f]+)`).exec(q.headers.cookie ?? '')?.[1]
    if (q.method === 'GET' && url.pathname === '/') {
      const ticket = url.searchParams.get('t')
      const at = ticket ? this.tickets.get(ticket) : undefined
      if (ticket && at) {
        this.tickets.delete(ticket)
        if (Date.now() - at < TICKET_FOR) return void r.writeHead(302, { Location: '/', 'Set-Cookie': `${NAME}=${this.pass}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` }).end()
      }
      if (ticket) return void r.writeHead(302, { Location: '/' }).end()
      r.setHeader('Content-Type', 'text/html; charset=utf-8')
      if (!this.same(cookie)) return void r.writeHead(403).end(note('请在 agy 里运行 /agy-tasks 打开任务看板。'))
      this.usedAt = Date.now()
      r.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
      return void r.writeHead(200).end(await readFile(this.o.page))
    }
    if (q.method !== 'POST' || url.pathname !== '/call') return void r.writeHead(404).end()
    // 只接受看板页面自己发来的请求
    if (q.headers.origin !== `http://${host}` || !String(q.headers['content-type']).startsWith('application/json') || !this.same(cookie)) return void r.writeHead(403).end()
    this.usedAt = Date.now()
    const parts: Buffer[] = []
    let size = 0
    for await (const d of q) {
      size += (d as Buffer).length
      if (size > MAX_BODY) return void r.writeHead(413).end()
      parts.push(d as Buffer)
    }
    let out: unknown
    try {
      const m = JSON.parse(Buffer.concat(parts).toString('utf8'))
      out = { value: (await this.o.call(String(m.method), m.params ?? {})) ?? null }
    } catch (e) {
      const { message, code } = e as Error & { code?: string }
      out = { error: { message, code } }
    }
    r.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(out))
  }
}
const note = (text: string) =>
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>任务看板</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.7 system-ui,'Microsoft YaHei UI',sans-serif;color:#555;background:#fafafa"><p>${text}</p></body></html>`
