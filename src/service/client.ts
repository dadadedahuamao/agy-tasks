// Antigravity 客户端里的会话：新建、继续、读取进度，以及把以前的命令行会话转成客户端会话。
// 地址和令牌由客户端启动的看板页面（page.ts）定时报来，客户端退出后自动失效
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cp, mkdir, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Any } from './acp.ts'
import { clientProjects, isRepo, norm } from './folders.ts'

/** 看板页面报来的连接信息，page 是最近一次有页面开着的时间。插件进程报来的没有 page */
export interface Hello { address: string; token: string; exe?: string; page?: number }
export interface TalkState {
  running: boolean
  /** 会话在等用户授权或回答 */
  waiting: boolean
  steps: number
}
/** 模型编号和推理强度，name 是看板里显示的模型名称 */
export interface Want { id: string; name?: string; effort?: string }

export interface Client {
  /** 客户端开着，并且可以建会话 */
  readonly on: boolean
  /** 客户端里的看板页面开着，可以跳转到会话 */
  readonly page: boolean
  hello(v: Hello): void
  /** 找到文件夹对应的客户端项目，没有时新建一个 */
  project(dir: string): Promise<string>
  /** 客户端里可用的模型编号，没有对应的模型时为空 */
  pick(want: Want): Promise<string[]>
  create(v: { title: string; project: string; models: string[]; text: string }): Promise<string>
  send(id: string, text: string, model?: string): Promise<void>
  /** 全部会话的状态 */
  list(): Promise<Map<string, TalkState>>
  steps(id: string, from: number): Promise<Any[]>
  rename(id: string, title: string): Promise<void>
  /** 会话不存在时返回 false */
  archive(id: string, archived: boolean): Promise<boolean>
  remove(id: string): Promise<void>
  /** 把命令行会话复制一份到客户端，会话编号不变，原来的会话不受影响 */
  adopt(id: string): Promise<void>
}

/** 客户端没有打开，或者刚刚退出 */
export class ClientGone extends Error {
  constructor() {
    super('没有连接到 Antigravity 客户端，请先打开客户端')
  }
}
class NotFound extends Error {}

/** 超过这个时间没有收到页面的消息，就当作客户端已经退出 */
const GONE = 2e4
/** 页面关闭或重新载入时会短暂中断 */
const PAGE_GONE = 1e4
const MODELS_FOR = 10 * 6e4
const CONVERSATION = 'product.v1.ConversationService'
const SERVER = 'exa.language_server_pb.LanguageServerService'
const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ').trim()
const there = (f: string) => stat(f).then(() => true, () => false)

export class ClientTalks implements Client {
  private v?: Hello
  private at = 0
  private models?: { at: number; list: { id: string; name: string }[] }
  private gemini: () => string
  private log: (m: string) => void
  private now: () => number
  constructor(o: { gemini: () => string; log?: (m: string) => void; now?: () => number }) {
    this.gemini = o.gemini
    this.log = o.log ?? (() => {})
    this.now = o.now ?? Date.now
  }
  get on() {
    return !!this.v && this.now() - this.at < GONE
  }
  get page() {
    return this.on && this.now() - (this.v!.page ?? 0) < PAGE_GONE
  }
  /** 记下客户端的地址和令牌，只接受本机地址 */
  hello(v: Hello) {
    if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(String(v?.address)) || !v.token) return
    // 插件进程也会报来地址，看板页面在线时以页面的为准
    if (v.page === undefined && this.on && this.v?.page !== undefined) return
    if (!this.on || this.v?.token !== v.token) this.log(`已连接 Antigravity 客户端：${v.address}`)
    if (this.v?.token !== v.token) this.models = undefined
    this.v = { address: v.address, token: v.token, exe: v.exe, page: v.page }
    this.at = this.now()
  }

  private async call(service: string, method: string, body: unknown, timeout = 2e4): Promise<Any> {
    if (!this.on) throw new ClientGone()
    const { address, token } = this.v!
    const r = await fetch(`http://${address}/${service}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    }).catch((e) => {
      if (e?.name === 'TimeoutError') throw new Error('Antigravity 客户端没有响应，请稍后再试')
      this.log(`连接 Antigravity 客户端失败：${e?.cause?.message ?? e?.message}`)
      this.v = undefined
      throw new ClientGone()
    })
    const text = await r.text()
    if (r.ok) return text ? JSON.parse(text) : {}
    const why = reason(text) || `HTTP ${r.status}`
    if (r.status === 404) throw new NotFound(why)
    throw new Error(why)
  }

  /** 找到文件夹对应的客户端项目，没有时新建一个，这样会话会排在左侧对应的项目下面 */
  async project(dir: string) {
    const key = norm(dir)
    const list = await clientProjects()
    const hit = list.find((p) => norm(p.roots[0]!) === key) ?? list.find((p) => p.roots.some((r) => norm(r) === key))
    if (hit) return hit.id
    const id = randomUUID()
    const uri = pathToFileURL(dir).href
    await this.call(SERVER, 'CreateProject', { project: { id, name: path.basename(dir) || dir, projectResources: { resources: [(await isRepo(dir)) ? { gitFolder: { folderUri: uri } } : { folderUri: uri }] } } })
    this.log(`已在客户端新建项目：${path.basename(dir)}`)
    return id
  }

  /** 看板的模型列表来自命令行，编号可能和客户端不同，依次按编号、编号加推理强度、名称查找 */
  async pick({ id, name, effort }: Want) {
    const list = await this.catalog()
    const ids = [...(effort ? [`${id}-${effort}`] : []), id]
    // 读不到列表时都试一遍，由客户端判断
    if (!list.length) return ids
    const byId = ids.filter((x) => list.some((m) => m.id === x))
    if (byId.length) return byId
    const names = [...(effort ? [`${name ?? id} ${effort}`] : []), name ?? id].map(flat)
    const byName = names.map((n) => list.find((m) => flat(m.name) === n)?.id).filter((x) => !!x) as string[]
    return byName.length ? byName : list.filter((m) => flat(m.name).startsWith(flat(name ?? id) + ' ')).map((m) => m.id).slice(0, 1)
  }
  private async catalog() {
    if (this.models && this.now() - this.models.at < MODELS_FOR) return this.models.list
    const r = await this.call(SERVER, 'GetAvailableModels', {}).catch((e) => {
      if (e instanceof ClientGone) throw e
      this.log('读取客户端模型失败：' + e.message)
      return {}
    })
    const models: Record<string, Any> = r.models ?? r.response?.models ?? {}
    const list = Object.entries(models).filter(([, m]) => !m?.disabled).map(([id, m]) => ({ id, name: String(m?.displayName || id) }))
    if (list.length) this.models = { at: this.now(), list }
    return list
  }

  /** 新建会话并立即开始执行，依次尝试候选模型，空白表示由客户端决定。都不可用时报错，不会留下空会话 */
  async create(v: { title: string; project: string; models: string[]; text: string }) {
    for (const model of v.models)
      try {
        const r = await this.call(CONVERSATION, 'CreateConversation', { title: v.title, projectId: v.project, tags: ['agy-tasks'], ...(model ? { model } : {}), prompt: [{ text: v.text }] }, 6e4)
        const id = r.conversation?.id
        if (!id) throw new Error('客户端没有返回会话编号')
        return String(id)
      } catch (e) {
        if (!/unknown model/i.test(String((e as Error).message))) throw e
        this.log(`客户端没有模型 ${model}`)
      }
    throw new Error('客户端里没有这个模型，请编辑任务换一个模型')
  }
  /** 以用户的身份继续会话。会话接口不能发消息，由客户端自带的 agentapi 完成 */
  async send(id: string, text: string, model?: string) {
    if (!this.on) throw new ClientGone()
    const { exe, address, token } = this.v!
    if (!exe) throw new Error('当前客户端版本不能从看板发送消息，请点「打开会话」在会话里回复')
    const env = { ...process.env, ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token }
    await new Promise<void>((ok, no) =>
      execFile(exe, ['agentapi', 'send-message', '--as-user', ...(model ? ['--model', model] : []), id, text], { env, windowsHide: true, timeout: 3e4 }, (e, _, err) =>
        e ? no(new Error(reason(err) || '发送没有成功')) : ok()
      )
    )
  }
  async list() {
    const r = await this.call(SERVER, 'GetAllCascadeTrajectories', {})
    return new Map(
      Object.entries<Any>(r.trajectorySummaries ?? {}).map(([id, s]) => [
        id,
        { running: !!s.notFullyIdle || !/^$|_(IDLE|UNSPECIFIED)$/.test(String(s.status ?? '')), waiting: !!s.waitingSteps?.length, steps: Number(s.stepCount) || 0 }
      ])
    )
  }
  async steps(id: string, from: number) {
    return (await this.call(SERVER, 'GetCascadeTrajectorySteps', { cascadeId: id, stepOffset: from })).steps ?? []
  }
  async rename(id: string, title: string) {
    await this.call(CONVERSATION, 'UpdateConversation', { conversationId: id, annotations: { title } })
  }
  async archive(id: string, archived: boolean) {
    try {
      await this.call(CONVERSATION, 'UpdateConversation', { conversationId: id, annotations: { archived } })
      return true
    } catch (e) {
      if (e instanceof NotFound) return false
      throw e
    }
  }
  async remove(id: string) {
    await this.call(CONVERSATION, 'DeleteConversation', { conversationId: id }).catch((e) => {
      if (!(e instanceof NotFound)) throw e
    })
  }

  /** 两边的会话文件格式相同，只是存放的目录不同。已经转过的不再覆盖，失败时删除复制出来的文件 */
  async adopt(id: string) {
    if (!this.on) throw new ClientGone()
    if (!/^[\w-]+$/.test(id)) throw new Error('会话编号不正确')
    const [from, to] = ['antigravity-cli', 'antigravity'].map((d) => path.join(this.gemini(), d)) as [string, string]
    const db = path.join('conversations', id + '.db')
    const exists = () => this.call(CONVERSATION, 'GetConversation', { conversationId: id }).then(() => true, (e) => {
      if (e instanceof NotFound) return false
      throw e
    })
    if (await exists()) return
    if (!(await there(path.join(from, db)))) throw new Error('原来的会话已经不在，请重新执行')
    const made: string[] = []
    try {
      await mkdir(path.join(to, 'conversations'), { recursive: true })
      // 主文件最后就位，客户端不会读到不完整的会话
      for (const f of [db + '-wal', db]) {
        if (!(await there(path.join(from, f)))) continue
        const target = path.join(to, f)
        if (await there(target)) throw new Error('客户端里已有同名的会话文件')
        const tmp = target + '.copying'
        made.push(tmp, target)
        await cp(path.join(from, f), tmp)
        await rename(tmp, target)
      }
      const extra = path.join('brain', id)
      if ((await there(path.join(from, extra))) && !(await there(path.join(to, extra)))) {
        made.push(path.join(to, extra))
        await cp(path.join(from, extra), path.join(to, extra), { recursive: true })
      }
      if (!(await exists())) throw new Error('客户端没有识别这个会话')
      this.log(`已把命令行会话转到客户端：${id}`)
    } catch (e) {
      for (const f of made) await rm(f, { recursive: true, force: true }).catch(() => {})
      throw e
    }
  }
}

/** 取出客户端错误里的说明，去掉错误类型前缀和编号 */
function reason(text: string) {
  let s = text.trim()
  try {
    s = String(JSON.parse(s).message ?? s)
  } catch {
    // 不是 JSON 时直接使用原文
  }
  return s.replace(/^[a-z_]+:\s+/, '').replace(/\s*\(error ID: \w+\)/, '').trim().slice(0, 400)
}

/* ---------- 会话内容 ---------- */
const OPEN = /_(GENERATING|QUEUED|PENDING|RUNNING|WAITING)$/
/** 只影响会话自身显示的步骤，不算一次操作 */
const SILENT = new Set(['update_focus', 'task_boundary', 'notify_user', 'suggested_responses'])
const kindOf = (name: string) =>
  /command|shell|terminal/.test(name) ? 'execute' : /write|replace|edit|delete|move|create_file|patch/.test(name) ? 'edit' : /^(view|read)_(?!url|browser)/.test(name) ? 'read' : undefined

/** 会话里的一步。update 与 agy acp 的消息格式相同，可以共用后面的处理 */
export interface Step { at: number; open: boolean; waiting: boolean; update?: Any; error?: string; focus?: string; stopped?: boolean }
/** 把客户端的一步转成看板能处理的内容 */
export function toStep(s: Any, i: number): Step {
  const type = String(s.type ?? '').replace(/^CORTEX_STEP_TYPE_/, '')
  const status = String(s.status ?? '')
  const base: Step = { at: Date.parse(s.metadata?.createdAt) || 0, open: OPEN.test(status), waiting: /_WAITING$/.test(status) || !!s.requestedInteraction, stopped: /_(CANCELED|INTERRUPTED)$/.test(status) }
  if (type === 'USER_INPUT') {
    const u = s.userInput ?? {}
    const text = String(u.userResponse || (u.items ?? []).map((x: Any) => x.text ?? '').join('') || '')
    return { ...base, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } } }
  }
  if (type === 'PLANNER_RESPONSE') {
    const text = String(s.plannerResponse?.modifiedResponse || s.plannerResponse?.response || '')
    return text.trim() ? { ...base, update: { sessionUpdate: 'agent_message_chunk', messageId: String(i), content: { type: 'text', text } } } : base
  }
  if (type === 'ERROR_MESSAGE') {
    const e = s.errorMessage?.error ?? {}
    return { ...base, error: String(e.shortError || e.modelErrorMessage || e.userErrorMessage || '会话没有说明失败原因') }
  }
  const call = s.metadata?.toolCall
  if (!call?.name) return base
  let args: Any = {}
  try {
    args = JSON.parse(call.argumentsJson || '{}')
  } catch {
    // 参数还在生成，内容不完整
  }
  if (SILENT.has(call.name)) return { ...base, focus: typeof args.focus === 'string' ? args.focus : undefined }
  const file = args.TargetFile ?? args.AbsolutePath ?? args.Path
  const kind = kindOf(call.name)
  return { ...base, update: { sessionUpdate: 'tool_call', toolCallId: String(call.id ?? i), name: call.name, kind, rawInput: args, title: call.name, locations: kind === 'edit' && typeof file === 'string' ? [{ path: file }] : [] } }
}

/** 一个会话已经读到的内容。读过并且不会再变化的步骤不重复读取 */
export class Track {
  list: Step[] = []
  private sure = 0
  async sync(client: Client, id: string, total: number) {
    // 用户在会话里撤回过内容，从头读取
    if (total < this.sure) {
      this.list = []
      this.sure = 0
    }
    for (let from = this.sure; from < total; ) {
      const got = await client.steps(id, from)
      if (!got.length) break
      got.forEach((s, i) => (this.list[from + i] = toStep(s, from + i)))
      from += got.length
    }
    this.list.length = Math.min(this.list.length, total)
    const open = this.list.findIndex((s) => s.open)
    this.sure = open < 0 ? this.list.length : open
  }
}
