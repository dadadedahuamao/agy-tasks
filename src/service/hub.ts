// 看板按需启动的 agy 会话服务。agy 命令行没有归档命令，会话接口只能通过运行中的服务调用
import { type ChildProcess, spawn } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { cleanEnv, locate } from './acp.ts'

/** 没有安装 agy 或版本太旧，重试也不会成功 */
export class NoHub extends Error {}
interface Hub { base: string; token: string; child: ChildProcess; found: string }

/** 等待服务就绪的最长时间 */
const START = 2e4
/** 用完多久后关闭，连续归档多个会话时不必反复启动 */
const IDLE = 1e4
let current: Promise<Hub> | undefined
let idle: NodeJS.Timeout | undefined
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 向系统要一个空闲端口 */
const freePort = () =>
  new Promise<number>((ok, no) => {
    const s = createServer()
    s.on('error', no)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => ok(port))
    })
  })

/** 启动服务并读取它写出的地址和令牌，gemini 为 agy 的数据根目录 */
async function start(gemini: string): Promise<Hub> {
  const cmd = await locate()
  if (!cmd) throw new NoHub('没有找到 agy 命令行')
  const port = await freePort()
  const found = path.join(gemini, 'antigravity-cli', 'daemon', `hub_${port}.json`)
  // 以前异常退出时可能留下同一端口的旧文件，其中的令牌已经失效
  await rm(found, { force: true })
  const child = spawn(cmd[0]!, [...cmd.slice(1), '--hub', '--hub-port', String(port)], { cwd: os.tmpdir(), env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let tail = ''
  let ended = false
  child.stderr!.setEncoding('utf8').on('data', (d: string) => (tail = (tail + d).slice(-2000)))
  child.on('error', (e) => {
    tail = e.message
    ended = true
  })
  child.on('exit', () => (ended = true))
  for (const end = Date.now() + START; Date.now() < end && !ended; await pause(100)) {
    const info = await readFile(found, 'utf8').then(JSON.parse, () => undefined)
    if (info?.csrfToken && info.httpPort === port) return { base: `http://127.0.0.1:${port}`, token: info.csrfToken, child, found }
  }
  child.kill()
  await rm(found, { force: true }).catch(() => {})
  if (/flag provided but not defined|unknown flag/i.test(tail)) throw new NoHub('当前 agy 版本不支持会话归档，请先升级 agy')
  throw new Error('agy 会话服务没有启动成功' + (tail.trim() ? '：' + tail.trim().split('\n').at(-1)!.slice(0, 300) : ''))
}

/** 关闭看板启动的会话服务并清理它的地址文件，没有启动时不做任何事 */
export async function stopHub() {
  clearTimeout(idle)
  const p = current
  current = undefined
  const hub = await p?.catch(() => undefined)
  if (!hub) return
  if (hub.child.exitCode === null && hub.child.signalCode === null)
    await new Promise<void>((ok) => {
      const timer = setTimeout(ok, 3000)
      hub.child.once('exit', () => {
        clearTimeout(timer)
        ok()
      })
      hub.child.kill()
    })
  // 被结束的服务不会自己清理地址文件
  await rm(hub.found, { force: true }).catch(() => {})
}

/** 修改命令行会话的归档标记，会话不存在时返回 false。调用方需依次执行 */
export async function archiveByHub(gemini: string, id: string, archived: boolean): Promise<boolean> {
  clearTimeout(idle)
  const p = (current ??= start(gemini))
  try {
    const hub = await p
    const res = await fetch(`${hub.base}/product.v1.ConversationService/UpdateConversation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': hub.token },
      body: JSON.stringify({ conversationId: id, annotations: { archived } }),
      signal: AbortSignal.timeout(1e4)
    })
    if (res.status === 404) return false
    if (!res.ok) throw new Error(`HTTP ${res.status}：${(await res.text().catch(() => '')).trim().slice(0, 200)}`)
    return true
  } catch (e) {
    // 服务可能已经异常，下次重新启动
    if (current === p) await stopHub()
    throw e
  } finally {
    if (current === p) {
      clearTimeout(idle)
      idle = setTimeout(() => void stopHub(), IDLE)
    }
  }
}
