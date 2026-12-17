// 后台进程：保存任务、让 agy 执行，并提供浏览器里的看板。空闲且没有人使用时自动退出
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { appendFile, mkdir, rm, stat } from 'node:fs/promises'
import { createServer, type Socket } from 'node:net'
import path from 'node:path'
import { Feed, makeApi } from './api.ts'
import { connect } from './acp.ts'
import { ClientTalks } from './client.ts'
import { dataDir, fileKV, secret, socketPath } from './files.ts'
import { launch } from './folders.ts'
import { UPDATE_INITIAL_DELAY_MS } from '../shared/update.ts'
import { Service } from './service.ts'
import { Store } from './store.ts'
import { geminiDir } from './talks.ts'
import { Updater } from './updater.ts'
import { Web } from './web.ts'
import { lines } from './wire.ts'

const IDLE = 3e4
const buildId = (() => {
  try {
    return createHash('sha256').update(readFileSync(process.argv[1] ?? '')).digest('hex').slice(0, 8)
  } catch {
    return undefined
  }
})()
/** 浏览器把后台标签页的定时器放慢到每分钟一次，所以网页要多等一会儿 */
const WEB_IDLE = 15e4
const args = process.argv.slice(2)
/** 用户自己在终端里启动，一直运行，关闭 agy 后任务也会继续 */
const stay = args.includes('--stay')
const dir = args.find((a) => !a.startsWith('--')) || dataDir()
const logFile = path.join(dir, 'daemon.log')
const log = (m: string) => void appendFile(logFile, `${new Date().toISOString()} ${m.replace(/\s+/g, ' ').slice(0, 500)}\n`).catch(() => {})
process.on('uncaughtException', (e) => log('异常：' + (e.stack ?? e.message)))
process.on('unhandledRejection', (e) => log('异常：' + ((e as Error)?.stack ?? String(e))))

await mkdir(dir, { recursive: true })
if ((await stat(logFile).catch(() => null))?.size! > 1 << 20) await rm(logFile, { force: true })
const token = Buffer.from(await secret(dir))
const kv = fileKV(path.join(dir, 'data'))
const feed = new Feed()
const store = new Store(kv, log)
const client = new ClientTalks({ gemini: geminiDir, log })
const s = new Service({ store, connect, dir, log, client, post: (event, payload) => feed.push(event, payload as never) })
const updater = new Updater({
  currentVersion: APP_VERSION,
  repo: 'dadadedahuamao/agy-tasks',
  dataDir: dir,
  kv,
  runningCount: () => s.running,
  post: (event, payload) => feed.push(event, payload),
  log
})

let saving: NodeJS.Timeout | undefined
const api = makeApi(s, feed, (ui: unknown) => {
  clearTimeout(saving)
  saving = setTimeout(() => void kv.set('ui', ui).catch((e) => log('保存界面状态失败：' + e.message)), 500)
}, updater)
const sockets = new Set<Socket>()
let polled = 0
const web = new Web({
  key: token.toString(), page: path.join(path.dirname(process.argv[1]!), 'board.html'), log,
  call: async (method, params) => {
    if (method === 'events') polled = Date.now()
    await ready
    return api(method, params)
  }
})
/** 打开浏览器里的看板。只返回地址时由调用方自己打开 */
const openWeb = async (quiet: boolean) => {
  const url = await web.url()
  if (!quiet) await launch(url)
  return { url: web.address, opened: !quiet, link: quiet ? url : undefined }
}
const burstTimers = new Set<NodeJS.Timeout>()
let idleAt = Date.now()
let leaving = false
const quit = async () => {
  if (leaving) return
  leaving = true
  for (const t of burstTimers) clearTimeout(t)
  burstTimers.clear()
  server.close()
  web.close()
  await s.dispose().catch(() => {})
  process.exit(0)
}
/** 客户端断开连接时分三段脉冲抢占完成挂起的会话归档 */
const scheduleReleaseBurst = () => {
  for (const t of burstTimers) clearTimeout(t)
  burstTimers.clear()
  for (const delay of [250, 1200, 3000]) {
    const timer = setTimeout(() => {
      burstTimers.delete(timer)
      if (leaving || !s.hasPendingSync) return
      void ready.then(() => s.retryTalkArchives(true)).catch((e) => log('释放锁抢占同步会话异常：' + (e as Error).message))
    }, delay)
    timer.unref?.()
    burstTimers.add(timer)
  }
}

// 数据读完之前先占住地址，避免同时启动两个后台
let ready: Promise<unknown> = Promise.resolve()
const server = createServer((socket) => {
  let known = false
  const send = (o: unknown) => void (!socket.destroyed && socket.write(JSON.stringify(o) + '\n'))
  socket.on('error', () => {})
  socket.on('close', () => {
    sockets.delete(socket)
    if (!leaving && sockets.size === 0 && s.hasPendingSync) scheduleReleaseBurst()
  })
  lines(socket, async (m) => {
    if (!known) {
      const given = Buffer.from(String(m.hello?.token ?? ''))
      if (given.length !== token.length || !timingSafeEqual(given, token)) return void socket.destroy()
      known = true
      sockets.add(socket)
      return send({ hello: { version: APP_VERSION, build: buildId, busy: s.running > 0 } })
    }
    if (m.method === 'quit') {
      if (s.running) return send({ id: m.id, error: { message: '正在执行任务', code: 'conflict' } })
      send({ id: m.id, result: null })
      return void quit()
    }
    if (m.method === 'events') polled = Date.now()
    try {
      await ready
      // 客户端的连接信息只从插件进程接收，不对页面和工具开放
      if (m.method === 'client.hello') {
        if (m.params?.token) s.hello(m.params)
        return send({ id: m.id, result: { on: client.on, page: client.page, before: !!store.client?.page } })
      }
      send({ id: m.id, result: (m.method === 'web.open' ? await openWeb(!!m.params?.quiet) : await api(m.method, m.params)) ?? null })
    } catch (e) {
      const { code, message } = e as { code?: string; message: string }
      if (!code) log(`${m.method} 失败：${message}`)
      send({ id: m.id, error: { message, code: code ?? 'action_failed' } })
    }
  })
})
server.on('error', (e: NodeJS.ErrnoException) => {
  // 已经有一个后台在运行
  if (e.code === 'EADDRINUSE') {
    if (stay) console.log('看板的后台已经在运行。请先关闭 agy，约半分钟后再启动。')
    process.exit(0)
  }
  log('无法启动：' + e.message)
  process.exit(1)
})
const address = socketPath(dir)
if (process.platform !== 'win32') {
  // 上次异常退出留下的地址文件，确认没人使用后删除
  const { connect: dial } = await import('node:net')
  const live = await new Promise((ok) => dial(address).on('connect', () => ok(true)).on('error', () => ok(false)))
  if (live) process.exit(0)
  await rm(address, { force: true })
}
server.listen(address, () => {
  log(`启动 ${APP_VERSION}，进程 ${process.pid}`)
  if (stay) {
    console.log('看板的后台已启动。关闭 agy 后任务会继续执行，按 Ctrl + C 停止。')
    void openWeb(args.includes('--quiet')).then((o) => console.log('网页地址：' + (o.link ?? o.url)), (e) => console.log(e.message))
  }
  ready = (async () => {
    s.ui = ((await kv.get('ui').catch(() => null)) ?? {}) as Record<string, unknown>
    await s.init(args.includes('--resume'))
    s.retryTalkArchives(true)
    await updater.init()
  })()
  const initCheck = setTimeout(() => void ready.then(() => updater.maybeAutoCheck()).catch((e) => log('首次检测更新异常：' + (e as Error).message)), UPDATE_INITIAL_DELAY_MS)
  initCheck.unref?.()
})
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => void quit())

// 客户端里的会话由 agy 直接执行，看板自己读取进度；存在待归档会话时顺带高频检测
setInterval(() => {
  if (Date.now() - polled < 15e3 || tick % 8 === 0) void ready.then(() => s.follow()).catch((e) => log('读取客户端会话异常：' + (e as Error).message))
  if (!leaving && s.hasPendingSync) void ready.then(() => s.retryTalkArchives()).catch((e) => log('快速重试会话归档异常：' + (e as Error).message))
}, 2000)
let tick = 0
setInterval(() => {
  tick++
  // 有人看着看板时勤一些，否则只偶尔核对
  if (Date.now() - polled < 15e3 || (sockets.size && tick % 8 === 0)) void s.look()
  if (tick % 75 === 0) {
    void ready.then(() => updater.maybeAutoCheck()).catch((e) => log('定时检测更新异常：' + (e as Error).message))
  }
  if (tick % 900 === 0) {
    s.sweep()
    void s.cleanImages()
  }
  if (store.lastError) {
    store.retry()
    if (tick % 15 === 0) feed.push('notice', `任务没有保存成功：${store.lastError}`)
  }
  if (stay || sockets.size || s.running || s.hasActiveSync() || Date.now() - web.usedAt < WEB_IDLE) idleAt = Date.now()
  else if (Date.now() - idleAt > IDLE) void quit()
}, 4000)
