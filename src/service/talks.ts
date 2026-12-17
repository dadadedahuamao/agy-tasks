// agy 保存在本机的会话：看有没有新内容、是否正在别的窗口里打开，以及在终端里打开
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cleanEnv, locate } from './acp.ts'
import { archiveByHub, stopHub } from './hub.ts'

export interface Talks {
  /** 最近一次写入的时间，以及是否可能被某个进程打开着。会话不存在时为空 */
  stamp(id: string): Promise<{ at: number; open: boolean } | undefined>
  /** 确认会话是不是正被别的 agy 打开 */
  busy(id: string): Promise<boolean>
  /** 在新的终端窗口里继续会话 */
  show(id: string, cwd: string): Promise<void>
  /** 归档指定会话，会话不存在或没有可用的会话服务时返回 false */
  archive?(id: string): Promise<boolean>
  /** 取消归档指定会话，会话不存在或没有可用的会话服务时返回 false */
  unarchive?(id: string): Promise<boolean>
  /** 优先通过 agy CLI 清理本地会话，并兼容调用 Antigravity ConversationService 删除指定会话 */
  delete?(id: string): Promise<boolean>
  /** 关闭为归档会话启动的服务 */
  close?(): Promise<void>
}

const NOT_FOUND = /not[_\s-]*found|no such|does not exist/i

/** 更新会话的归档标记：命令行会话由看板启动的服务处理，其他会话仅在环境提供客户端服务地址时处理 */
async function setConversationArchived(id: string, archived: boolean): Promise<boolean> {
  if (await stat(file(id)).catch(() => null)) return archiveByHub(geminiDir(), id, archived)
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim()
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim()
  if (!addr || !csrf) return false
  const res = await fetch(`http://${addr}/product.v1.ConversationService/UpdateConversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrf
    },
    body: JSON.stringify({ conversationId: id, annotations: { archived } }),
    signal: AbortSignal.timeout(1e4)
  })
  if (res.status === 404) return false
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).trim().slice(0, 200)
    throw new Error(`HTTP ${res.status}${body ? `：${body}` : ''}`)
  }
  return true
}

/** 通过 Antigravity ConversationService 删除指定会话，未提供凭据时返回 false */
async function deleteConversationByService(id: string): Promise<boolean> {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim()
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim()
  if (!addr || !csrf) return false
  const res = await fetch(`http://${addr}/product.v1.ConversationService/DeleteConversation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': csrf
    },
    body: JSON.stringify({ conversationId: id }),
    signal: AbortSignal.timeout(1e4)
  })
  if (res.status === 404) return true
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).trim().slice(0, 200)
    if (NOT_FOUND.test(body)) return true
    throw new Error(`HTTP ${res.status}${body ? `：${body}` : ''}`)
  }
  return true
}

/** 通过 agy CLI 删除本地保存的指定会话，会话不存在时幂等返回 true，未找到命令行时返回 false */
async function deleteConversationByCli(id: string): Promise<boolean> {
  const cmd = await locate()
  if (!cmd) return false
  try {
    await run(cmd[0]!, [...cmd.slice(1), 'conversations', 'clean', '--yes', id])
    return true
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    if (NOT_FOUND.test(msg)) return true
    throw new Error(`执行 agy conversations clean 失败：${msg}`)
  }
}

/** 同步删除指定 agy 会话：优先调用 agy CLI 清理本地会话，同时兼容存在凭据时通知 ConversationService */
export async function deleteConversation(id: string): Promise<boolean> {
  const targetId = String(id ?? '').trim()
  if (!targetId) return false
  let cliCleaned = false
  let cliError: unknown
  try {
    cliCleaned = await deleteConversationByCli(targetId)
  } catch (e) {
    cliError = e
  }
  let serviceCleaned = false
  let serviceError: unknown
  try {
    serviceCleaned = await deleteConversationByService(targetId)
  } catch (e) {
    serviceError = e
  }
  if (cliCleaned || serviceCleaned) return true
  if (cliError) throw cliError
  if (serviceError) throw serviceError
  return false
}
export const geminiDir = () => process.env.AGY_TASKS_GEMINI || path.join(os.homedir(), '.gemini')
const file = (id: string) => path.join(geminiDir(), 'antigravity-cli', 'conversations', id + '.db')
const run = (cmd: string, args: string[], env = cleanEnv()) =>
  new Promise<string>((ok, no) => execFile(cmd, args, { windowsHide: true, timeout: 2e4, env, maxBuffer: 4 << 20 }, (e, out, err) => (e ? no(new Error(err.trim() || e.message)) : ok(out))))
const sh = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

export const talks: Talks = {
  async stamp(id) {
    const [db, wal] = await Promise.all([file(id), file(id) + '-wal'].map((f) => stat(f).catch(() => null)))
    return db ? { at: Math.max(db.mtimeMs, wal?.mtimeMs ?? 0), open: !!wal } : undefined
  },
  async busy(id) {
    // 打开着的会话旁边一定有这个文件；异常退出也会留下它，所以再向 agy 确认
    if (!(await this.stamp(id))?.open) return false
    const cmd = await locate()
    if (!cmd) return false
    const out = await run(cmd[0]!, [...cmd.slice(1), 'conversations', 'list', '--limit', '0', '--sort', 'age']).catch(() => '')
    return new RegExp(`^\\W*${id}\\b.*\\bactive\\b`, 'mi').test(out)
  },
  async show(id, cwd) {
    const cmd = await locate()
    if (!cmd) throw new Error('没有找到 agy 命令行')
    const dir = (await stat(cwd).catch(() => null)) ? cwd : os.homedir()
    if (process.platform === 'win32') {
      // 通过环境变量传递，目录名里的特殊字符不会被当作命令
      const script = "$a = @($env:AT_ARGS -split '\\|'); Start-Process -FilePath $env:AT_EXE -ArgumentList $a -WorkingDirectory ([Management.Automation.WildcardPattern]::Escape($env:AT_DIR))"
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { ...cleanEnv(), AT_EXE: cmd[0], AT_ARGS: [...cmd.slice(1).map((x) => `"${x}"`), '--conversation', id].join('|'), AT_DIR: dir })
      return
    }
    const line = `cd ${sh(dir)} && ${cmd.map(sh).join(' ')} --conversation ${sh(id)}`
    if (process.platform === 'darwin') {
      await run('osascript', ['-e', `tell application "Terminal"\nactivate\ndo script ${JSON.stringify(line)}\nend tell`])
      return
    }
    for (const [term, ...args] of [['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xterm', '-e']] as const)
      if (await run('which', [term]).then(() => true, () => false)) {
        const { spawn } = await import('node:child_process')
        spawn(term, [...args, 'sh', '-c', line], { detached: true, stdio: 'ignore', env: cleanEnv() }).on('error', () => {}).unref()
        return
      }
    throw new Error(`没有找到终端程序。可以自己运行：agy --conversation ${id}`)
  },
  archive: (id) => setConversationArchived(id, true),
  unarchive: (id) => setConversationArchived(id, false),
  delete: (id) => deleteConversation(id),
  close: stopHub
}
