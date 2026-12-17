// 插件进程与后台之间的通信：每行一条 JSON
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { connect as dial, type Socket } from 'node:net'
import path from 'node:path'
import { secret, socketPath } from './files.ts'

export interface Hello { version: string; build?: string; busy: boolean }
/** 计算后台脚本内容短指纹，热更新覆盖同版本号产物后自动切换新后台 */
function scriptBuildId(file: string): string | undefined {
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8)
  } catch {
    return undefined
  }
}
/** Windows 客户端退出时会连同所属 JobObject 强杀普通子进程，通过 WMI 启动独立后台以保障挂起归档完成 */
function launchBreakawayDaemon(exe: string, argv: string[], cwd: string): boolean {
  if (process.platform !== 'win32' || process.env.AGY_TASKS_AGY || process.env.AGY_TASKS_HOME || process.env.AGY_TASKS_GEMINI) return false
  try {
    const cmdLine = [exe, ...argv].map((s) => `"${s.replace(/"/g, '\\"')}"`).join(' ')
    const ps = [
      '$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }',
      '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:AT_CMD; CurrentDirectory = $env:AT_CWD; ProcessStartupInformation = $si }',
      'if ($r.ReturnValue -ne 0) { exit 1 }'
    ].join('; ')
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], {
      env: { ...process.env, AT_CMD: cmdLine, AT_CWD: cwd },
      windowsHide: true,
      timeout: 5000
    })
    return res.status === 0
  } catch {
    return false
  }
}
/** 把收到的数据按行解析 */
export function lines(s: NodeJS.ReadableStream, fn: (m: any) => void) {
  let buf = ''
  s.setEncoding('utf8')
  s.on('data', (d: string) => {
    buf += d
    const parts = buf.split('\n')
    buf = parts.pop()!
    for (const x of parts) {
      if (!x.trim()) continue
      let m: unknown
      try {
        m = JSON.parse(x)
      } catch {
        continue
      }
      fn(m)
    }
  })
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
const failure = (e: { message: string; code?: string }) => Object.assign(new Error(e.message), { code: e.code })
/** a 是否比 b 新 */
export const newer = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).map((n) => parseInt(n) || 0)) as [number[], number[]]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** 到后台的连接。后台没有运行时先启动它 */
export class Wire {
  private dir: string
  private script: string
  private version: string
  private ready?: Promise<{ socket: Socket; hello: Hello }>
  private waits = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  private id = 0
  private closed = false
  /** 后台最近一次意外退出的时间 */
  private lostAt = 0
  private resume = false
  constructor(dir: string, script: string, version: string) {
    this.dir = dir
    this.script = script
    this.version = version
  }
  async call(method: string, params: unknown = {}): Promise<any> {
    const { socket } = await this.link()
    return this.send(socket, method, params)
  }
  close() {
    this.closed = true
    void this.ready?.then((l) => l.socket.destroy(), () => {})
  }
  private send(socket: Socket, method: string, params: unknown) {
    return new Promise<any>((ok, no) => {
      const n = ++this.id
      this.waits.set(n, { ok, no })
      socket.write(JSON.stringify({ id: n, method, params }) + '\n')
    })
  }
  private link() {
    const p = (this.ready ??= this.open())
    p.catch(() => this.ready === p && (this.ready = undefined))
    return p
  }
  private async open(): Promise<{ socket: Socket; hello: Hello }> {
    const build = scriptBuildId(this.script)
    const found = await this.reach()
    if (found) {
      // 插件升级或同版本热刷新后换用新的后台，正在执行任务时先沿用旧的等它空闲
      const outdated = newer(this.version, found.hello.version) || (!!build && found.hello.build !== build)
      if (!outdated || found.hello.busy) return found
      await this.send(found.socket, 'quit', {}).catch(() => {})
      found.socket.destroy()
      for (let i = 0; i < 50 && (await this.reach(true)); i++) await pause(100)
    }
    await mkdir(this.dir, { recursive: true })
    const argv = [this.script, this.dir, ...(this.resume ? ['--resume'] : [])]
    if (!launchBreakawayDaemon(process.execPath, argv, this.dir)) {
      spawn(process.execPath, argv, { detached: true, stdio: 'ignore', windowsHide: true, cwd: this.dir }).on('error', () => {}).unref()
    }
    for (let i = 0; i < 100; i++) {
      await pause(50 + i * 2)
      const l = await this.reach()
      if (l) return l
    }
    throw failure({ message: '任务看板的后台没有启动成功', code: 'unavailable' })
  }
  /**
   * agy 关闭会话时，可能连同由这个会话启动的后台一起结束。还开着的会话在这里接管，并接着执行被打断的任务。
   * 稍等一下再接管：整个客户端正在退出时，这个进程也很快会结束
   */
  private async takeOver() {
    // 接连退出时不再自动接管，等用户操作
    if (this.closed || Date.now() - this.lostAt < 3e4) return
    this.lostAt = Date.now()
    this.resume = true
    await pause(800 + Math.random() * 400)
    if (!this.closed) await this.link().catch(() => {})
    this.resume = false
  }
  private async reach(probe = false) {
    const token = await secret(this.dir)
    return new Promise<{ socket: Socket; hello: Hello } | undefined>((ok) => {
      const socket = dial(socketPath(this.dir))
      socket.on('error', () => ok(undefined))
      socket.on('close', () => {
        ok(undefined)
        if (probe) return
        void this.ready?.then((l) => {
          if (l.socket !== socket) return
          this.ready = undefined
          for (const w of this.waits.values()) w.no(failure({ message: '任务看板的后台没有响应', code: 'unavailable' }))
          this.waits.clear()
          void this.takeOver()
        }, () => {})
      })
      socket.on('connect', () => {
        if (probe) {
          ok({ socket, hello: { version: '', busy: false } })
          return void socket.destroy()
        }
        socket.write(JSON.stringify({ hello: { token, version: this.version } }) + '\n')
      })
      if (!probe)
        lines(socket, (m) => {
          if (m.hello) return ok({ socket, hello: m.hello })
          const w = this.waits.get(m.id)
          this.waits.delete(m.id)
          if (m.error) w?.no(failure(m.error))
          else w?.ok(m.result)
        })
    })
  }
}
export const daemonScript = (dist: string) => path.join(dist, 'daemon.mjs')
