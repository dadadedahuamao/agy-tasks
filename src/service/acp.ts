// 与 agy 通信：查找程序，通过 agy acp 收发消息
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

// 返回值由 agy 生成，按字段名直接读取
export type Any = any
export interface Note { method: string; params: Any; id?: number | string }
export class AgyError extends Error {
  code?: number
  constructor(message: string, code?: number) {
    super(message)
    this.code = code
  }
}

/** 一个 agy acp 进程。执行任务时每个任务独占一个，结束后关闭，会话才能在别处继续 */
export interface Link {
  /** timeout 为 0 时一直等到有结果 */
  call(method: string, params?: unknown, timeout?: number): Promise<Any>
  tell(method: string, params: unknown): void
  /** 通知和需要答复的请求 */
  listen(fn: (n: Note) => void): void
  answer(id: number | string, result: unknown): void
  refuse(id: number | string): void
  /** 进程意外结束后调用，自己关闭时不调用 */
  lost(fn: (why: string) => void): void
  close(): Promise<void>
}
/** full 表示不再询问任何权限，只能在启动时指定 */
export type Connect = (cwd?: string, full?: boolean) => Promise<Link>

export const MISSING = '没有找到 agy 命令行，任务无法执行。'
const exists = (f: string) => access(f).then(() => true, () => false)
/** 返回启动 agy 的命令。没有安装时为空 */
export async function locate(env = process.env): Promise<string[] | undefined> {
  // 指定其他位置的 agy，开发和测试时使用
  const given = env.AGY_TASKS_AGY
  if (given && (await exists(given))) return /\.m?js$/.test(given) ? [process.execPath, given] : [given]
  const win = process.platform === 'win32'
  const own = win ? [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'agy', 'bin')] : [path.join(os.homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin']
  for (const dir of [...own, ...(env.PATH ?? env.Path ?? '').split(path.delimiter)]) {
    const file = dir && path.join(dir, win ? 'agy.exe' : 'agy')
    if (file && (await exists(file))) return [file]
  }
  return undefined
}
/** 看板的后台可能由 agy 启动，它传下来的会话信息不能带给新的会话 */
export const cleanEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(ANTIGRAVITY|AGY|GEMINI_CLI|JETSKI)_(?!TASKS_)/i.test(k)))

const TIMEOUT = 6e4

export const connect: Connect = async (cwd, full) => {
  const cmd = await locate()
  if (!cmd) throw new AgyError(MISSING)
  const p = spawn(cmd[0]!, [...cmd.slice(1), 'acp', ...(full ? ['--dangerously-skip-permissions'] : [])], { cwd, env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const waits = new Map<number, { ok: (v: Any) => void; no: (e: Error) => void; timer?: NodeJS.Timeout }>()
  const heard: ((n: Note) => void)[] = []
  const gone: ((why: string) => void)[] = []
  let id = 0
  let closing = false
  let ended = false
  let tail = ''
  const end = (why: string) => {
    if (ended) return
    ended = true
    for (const w of waits.values()) {
      clearTimeout(w.timer)
      w.no(new AgyError(why))
    }
    waits.clear()
    if (!closing) for (const fn of gone) fn(why)
  }
  p.on('error', (e) => end('agy 启动失败：' + e.message))
  p.on('exit', (code) => end(`agy 意外退出${code ? `（代码 ${code}）` : ''}${tail ? '：' + tail.trim().split('\n').at(-1)!.slice(0, 300) : ''}`))
  p.stdin.on('error', () => {})
  p.stderr.setEncoding('utf8').on('data', (d: string) => (tail = (tail + d).slice(-2000)))
  let buf = ''
  p.stdout.setEncoding('utf8').on('data', (d: string) => {
    buf += d
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (!line) continue
      let m: Any
      try {
        m = JSON.parse(line)
      } catch {
        continue
      }
      if (m.method) {
        for (const fn of heard) fn(m)
        continue
      }
      const w = waits.get(m.id)
      if (!w) continue
      waits.delete(m.id)
      clearTimeout(w.timer)
      if (m.error) w.no(new AgyError([m.error.message ?? '请求失败', typeof m.error.data === 'string' ? m.error.data : m.error.data?.details].filter(Boolean).join('：'), m.error.code))
      else w.ok(m.result)
    }
  })
  const send = (o: object) => void (!ended && p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n'))
  const link: Link = {
    call: (method, params = {}, timeout = TIMEOUT) =>
      new Promise((ok, no) => {
        if (ended) return no(new AgyError('agy 已经退出'))
        const n = ++id
        const timer = timeout
          ? setTimeout(() => {
              waits.delete(n)
              no(new AgyError('agy 没有响应'))
            }, timeout)
          : undefined
        waits.set(n, { ok, no, timer })
        send({ id: n, method, params })
      }),
    tell: (method, params) => send({ method, params }),
    listen: (fn) => void heard.push(fn),
    answer: (n, result) => send({ id: n, result }),
    refuse: (n) => send({ id: n, error: { code: -32601, message: 'not supported' } }),
    lost: (fn) => void gone.push(fn),
    close: () =>
      new Promise((ok) => {
        closing = true
        if (ended || p.exitCode !== null) return ok()
        const timer = setTimeout(() => p.kill(), 5000)
        p.once('exit', () => {
          clearTimeout(timer)
          ok()
        })
        p.stdin.end()
      })
  }
  try {
    await link.call('initialize', { protocolVersion: 1, clientInfo: { name: 'agy-tasks', title: 'Agy Tasks', version: APP_VERSION }, clientCapabilities: { elicitation: { form: {} } } }, 3e4)
  } catch (e) {
    void link.close()
    throw e
  }
  return link
}
