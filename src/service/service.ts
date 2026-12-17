// 任务看板的核心逻辑：任务的保存、执行、答复和状态变化
import { randomUUID } from 'node:crypto'
import { buildPromptText, type PromptInput } from '../shared/prompt.ts'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Access, Agy, Check, Decision, DeleteResult, DeleteSessionFailure, DeleteSkipped, FeedItem, Folder, FolderList, Meta, Model, Msg, Opened, Project, Reason, Run, Settings, Snapshot, Task, TaskDefaults, TaskDetail, TaskInput, TaskView, Workspace } from '../shared/types.ts'
import { code, DAY } from '../shared/util.ts'
import { type Any, type Connect, type Link, MISSING, type Note } from './acp.ts'
import { type Client, ClientGone, type Hello, type TalkState, Track } from './client.ts'
import { browse, clientProjects, isDir, isRepo, norm, reveal, toPath } from './folders.ts'
import * as gitApi from './git.ts'
import { Images } from './images.ts'
import { addActivity, type Asked, askText, cut, describe, explain, headline, pushFeed, relative, replay, said, SIGN_IN, signedOut, STOPS, Talk, toRequest } from './items.ts'
import { normalizeTaskDefaults, type Store } from './store.ts'
import { NoHub } from './hub.ts'
import { talks, type Talks } from './talks.ts'
import { asksQuestion, DONE_MARK, splitMark } from './text.ts'

export interface Deps {
  store: Store
  connect: Connect
  /** 推送变化给界面 */
  post: (event: 'promptRequests' | 'task' | 'removed' | 'meta' | 'notice' | 'jump', payload: unknown) => void
  /** 数据目录，图片和新建的工作树放在里面 */
  dir: string
  log?: (m: string) => void
  now?: () => number
  git?: typeof gitApi
  talks?: Talks
  /** 读取客户端里的项目 */
  outer?: () => Promise<{ name: string; roots: string[] }[]>
  /** Antigravity 客户端里的会话 */
  client?: Client
  /** 在文件管理器里显示文件 */
  reveal?: (file: string) => Promise<void>
  /** 等待时间的倍率，测试时缩短 */
  pace?: number
}
export class UserError extends Error {
  code: string
  constructor(message: string, code = 'action_failed') {
    super(message)
    this.code = code
  }
}
type Waiting = Asked & { rpc: number | string }
/** 一轮的结果。stop 是 agy 给出的结束原因 */
interface Outcome { stop?: string; error?: unknown; last: string }
/** 正在由看板执行的一轮 */
interface Live {
  /** 只在独立建单会话期间持有，不写入任务库 */
  prompt?: Task
  link: Link
  run: Run
  talk: Talk
  /** 最近一次发出的消息。中途补充要求时，之前的消息会先返回，以最后一次为准 */
  turn: number
  /** 已经计入动态的操作 */
  steps: Set<string>
  asked?: Waiting
  /** 同时出现的其他请求，逐个处理 */
  queue: Waiting[]
  /** 已经发出、agy 还没有读到的补充要求 */
  extra: string[]
  /** 用户刚拒绝了一项请求，之后 agy 没有再说话 */
  denied: boolean
  /** 上次把进行中的回复推送给界面的时间 */
  shown: number
  over: boolean
}

const UNDO_FOR = 30e3
const AGY_FOR = 30 * 6e4
const FILES_FOR = 8e3
const SEEN_FOR = 6e4
/** 终端里的会话多久没有新内容，就当作这一轮已经结束 */
const QUIET = 25e3
/** 两次读取同一个会话的最短间隔 */
const PEEK_GAP = 8e3
/** 会话归档失败后的重试间隔：第一小时内每 5 秒快速重试，之后每半小时一次，七天后放弃 */
const ARCHIVE_RETRY = 5e3
const ARCHIVE_RETRY_SLOW = 30 * 6e4
const ARCHIVE_GIVE_UP = 7 * DAY
/** 归档或恢复操作返回界面前等待首次会话同步结果的最长毫秒数 */
const ARCHIVE_SYNC_WAIT = 1500
/** 存在近期未完成的会话归档待办时，守护进程保持存活的最长毫秒数（2 小时） */
const ACTIVE_SYNC_KEEP = 2 * 36e5
/** 客户端退出多久后，把还在客户端里执行的任务当作中断 */
const CLIENT_LOST = 6e4
/** 刚发出消息时客户端可能还没有开始处理，这段时间里空闲不算结束 */
const CLIENT_START = 8e3
/** 四种权限对应 agy 的模式。完全放行还要在启动时指定 */
const MODE: Record<Access, string> = { ask: 'default', edit: 'accept-edits', auto: 'auto', full: 'default' }
const PRIORITY = ['urgent', 'high', 'normal', 'low']
/** 看板只提供 Gemini 系列。按显示名称判断，Orchestrator 的编号也以 gemini 开头 */
const offered = (name: unknown) => /^gemini\b/i.test(String(name))
const INSTALL = process.platform === 'win32' ? 'irm https://antigravity.google/cli/install.ps1 | iex' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
const textOf = (e: unknown) => String((e as Error)?.message ?? e)
const within = (p: string, root: string) => norm(p) === norm(root) || norm(p).startsWith(norm(root) + path.sep)
const option = (o: Any, key: string) => o.configOptions?.find((c: Any) => c.id === key)
/** 只用来比对是不是同一句话 */
const brief = (s: string) => cut(s.replace(/\s+/g, ' ').trim(), 80)

export class Service {
  projects: Project[] = []
  workspaces: Workspace[] = []
  agy: Agy = { ready: true, models: [] }
  images: Images
  /** 视图、筛选和未提交的表单，关闭看板后再打开时还原 */
  ui: Record<string, unknown> = {}
  private d: Deps
  private now: () => number
  private git: typeof gitApi
  private pace: number
  private talks: Talks
  private lives = new Map<string, Live>()
  private busy = new Set<string>()
  private posting = new Map<string, NodeJS.Timeout>()
  private filing = new Map<string, NodeJS.Timeout>()
  private undos = new Map<string, { at: number; before: Task }>()
  private metaJson = ''
  private refreshing?: Promise<void>
  private agyAt = 0
  private loading?: Promise<void>
  /** 从终端同步会话时，上次读取的时间 */
  private peeked = new Map<string, number>()
  private looking = false
  /** 会话归档依次执行，避免归档和撤销交错 */
  private archiveJobs: Promise<void> = Promise.resolve()
  /** 下次重试会话归档的时间，排队或执行中为无穷大 */
  private archiveRetryAt = new Map<string, number>()
  /** 后台正在退出，不再开始新的会话归档 */
  private closing = false
  /** 最近在 agy 里用过的文件夹。读取要启动 agy，所以先记着 */
  private seen?: { path: string; at: number }[]
  private seenAt = 0
  private seeing?: Promise<void>
  /** 客户端会话已经读到的内容，按任务编号存放 */
  private tracks = new Map<string, Track>()
  private following = false
  /** 最近一次确认客户端开着的时间 */
  private clientAt = 0
  /** 最近一次向客户端会话发出消息的时间 */
  private toldAt = new Map<string, number>()

  constructor(d: Deps) {
    this.d = d
    this.now = d.now ?? Date.now
    this.git = d.git ?? gitApi
    this.pace = d.pace ?? 1
    this.talks = d.talks ?? talks
    this.images = new Images(path.join(d.dir, 'images'))
  }
  get store() {
    return this.d.store
  }
  private log(m: string) {
    this.d.log?.(m)
  }
  private get treeRoot() {
    return path.join(this.d.dir, 'worktrees')
  }
  /** 正在执行或正在处理的数量，不为零时后台不能退出 */
  get running() {
    return this.lives.size + this.busy.size
  }
  /** 是否存在尚未完成的会话归档待办 */
  get hasPendingSync(): boolean {
    if (this.store.readOnly) return false
    for (const t of this.store.tasks.values()) if (t.run?.archiving) return true
    return false
  }
  /** 是否存在近期产生的会话归档待办，用于在客户端关闭期间保持后台守候 */
  hasActiveSync(maxAgeMs = ACTIVE_SYNC_KEEP): boolean {
    if (this.store.readOnly) return false
    const now = this.now()
    for (const t of this.store.tasks.values()) {
      if (t.run?.archiving && now - t.run.archiving.since < maxAgeMs) return true
    }
    return false
  }
  /** 记下客户端的连接信息。第一次连接后，任务固定在客户端会话里执行 */
  hello(v: Hello) {
    const { client } = this.d
    if (!client) return
    client.hello(v)
    if (!client.on) return
    this.clientAt = this.now()
    const page = client.page || !!this.store.client?.page
    if (!this.store.client || this.store.client.page !== page) {
      this.store.client = { page }
      this.store.saveMeta()
      this.log('任务改为在 Antigravity 客户端会话里执行' + (page ? '，可以从看板跳转到会话' : ''))
    }
    this.postMeta()
  }
  /** 可用的客户端。从没有连接过时返回空，按命令行的方式执行；连接过但现在没有打开时说明原因 */
  private clientOr(): Client | undefined {
    if (this.d.client?.on) return this.d.client
    if (this.d.client && this.store.client) throw new UserError(new ClientGone().message, 'conflict')
    return undefined
  }
  /** 客户端左侧栏里的会话名称，带上任务编号方便查找 */
  private talkTitle(t: Task) {
    return `${code(t)} ${t.title}`
  }

  /** resume 表示接管意外退出的后台，接着执行被打断的任务 */
  async init(resume = false) {
    await this.store.load()
    this.sweep()
    for (const t of this.store.tasks.values())
      if (!t.archivedAt && t.run && !t.run.outside && (t.status === 'running' || t.run.request)) void this.recover(t, resume)
  }
  async dispose() {
    for (const x of [...this.posting.values(), ...this.filing.values()]) clearTimeout(x)
    this.closing = true
    await this.talks.close?.().catch(() => {})
    await Promise.all([...[...this.lives.values()].map((l) => l.link.close())])
    await this.store.flush()
  }

  /* ---------- 项目、目录与模型 ---------- */
  /** force 时重新读取模型和登录状态 */
  refresh(force = false) {
    if (force) this.agyAt = 0
    this.refreshing ??= this.load(force).finally(() => (this.refreshing = undefined))
    return this.refreshing
  }
  private async load(force: boolean) {
    if (this.now() - this.agyAt > (this.agy.ready && this.agy.models.length ? AGY_FOR : 15e3)) {
      this.agyAt = this.now()
      this.loading ??= this.loadAgy().finally(() => {
        this.loading = undefined
        this.postMeta()
      })
    }
    await this.loadProjects().catch((e) => this.log('读取项目失败：' + textOf(e)))
    // 读取模型要几秒，平时不让界面等它
    if (force) await this.loading
    this.postMeta()
  }
  private postMeta() {
    const json = JSON.stringify(this.meta())
    if (json === this.metaJson) return
    this.metaJson = json
    this.d.post('meta', this.meta())
  }
  private async loadProjects() {
    const { folders, hidden } = this.store
    const outer = (await (this.d.outer ?? clientProjects)().catch(() => [])).map((p) => ({ ...p, outer: true }))
    const all = [...folders.map((f) => ({ name: path.basename(f) || f, roots: [f], outer: false })), ...outer]
    const taken = new Set<string>()
    const list = all.filter(({ roots, outer }) => {
      const key = norm(roots[0]!)
      if (taken.has(key) || (outer && hidden.some((h) => norm(h) === key))) return false
      taken.add(key)
      return true
    })
    const found = await Promise.all(
      list.map(async (p) => {
        const list: Workspace[] = []
        const id = p.roots[0]!
        let git = false
        const add = (dir: string, branch: string) => {
          if (!list.some((w) => norm(w.path) === norm(dir))) list.push({ id: dir, projectId: id, name: path.basename(dir) || dir, branch, path: dir })
        }
        for (const root of p.roots) {
          if (!(await isDir(root))) continue
          const trees = await this.git.trees(root)
          if (!trees) {
            add(root, '')
            continue
          }
          git = true
          const here = trees.find((x) => norm(x.path) === norm(root))
          if (here) {
            add(root, here.branch)
            // 看板自己建的工作树属于别的任务，不列出来
            for (const x of trees) if (!within(x.path, this.treeRoot)) add(x.path, x.branch)
          } else {
            // 项目是仓库里的子目录
            const top = await this.git.top(root)
            add(root, (top && trees.find((x) => norm(x.path) === norm(top))?.branch) || '')
          }
        }
        return list.length ? { project: { id, name: p.name, git, dir: path.basename(list[0]!.path), path: list[0]!.path } satisfies Project, list } : null
      })
    )
    this.projects = found.flatMap((f) => (f ? [f.project] : []))
    this.workspaces = found.flatMap((f) => f?.list ?? [])
  }
  /**
   * 模型、默认设置和登录状态只能从会话里读到。每次都新建会话会在 agy 里留下一串空记录，
   * 所以只建一个，以后一直用它
   */
  private async loadAgy() {
    const cwd = this.d.dir
    let link: Link | undefined
    try {
      link = await this.d.connect(cwd)
      const old = this.store.probe
      let s: Any = old && (await link.call('session/resume', { sessionId: old, cwd, mcpServers: [] }).catch((e) => {
        if (signedOut(e)) throw e
      }))
      if (!s) {
        s = await link.call('session/new', { cwd, mcpServers: [] })
        this.store.probe = s.sessionId
        this.store.saveMeta()
      }
      const id = s.sessionId ?? old
      const pick = option
      const model = pick(s, 'model')
      const models: Model[] = []
      for (const o of model?.options ?? []) {
        if (!offered(o.name)) continue
        const r = await link.call('session/set_config_option', { sessionId: id, configId: 'model', value: o.value }).catch(() => ({}))
        const level = pick(r, 'thought_level')
        models.push({ id: o.value, name: o.name, note: o.description || undefined, efforts: level?.options.map((x: Any) => x.value) ?? [], effort: level?.currentValue ?? '' })
      }
      const auto = !!s.modes?.availableModes?.some((m: Any) => m.id === 'auto')
      // 同一个会话会记住上次的选择，只有新建的会话才是默认值
      if (old !== id) this.store.first = { model: model?.currentValue, effort: pick(s, 'thought_level')?.currentValue }
      this.agy = { ready: true, models, auto, ...this.store.first }
      this.store.saveMeta()
      await this.readSeen(link).catch(() => {})
    } catch (e) {
      const gone = textOf(e) === MISSING
      const out = signedOut(e)
      this.log('读取 agy 信息失败：' + textOf(e))
      this.agy = {
        ...this.agy, ready: !gone && !out,
        problem: gone ? MISSING : out ? SIGN_IN : '暂时连接不上 agy：' + cut(textOf(e), 160),
        fix: gone ? INSTALL : out ? 'agy' : undefined
      }
    } finally {
      void link?.close()
    }
  }
  /** 新建的会话使用用户在 agy 里设置的默认模型，顺便记下来 */
  private defaults(s: Any) {
    const first = { model: option(s, 'model')?.currentValue, effort: option(s, 'thought_level')?.currentValue }
    if (!first.model || JSON.stringify(first) === JSON.stringify(this.store.first)) return
    this.store.first = first
    this.agy = { ...this.agy, ...first }
    this.store.saveMeta()
    this.postMeta()
  }
  /** 把文件夹加到看板。已经有了就直接使用 */
  async addProject(dir: unknown): Promise<Meta & { id: string }> {
    this.writable()
    const full = path.resolve(String(dir ?? ''))
    if (!dir || !path.isAbsolute(String(dir)) || !(await isDir(full))) throw new UserError('没有这个文件夹', 'invalid_params')
    const key = norm(full)
    const known = () => this.workspaces.find((w) => norm(w.path) === key)?.projectId
    this.store.hidden = this.store.hidden.filter((h) => norm(h) !== key)
    await this.loadProjects()
    if (!known()) {
      this.store.folders = [...this.store.folders, full]
      await this.loadProjects()
    }
    this.store.saveMeta()
    this.postMeta()
    return { ...this.meta(), id: known() ?? full }
  }
  async dropProject(id: unknown): Promise<Meta> {
    this.writable()
    const p = this.projects.find((x) => x.id === id)
    if (!p) throw new UserError('项目已经不在看板里', 'invalid_params')
    if ([...this.store.tasks.values()].some((t) => t.projectId === p.id && (t.status === 'running' || t.run?.request))) throw new UserError('这个项目还有没结束的任务，暂时不能移除', 'conflict')
    const key = norm(p.id)
    this.store.folders = this.store.folders.filter((f) => norm(f) !== key)
    const outer = await (this.d.outer ?? clientProjects)().catch(() => [])
    if (outer.some((o) => norm(o.roots[0]!) === key)) this.store.hidden = [...this.store.hidden, p.id]
    this.store.saveMeta()
    await this.loadProjects()
    this.postMeta()
    return this.meta()
  }
  private added = (p: string) => this.workspaces.some((w) => norm(w.path) === norm(p))
  folders(dir?: string): Promise<FolderList> {
    return browse(dir, this.added)
  }
  /** 最近在 agy 里工作过的文件夹 */
  async recent(): Promise<Folder[]> {
    // 正在读取模型时，结果会一起拿到
    if (!this.seen) await this.loading
    if (!this.seen || this.now() - this.seenAt > SEEN_FOR) {
      this.seeing ??= this.lookSeen().finally(() => (this.seeing = undefined))
      // 有上次的结果就先用着，这次读到的下次打开时生效
      if (!this.seen) await this.seeing
    }
    const list = await Promise.all((this.seen ?? []).map(async ({ path: p, at }) => ((await isDir(p)) ? { name: path.basename(p) || p, path: p, git: await isRepo(p), at, added: this.added(p) || undefined } : null)))
    return list.filter((x) => !!x).slice(0, 20)
  }
  private async lookSeen() {
    let link: Link | undefined
    try {
      link = await this.d.connect(this.d.dir)
      await this.readSeen(link)
    } catch (e) {
      this.log('读取最近的文件夹失败：' + textOf(e))
    } finally {
      void link?.close()
    }
  }
  private async readSeen(link: Link) {
    const { sessions } = await link.call('session/list', {}, 15e3)
    const seen = new Map<string, number>()
    for (const s of sessions as Any[]) {
      const dir = s.cwd && (String(s.cwd).startsWith('file:') ? toPath(s.cwd) : path.resolve(String(s.cwd).replace(/^\/(?=[a-z]:)/i, '')))
      if (!dir || within(dir, this.d.dir) || within(os.homedir(), dir)) continue
      const key = [...seen.keys()].find((k) => norm(k) === norm(dir)) ?? dir
      seen.set(key, Math.max(seen.get(key) ?? 0, Date.parse(s.updatedAt) || 0))
    }
    this.seen = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([path, at]) => ({ path, at }))
    this.seenAt = this.now()
  }
  meta(): Meta {
    const client = this.d.client?.on ? 'on' : this.store.client ? 'off' : undefined
    return { projects: this.projects, workspaces: this.workspaces, agy: this.agy, settings: this.store.settings, ...(client ? { client } : {}) }
  }
  async snapshot(where = 'page'): Promise<Omit<Snapshot, 'seq'>> {
    // 已有上次的结果时先用着，读到变化后再推送
    const wait = this.refresh()
    await (this.metaJson ? Promise.race([wait, new Promise((r) => setTimeout(r, 400 * this.pace))]) : wait)
    const tasks = [...this.store.tasks.values()]
    const last = tasks.reduce<Task | undefined>((a, b) => (a && a.no > b.no ? a : b), undefined)
    return {
      ...this.meta(),
      tasks: tasks.map((t) => this.view(t)),
      promptRequests: this.promptRequests(),
      prefer: last ? { workspaceId: last.workspaceId, model: last.model, effort: last.effort, access: last.access, worktree: last.worktree } : {},
      ui: this.ui[where] ?? null,
      readOnly: this.store.readOnly
    }
  }
  /** 生成供前端展示的任务摘要视图，包含尚未完成的会话同步状态 */
  view(t: Task): TaskView {
    const { run: r, ...rest } = t
    if (!r) return rest
    const { startedAt, endedAt, now, calls, ask, request, thread, worktree, outside, client, archiving } = r
    return {
      ...rest,
      branch: r.branch,
      path: r.path,
      run: { startedAt, endedAt, now, calls, ask, request, thread, worktree, outside, client, ...(archiving ? { archiving } : {}) }
    }
  }
  detail(id: string): TaskDetail {
    const r = this.need(id).run
    return { id, feed: (r?.feed ?? []).map(({ names: _, ...f }) => f), files: r?.files ?? [], messages: r?.messages ?? [], result: r?.result }
  }
  private need(id: string) {
    const t = this.store.tasks.get(id)
    if (!t) throw new UserError('任务已经不存在', 'invalid_params')
    return t
  }
  private writable() {
    if (this.store.readOnly) throw new UserError('任务数据由更新版本的插件创建，请先升级插件', 'conflict')
  }

  /* ---------- 保存与推送 ---------- */
  /** lazy 用于动态等高频变化：合并写入，也不改变更新时间 */
  private touch(t: Task, lazy = false) {
    // 任务已删除或已被撤销操作替换，迟到的异步结果直接丢弃
    if (this.store.tasks.get(t.id) !== t) return t
    if (!lazy) t.updatedAt = this.now()
    this.store.put(t, lazy)
    if (!this.posting.has(t.id))
      this.posting.set(
        t.id,
        setTimeout(() => {
          this.posting.delete(t.id)
          const cur = this.store.tasks.get(t.id)
          if (cur) this.d.post('task', this.view(cur))
        }, 200 * this.pace)
      )
    return t
  }
  /** 整理界面传来的内容，只保留有效的图片编号 */
  private pics(list: unknown, max: number) {
    const ids = Array.isArray(list) ? [...new Set(list.filter(Images.valid))].slice(0, max) : []
    return ids.length ? ids : undefined
  }
  private checks(list: Check[] | undefined): Check[] {
    return (list ?? [])
      .map((a) => ({ text: String(a?.text ?? '').trim().slice(0, 300), done: !!a?.done, images: this.pics(a?.images, 4) }))
      .filter((a) => a.text || a.images)
      .slice(0, 30)
      .map((a) => ({ ...a, text: a.text || '与图片一致' }))
  }
  /** 从会话编号或 conversation:// 链接中提取纯 agy 会话编号 */
  static normalizeSessionId(raw: string): string {
    const text = raw.trim()
    if (!text) return ''
    return text.replace(/^conversation:\/\//i, '').trim()
  }
  /** 将新建任务直接绑定到已有 agy 会话，仅只读探查与追踪而不发送新消息 */
  private async attachExistingSession(t: Task, w: Workspace, sessionId: string, stamp: { at: number; open: boolean }): Promise<TaskView> {
    const now = this.now()
    const busy = await this.talks.busy(sessionId).catch(() => false)
    const going = busy || (stamp.open && now - stamp.at < QUIET * this.pace)
    const run: Run = {
      branch: w.branch,
      path: w.path,
      thread: sessionId,
      outside: going ? true : undefined,
      stamp: stamp.at,
      startedAt: now,
      reported: true,
      now: going ? '已有会话正在处理' : '已关联已有会话',
      calls: [],
      feed: [],
      files: [],
      messages: []
    }
    run.base = await this.git.head(w.path)
    pushFeed(run, { at: now, kind: 'start', text: '关联已有 agy 会话', detail: run.branch || run.path })
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, run })
    if (going) {
      this.touch(t)
    } else {
      const talk = await this.read(run).catch(() => undefined)
      if (talk) {
        run.said = talk.users.map(brief)
        run.messages = talk.messages
        this.settle(t, { last: talk.last })
      } else {
        this.pend(t, 'review', '已关联已有会话，请检查当前结果。', { kind: 'done', text: '已关联已有会话' })
      }
    }
    void this.collect(t)
    this.log(`已将任务 ${code(t)} 绑定到已有 agy 会话：${sessionId}（状态：${t.status}${t.reason ? `/${t.reason}` : ''}）`)
    return this.view(t)
  }
  /** 绑定客户端里的会话，只读取进度，不发送消息 */
  private async attachClient(t: Task, w: Workspace, sessionId: string, client: Client): Promise<TaskView> {
    const now = this.now()
    const run: Run = { branch: w.branch, path: w.path, thread: sessionId, client: true, outside: true, startedAt: now, reported: true, now: '正在读取会话', calls: [], feed: [], files: [], messages: [] }
    run.base = await this.git.head(w.path)
    pushFeed(run, { at: now, kind: 'start', text: '关联客户端会话', detail: run.branch || run.path })
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, run })
    this.touch(t)
    const state = (await client.list()).get(sessionId)
    if (state) await this.track(t, run, state, client).catch((e) => this.log('读取客户端会话失败：' + textOf(e)))
    this.log(`已将任务 ${code(t)} 绑定到客户端会话：${sessionId}`)
    return this.view(t)
  }
  /** 创建或更新任务；创建时传入 sessionId 可直接绑定已有 agy 会话而不启动新会话 */
  async save(v: TaskInput): Promise<{ task: TaskView; error?: string }> {
    this.writable()
    const title = String(v.title ?? '').trim().slice(0, 120)
    if (!title) throw new UserError('请填写任务名称', 'invalid_params')
    const old = v.id ? this.need(v.id) : undefined
    const common = {
      title, desc: String(v.desc ?? '').trim().slice(0, 2e4), images: this.pics(v.images, 9), accept: this.checks(v.accept),
      priority: PRIORITY.includes(v.priority) ? v.priority : ('normal' as const), model: v.model || undefined, effort: v.effort || undefined,
      access: Object.hasOwn(MODE, v.access) ? v.access : ('full' as const), start: v.start || undefined, due: v.due || undefined
    }
    // 执行过的任务不能再换项目和目录
    if (old && old.status !== 'todo') {
      const renamed = old.title !== title
      this.touch(Object.assign(old, common))
      // 左侧栏里的会话名称跟着任务一起改，客户端没有打开时不影响保存
      if (renamed && old.run?.client && old.run.thread) void this.d.client?.rename(old.run.thread, this.talkTitle(old)).catch((e) => this.log('修改会话名称失败：' + textOf(e)))
      return { task: this.view(old) }
    }

    const at = () => this.workspaces.find((x) => x.id === v.workspaceId)
    if (!at()) await this.refresh()
    const w = at()
    if (!w && old?.workspaceId !== v.workspaceId) throw new UserError('请选择一个可用的项目', 'invalid_params')
    const place = w ? { projectId: w.projectId, projectName: this.projects.find((p) => p.id === w.projectId)?.name ?? w.name, workspaceId: w.id, branch: w.branch, path: w.path } : {}
    const extra = { ...common, ...place, worktree: !!v.worktree }
    if (old) return { task: this.view(this.touch(Object.assign(old, extra))) }

    const rawSessionId = typeof v.sessionId === 'string' ? v.sessionId.trim() : ''
    let attached: { sessionId: string; stamp?: { at: number; open: boolean } } | undefined
    if (rawSessionId) {
      const sessionId = Service.normalizeSessionId(rawSessionId)
      if (!sessionId) throw new UserError('请提供有效的 agy 会话编号', 'invalid_params')
      const conflict = [...this.store.tasks.values()].find(
        (x) => !x.archivedAt && (x.status === 'running' || x.status === 'pending') && x.run?.thread === sessionId
      )
      if (conflict) throw new UserError(`该会话已关联到任务 ${code(conflict)}`, 'conflict')
      const inClient = this.d.client?.on && (await this.d.client.list().catch(() => new Map<string, TalkState>())).has(sessionId)
      const stamp = inClient ? undefined : await this.talks.stamp(sessionId)
      if (!stamp && !inClient) throw new UserError('未找到指定的 agy 会话，请确认会话编号是否正确', 'invalid_params')
      attached = { sessionId, stamp }
    }

    const now = this.now()
    const no = this.store.takeNo()
    const t = { id: `t${no}-${now.toString(36)}`, no, status: 'todo', createdAt: now, updatedAt: now, ...extra } as Task
    this.store.tasks.set(t.id, t)
    if (attached) {
      if (!attached.stamp) return { task: await this.attachClient(t, w!, attached.sessionId, this.d.client!) }
      return { task: await this.attachExistingSession(t, w!, attached.sessionId, attached.stamp) }
    }
    this.touch(t)
    if (!v.run) return { task: this.view(t) }
    try {
      return { task: await this.run(t.id, t.worktree ? 'new' : 'here') }
    } catch (e) {
      // 任务已经创建，只是没能启动，留在未开始并告知原因
      return { task: this.view(t), error: textOf(e) }
    }
  }
  patch(id: string, p: Partial<Pick<Task, 'priority' | 'accept'>>) {
    this.writable()
    const t = this.need(id)
    const at = t.updatedAt
    if (p.priority && PRIORITY.includes(p.priority)) t.priority = p.priority
    if (p.accept) t.accept = this.checks(p.accept)
    this.touch(t)
    t.updatedAt = at
    return this.view(t)
  }

  /* ---------- 执行 ---------- */
  private async exclusive<T>(id: string, fn: () => Promise<T>): Promise<T> {
    this.writable()
    if (this.busy.has(id)) throw new UserError('上一步操作还没有完成，请稍候', 'conflict')
    this.busy.add(id)
    try {
      return await fn()
    } finally {
      this.busy.delete(id)
    }
  }
  /** 交给 agy 的任务说明。图片在正文里按顺序编号，随消息一起发送，客户端会话改为在末尾列出文件位置 */
  brief(t: Task, inClient = false) {
    const pics: string[] = []
    const label = (ids: string[]) => ids.map((id) => `图片 ${pics.push(id)}`).join('、')
    const parts = [t.title]
    if (t.desc) parts.push(t.desc)
    if (t.images?.length) parts.push(`任务图片：${label(t.images)}`)
    if (t.accept.length) parts.push('验收标准：\n' + t.accept.map((a, i) => `${i + 1}. ${a.text}${a.images?.length ? `（见${label(a.images)}）` : ''}`).join('\n'))
    if (pics.length) parts.push(inClient ? `${pics.length} 张图片的文件位置列在最后，编号和上面一致。它们是需求的一部分。` : `随消息附上了 ${pics.length} 张图片，按上面的编号排列。它们是需求的一部分。`)
    parts.push('完成后请用几句话说明改了什么、怎么验证的。如果需要我做决定，请直接提问并等待我的回复。')
    parts.push(`只有全部要求都做完并验证过，才在回复的最后单独写一行「${DONE_MARK}」。只完成了其中一步，或者还要等我确认才能继续时，不要写这一行。`)
    return { text: parts.join('\n\n'), pics }
  }
  /** 客户端会话的消息只能是文字，图片改为写明本机位置，由 agy 自己查看 */
  private withFiles(text: string, pics: string[]) {
    if (!pics.length) return text
    return `${text}\n\n图片文件在本机，请先逐张查看：\n${pics.map((id, i) => `图片 ${i + 1}：${this.images.file(id)}`).join('\n')}`
  }
  /** 客户端的模型编号包含推理强度，没有指定强度时用这个模型的默认强度查找 */
  private async modelsIn(client: Client, id?: string, effort?: string): Promise<string[]> {
    if (!id) return []
    const m = this.agy.models.find((x) => x.id === id)
    return client.pick({ id, name: m?.name, effort: effort || m?.effort || undefined })
  }
  /** 在客户端里新建会话并开始执行，返回会话编号。会话显示在左侧栏对应的项目下面 */
  private async startInClient(client: Client, v: { title: string; path: string; text: string; model?: string; effort?: string }) {
    // 没有指定模型时先用看板里显示的默认模型，客户端没有它就用客户端自己的默认值
    const models = v.model ? await this.modelsIn(client, v.model, v.effort) : [...(await this.modelsIn(client, this.agy.model, v.effort ?? this.agy.effort)), '']
    if (v.model && !models.length) throw new UserError('客户端里没有这个模型，请编辑任务换一个模型')
    const project = await client.project(v.path)
    const id = await client.create({ title: v.title, project, models, text: v.text })
    this.log(`已在客户端新建会话：${id}（${v.title}）`)
    return id
  }
  private async input(text: string, pics: string[] = []) {
    const images = await Promise.all(pics.map((id) => this.images.load(id)))
    return [{ type: 'text', text }, ...images.filter((x) => !!x).map((x) => ({ type: 'image', ...x }))]
  }
  /** 模型、推理强度和权限 */
  private async setup(t: Task, link: Link, s: Any) {
    const sessionId = t.run?.thread ?? s.sessionId
    const set = (configId: string, value: string) => link.call('session/set_config_option', { sessionId: s.sessionId ?? sessionId, configId, value })
    if (t.model && t.model !== option(s, 'model')?.currentValue)
      await set('model', t.model).catch(() => {
        throw new UserError('当前账号用不了这个模型，请编辑任务换一个模型')
      })
    // 有些模型没有推理强度可选，设置不成功时用模型自己的默认值
    if (t.effort) await set('thought_level', t.effort).catch((e) => this.log('设置推理强度失败：' + textOf(e)))
    if (MODE[t.access] !== s.modes?.currentModeId)
      await link.call('session/set_mode', { sessionId: s.sessionId ?? sessionId, modeId: MODE[t.access] }).catch((e) => {
        throw new UserError(t.access === 'auto' ? '当前账号或系统还不能用「自动执行」，请编辑任务换一种权限' : '设置执行权限失败：' + textOf(e))
      })
  }
  /** 仅向界面展示独立建单会话的待答复请求，不写入任务库 */
  private promptRequests() {
    return [...this.lives.values()].flatMap((live) => live.prompt && live.asked ? [this.view(live.prompt)] : [])
  }

  /** 新建项目会话，使用看板选定的模型与执行权限 */
  private async newSession(t: Task, link: Link, cwd: string): Promise<string> {
    const session = await link.call('session/new', { cwd, mcpServers: [] }, 12e4)
    if (!session?.sessionId) throw new UserError('创建会话失败，未收到会话编号')
    this.defaults(session)
    await this.setup(t, link, session)
    return session.sessionId
  }

  /** 在已登记的工作区启动独立会话。连接过客户端时在客户端里新建并跳转，direct 表示由当前页面自己跳转；否则复用任务执行的连接生命周期和人工授权通道 */
  async startPrompt(v: PromptInput, defaults: { model?: string; effort?: string; access: Access }, direct = false) {
    this.writable()
    if (!Array.isArray(v.images) || !v.images.every(Images.valid)) throw new UserError('图片编号无效，请重新添加图片')
    if (typeof v.request !== 'string' || (!v.request.trim() && !v.images.length)) throw new UserError('请填写需求或添加图片')
    if (v.status !== '执行中' && v.status !== '待执行') throw new UserError('请选择建单状态')
    const w = this.workspaces.find((item) => item.id === v.workspaceId && item.projectId === v.projectId)
    if (!w) throw new UserError('项目或工作区已不可用，请重新选择项目')
    const client = this.clientOr()
    const agent = this.agy
    if (!client && !agent.ready && agent.problem) throw new UserError(agent.problem)
    for (const image of v.images) {
      const file = await stat(this.images.file(image)).catch(() => null)
      if (!file?.isFile() || !file.size) throw new UserError('图片已失效，请重新添加')
    }
    const cwd = w.path
    const now = this.now()
    const projectName = this.projects.find((p) => p.id === w.projectId)?.name ?? w.name
    const text = buildPromptText({ projectName, projectPath: cwd, status: v.status, request: v.request, imageCount: v.images.length })
    if (client) {
      this.log(`正在客户端启动建单会话：${projectName}，${v.status}，图片 ${v.images.length} 张`)
      const thread = await this.startInClient(client, { title: `提示词建单 ${cut(v.request.replace(/\s+/g, ' ').trim(), 30)}`.trim(), path: cwd, text: this.withFiles(text, v.images), ...defaults }).catch((e) => {
        throw e instanceof UserError ? e : new UserError('启动建单会话失败：' + textOf(e))
      })
      return { thread, ...this.jump(thread, direct) }
    }
    // 临时对象只供本轮消息和请求处理使用，不占用任务编号、不保存、不参与看板统计
    const t: Task = {
      id: 'prompt:' + randomUUID(), no: 0, title: '提示词建单', desc: '', accept: [],
      projectId: w.projectId, projectName, workspaceId: w.id, branch: w.branch, path: cwd,
      ...defaults, priority: 'normal', worktree: false, status: 'todo', createdAt: now, updatedAt: now
    }
    const run: Run = { path: cwd, branch: w.branch, startedAt: now, now: '正在启动 agy', calls: [], feed: [], files: [], messages: [] }
    this.log(`正在启动建单会话：${projectName}，${v.status}，图片 ${v.images.length} 张`)
    return this.exclusive(t.id, async () => {
      let link: Link | undefined
      try {
        link = await this.d.connect(cwd, t.access === 'full')
        run.thread = await this.newSession(t, link, cwd)
        await this.begin(t, run, link, text, v.images, true)
      } catch (error) {
        await link?.close()
        this.log(`建单会话启动失败：${(error as Error)?.name}`)
        if (error instanceof UserError) throw error
        throw new UserError('agy 建单会话启动失败，请先检查项目会话，避免重复建单')
      }
      this.log(`已启动建单会话：${run.thread}`)
      return { thread: run.thread }
    })
  }

  run(id: string, mode: 'here' | 'new') {
    return this.exclusive(id, async () => {
      const t = this.need(id)
      if (t.status === 'running') throw new UserError('任务正在执行', 'conflict')
      if (t.run?.request) throw new UserError('agy 正在等你答复，请先处理或停止', 'conflict')
      const at = () => this.workspaces.find((x) => x.id === t.workspaceId)
      if (!at()) await this.refresh()
      const w = at()
      if (!w) throw new UserError(t.status === 'todo' ? '项目目录已经不存在，请编辑任务重新选择' : '项目目录已经不存在，可以移回「未开始」后重新选择')
      const client = this.clientOr()
      if (client) return this.runInClient(t, w, mode, client)
      if (!this.agy.ready && this.agy.problem) throw new UserError(this.agy.problem)
      let tree: gitApi.Tree | undefined
      if (mode === 'new') {
        if (!this.projects.find((p) => p.id === w.projectId)?.git) throw new UserError('这个项目不是 Git 仓库，不能新建工作树')
        const name = code(t).toLowerCase()
        tree = await this.git.addTree(w.path, path.join(this.treeRoot, path.basename(w.path) || 'project', name), 'agy/' + name).catch((e) => {
          throw new UserError('新建工作树失败：' + textOf(e))
        })
      }
      const cwd = tree?.path ?? w.path
      const run: Run = { branch: tree?.branch ?? w.branch, path: cwd, worktree: tree?.path, startedAt: this.now(), now: '正在启动 agy', calls: [], feed: [], files: [], messages: [] }
      let link: Link | undefined
      try {
        run.base = await this.git.head(cwd)
        if (!tree) run.baseline = this.git.baselineOf((await this.git.changes(cwd, run.base)) ?? [])
        link = await this.d.connect(cwd, t.access === 'full')
        run.thread = await this.newSession(t, link, cwd)
        pushFeed(run, { at: run.startedAt, kind: 'start', text: '启动 agy', detail: run.branch || run.path })
        const { text, pics } = this.brief(t)
        await this.begin(t, run, link, text, pics)
      } catch (e) {
        await link?.close()
        // 什么都还没有做，刚建好的工作树一并收回
        if (tree) await this.git.removeTree(tree.path).catch(() => {})
        if (e instanceof UserError) throw e
        throw new UserError('agy 启动失败：' + explain(e))
      }
      return this.view(this.touch(t))
    })
  }
  /** 在客户端会话里执行任务，之后由 follow 读取进度。没有建成会话时任务保持原状 */
  private async runInClient(t: Task, w: Workspace, mode: 'here' | 'new', client: Client) {
    if (mode === 'new') throw new UserError('在客户端会话里执行时还不能新建工作树，请选择「项目目录」')
    const run: Run = { branch: w.branch, path: w.path, client: true, outside: true, startedAt: this.now(), now: '正在思考', calls: [], feed: [], files: [], messages: [] }
    run.base = await this.git.head(w.path)
    run.baseline = this.git.baselineOf((await this.git.changes(w.path, run.base)) ?? [])
    const { text, pics } = this.brief(t, true)
    try {
      run.thread = await this.startInClient(client, { title: this.talkTitle(t), path: w.path, text: this.withFiles(text, pics), model: t.model, effort: t.effort })
    } catch (e) {
      this.log(`任务 ${code(t)} 在客户端启动失败：${textOf(e)}`)
      if (e instanceof UserError) throw e
      throw new UserError('客户端启动会话失败：' + textOf(e))
    }
    pushFeed(run, { at: run.startedAt, kind: 'start', text: '在客户端新建会话', detail: run.branch || run.path })
    this.tracks.delete(t.id)
    this.toldAt.set(t.id, this.now())
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, run })
    return this.view(this.touch(t))
  }
  /** 启动任务或独立建单会话的一轮，保留授权通道，发送失败时恢复原状态 */
  private async begin(t: Task, run: Run, link: Link, text: string, pics: string[] = [], isPrompt = false) {
    const input = await this.input(text, pics)
    if (isPrompt && input.length !== pics.length + 1) throw new UserError('图片读取失败，请重新添加')
    const live: Live = { prompt: isPrompt ? t : undefined, link, run, talk: new Talk((run.messages ??= [])), turn: 0, steps: new Set(), queue: [], extra: [], denied: false, shown: 0, over: false }
    const before = { status: t.status, reason: t.reason, doneAt: t.doneAt, run: t.run }
    const { endedAt, ask, outside } = run
    Object.assign(run, { endedAt: undefined, ask: undefined, request: undefined, outside: undefined })
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, run })
    this.lives.set(t.id, live)
    link.listen((n) => this.hear(t, live, n))
    let failed: unknown
    const first = this.prompt(t, live, input, (e) => (failed = e))
    link.lost((why) => {
      if (live.over) return
      this.end(t, live)
      if (live.prompt) this.d.post('notice', '建单会话连接中断，请检查会话 ' + live.run.thread)
      this.pend(t, 'lost', `${why}\n会话仍然保留，可以继续。`, { kind: 'fail', text: 'agy 意外退出' })
    })
    // 参数不对、没有登录这类问题会立刻返回，按没有启动处理
    await Promise.race([first, this.wait(1200)])
    if (failed) {
      this.end(t, live)
      Object.assign(run, { endedAt, ask, outside })
      Object.assign(t, before)
      throw failed
    }
    ;(run.said ??= []).push(brief(text))
    if (run.now.startsWith('正在')) run.now = '正在思考'
  }
  private wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms * this.pace))
  /** 发送一条消息。agy 在这一轮真正结束时才返回 */
  private async prompt(t: Task, live: Live, prompt: unknown, early?: (e: unknown) => void) {
    const turn = ++live.turn
    const at = this.now()
    try {
      const r = await live.link.call('session/prompt', { sessionId: live.run.thread, prompt }, 0)
      // 中途又补充了要求，这一轮还没有结束
      if (live.over || turn !== live.turn) return
      this.end(t, live, true)
      this.settle(t, { stop: r?.stopReason, last: live.talk.text }, live.denied)
    } catch (e) {
      if (live.over || turn !== live.turn) return
      if (early && this.now() - at < 1000 * this.pace && !live.talk.text) return early(e)
      this.end(t, live)
      if (live.prompt) this.d.post('notice', '建单会话执行失败，请在 agy 中查看会话 ' + live.run.thread)
      this.settle(t, { error: e, last: live.talk.text })
    }
  }
  /** 先关闭 ACP 进程释放锁，建单首轮正常结束后再用终端继续同一会话 */
  private end(t: Task, live: Live, completed = false) {
    const r = live.run
    live.over = true
    r.request = undefined
    if (live.extra.length) {
      r.unsent = live.extra
      r.said = r.said?.filter((x) => !live.extra.some((e) => brief(e) === x))
    }
    if (this.lives.get(t.id) === live) this.lives.delete(t.id)
    if (live.prompt) this.d.post('promptRequests', this.promptRequests())
    if (live.prompt) {
      void live.link.close().then(async () => {
        if (completed && r.thread) await this.talks.show(r.thread, r.path)
      }).catch(() => {
        this.log(`建单会话打开失败：${r.thread}`)
        this.d.post('notice', `建单会话已创建，但未能打开终端，请在 agy 中查看会话 ${r.thread}`)
      })
      return
    }
    // 进程退出时还会写一次文件，之后的变化才算是别处的
    void live.link.close().then(() => this.stamp(t, r))
  }
  private async stamp(t: Task, r: Run) {
    const s = r.thread && (await this.talks.stamp(r.thread).catch(() => undefined))
    if (!s || t.run !== r || this.lives.has(t.id)) return
    r.stamp = s.at
    this.touch(t, true)
  }

  private hear(t: Task, live: Live, n: Note) {
    if (live.over) return
    const r = live.run
    if (n.id !== undefined) return this.asked(t, live, n)
    if (n.method !== 'session/update') return
    const u = n.params?.update ?? {}
    const text = u.content?.type === 'text' ? String(u.content.text ?? '') : ''
    if (u.sessionUpdate === 'agent_message_chunk') {
      live.denied = false
      live.talk.hear(text, u.messageId)
      r.now = headline(live.talk.text) || r.now
      // 回复是一小段一小段来的，每秒推送一次就够
      if (this.now() - live.shown < 900 * this.pace) return
      live.shown = this.now()
      this.touch(t, true)
    } else if (u.sessionUpdate === 'user_message_chunk') live.extra = live.extra.filter((x) => x !== text)
    else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      const a = describe(u, r.path)
      if (a && u.toolCallId && !live.steps.has(u.toolCallId)) {
        live.steps.add(u.toolCallId)
        live.denied = false
        addActivity(r, a, this.now())
        live.talk.step(a.kind)
        this.touch(t, true)
      }
      if (u.status === 'completed' && (a?.kind === 'edit' || a?.kind === 'run')) {
        if (a.kind === 'edit') this.note(r, u)
        this.queueFiles(t)
      }
    }
  }
  /** 不是 Git 目录时，从会话里记录改过的文件 */
  private note(r: Run, u: Any) {
    if (r.base) return
    for (const l of u.locations ?? []) {
      const file = relative(String(l.path ?? ''), r.path)
      if (file && !r.files.some((f) => f.path === file)) r.files.push({ path: file, add: -1, del: -1 })
    }
  }
  /** 一轮结束，决定是等确认、等验收还是失败 */
  private settle(t: Task, o: Outcome, denied = false) {
    const r = t.run!
    const { done } = splitMark(o.last)
    const text = said(o.last)
    if (text && !denied) r.result = text
    r.outside = undefined
    if (o.error) {
      const why = explain(o.error)
      ;(r.messages ??= []).push({ role: 'error', text: why })
      this.pend(t, 'failed', why, { kind: 'fail', text: '执行失败' })
      if (signedOut(o.error)) this.agyAt = 0
    } else if (o.stop === 'cancelled') this.pend(t, 'stopped', '执行被中断，会话仍然保留，可以继续。', { kind: 'stop', text: '执行被中断' })
    else if (o.stop && STOPS[o.stop]) this.pend(t, 'paused', STOPS[o.stop]!, { kind: 'ask', text: 'agy 停下了' })
    // 拒绝之后 agy 会直接停下，什么也不说
    else if (denied) this.pend(t, 'paused', '你拒绝了这项操作，agy 就停了下来。可以告诉它换一种做法，或者编辑任务后重新执行。', { kind: 'ask', text: 'agy 停下了，等你说明下一步' })
    else if (!done && asksQuestion(text)) this.pend(t, 'question', text, { kind: 'ask', text: '等你确认' })
    // 停下来却没有报告完成，多半只做完了其中一步，不能提示验收
    else if (!done && text && !r.reported) this.pend(t, 'paused', text, { kind: 'ask', text: 'agy 停下了，没有报告任务完成' })
    else this.pend(t, 'review', text || '本轮执行已结束，请检查结果。', { kind: 'done', text: '本轮执行结束' })
    if (done && !o.error && o.stop !== 'cancelled') r.reported = true
    void this.collect(t)
  }
  private pend(t: Task, reason: Reason, ask: string, feed: Omit<FeedItem, 'at'>) {
    const r = t.run!
    const now = this.now()
    Object.assign(r, { ask, endedAt: now })
    pushFeed(r, { at: now, ...feed })
    Object.assign(t, { status: 'pending', reason, doneAt: undefined })
    this.touch(t)
  }

  /* ---------- 请求与答复 ---------- */
  private asked(t: Task, live: Live, n: Note) {
    const a = toRequest(n.method, n.params ?? {}, `${live.run.startedAt.toString(36)}:${live.turn}:${n.id}`, live.run.path)
    if (!a) return live.link.refuse(n.id!)
    // 完全放行模式下自动放行所有权限审批请求，仅保留向用户提问类请求
    if (t.access === 'full' && a.request.kind !== 'question' && a.decide) {
      const reply = a.decide(a.request.always ? 'always' : 'allow')
      queueMicrotask(() => {
        if (!live.over) live.link.answer(n.id!, reply)
      })
      pushFeed(live.run, { at: this.now(), kind: 'reply', text: '已按完全放行自动通过', detail: this.what(a) })
      this.touch(t, true)
      return
    }
    const item = { ...a, rpc: n.id! }
    if (live.asked) live.queue.push(item)
    else this.show(t, live, item)
  }
  /** 展示授权或提问，独立建单会话通过专用事件通知看板 */
  private show(t: Task, live: Live, item: Waiting) {
    live.asked = item
    live.run.request = item.request
    const q = item.request.kind === 'question'
    this.pend(t, q ? 'question' : 'permission', askText(item.request), { kind: 'ask', text: q ? '提出问题' : '请求授权', detail: this.what(item) })
    if (live.prompt) this.d.post('promptRequests', this.promptRequests())
  }
  private what = (a: Asked) => (a.request.what ? cut(a.request.what.split('\n')[0]!, 160) : undefined)
  /** 处理当前请求后切到下一项或清空对应的会话请求 */
  private next(t: Task, live: Live) {
    live.asked = undefined
    live.run.request = undefined
    const more = live.queue.shift()
    if (more) return this.show(t, live, more)
    Object.assign(live.run, { ask: undefined, endedAt: undefined, now: '正在思考' })
    Object.assign(t, { status: 'running', reason: undefined })
    this.touch(t)
    if (live.prompt) this.d.post('promptRequests', this.promptRequests())
  }
  /** 校验答复与当前待处理请求一致，建单会话只从运行中的连接取回 */
  private pending(id: string, request: string) {
    this.writable()
    const live = this.lives.get(id)
    const t = live?.prompt ?? this.need(id)
    if (!live?.asked || live.asked.request.id !== request) throw new UserError('这项请求已经处理过了', 'conflict')
    return { t, live, a: live.asked }
  }
  decide(id: string, request: string, decision: Decision) {
    const { t, live, a } = this.pending(id, request)
    const text = ({ allow: '你允许了一次', always: '你允许了以后的同类操作', deny: '你拒绝了请求' } as Record<string, string>)[decision]
    if (!a.decide || !text) throw new UserError('这项请求需要填写内容', 'invalid_params')
    live.link.answer(a.rpc, a.decide(decision))
    live.denied = decision === 'deny'
    pushFeed(live.run, { at: this.now(), kind: 'reply', text, detail: this.what(a) })
    this.next(t, live)
    return this.view(t)
  }
  answer(id: string, request: string, answers: Record<string, string>) {
    const { t, live, a } = this.pending(id, request)
    if (!a.answer) throw new UserError('这项请求不需要填写内容', 'invalid_params')
    live.link.answer(a.rpc, a.answer(Object.fromEntries(Object.entries(answers ?? {}).map(([k, v]) => [k, String(v).slice(0, 4000)]))))
    pushFeed(live.run, { at: this.now(), kind: 'reply', text: '你回答了问题' })
    this.next(t, live)
    return this.view(t)
  }
  /** 让正在进行的一轮停下并关闭它的进程 */
  private async halt(t: Task, live: Live) {
    live.over = true
    for (const a of [live.asked, ...live.queue]) if (a) live.link.answer(a.rpc, a.cancel)
    live.link.tell('session/cancel', { sessionId: live.run.thread })
    // 留一点时间保存已经产生的内容
    await this.wait(900)
    this.end(t, live)
  }
  stop(id: string) {
    return this.exclusive(id, async () => {
      const t = this.need(id)
      const live = this.lives.get(id)
      if (t.run?.client) throw new UserError('任务在客户端会话里执行，请打开会话后停止')
      if (t.run?.outside) throw new UserError('这一轮在终端里进行，请到终端窗口里停止')
      // 后台重启等情况下，任务可能已经没有对应的执行
      if (live) await this.halt(t, live)
      else if (t.status !== 'running') throw new UserError('任务没有在执行', 'conflict')
      this.pend(t, 'stopped', '执行已中断，会话仍然保留。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。', { kind: 'stop', text: '你停止了执行' })
      void this.collect(t)
      return this.view(t)
    })
  }
  async reply(id: string, text: string, as = '你回复了 agy') {
    const msg = String(text ?? '').trim().slice(0, 1e4)
    if (!msg) throw new UserError('请填写内容', 'invalid_params')
    return this.exclusive(id, async () => {
      const t = this.need(id)
      const r = t.run
      if (!r?.thread || t.status === 'todo' || t.archivedAt) throw new UserError('任务当前不能回复', 'conflict')
      if (r.request) throw new UserError('请先处理上面的请求', 'conflict')
      const live = this.lives.get(id)
      if (live) {
        let failed: unknown
        live.extra.push(msg)
        const sent = this.prompt(t, live, await this.input(msg), (e) => (failed = e))
        await Promise.race([sent, this.wait(500)])
        if (failed) {
          live.extra = live.extra.filter((x) => x !== msg)
          throw new UserError('发送失败：' + explain(failed))
        }
        ;(r.said ??= []).push(brief(msg))
        live.talk.user(msg)
        pushFeed(r, { at: this.now(), kind: 'reply', text: '你补充了要求', detail: cut(msg, 160) })
        return this.view(this.touch(t))
      }
      const client = r.client || !live ? this.clientOr() : undefined
      if (client) return this.replyInClient(t, r, msg, as, client)
      // 两个窗口同时写一个会话，内容会互相丢失
      if (r.outside || (await this.talks.busy(r.thread))) throw new UserError('这个会话正在终端里打开。请在终端里回复，或者关闭那个窗口后再从这里回复。', 'conflict')
      const before = r.now
      let link: Link | undefined
      try {
        const cwd = (await isDir(r.path)) ? r.path : undefined
        link = await this.d.connect(cwd, t.access === 'full')
        const s = await link.call('session/resume', { sessionId: r.thread, cwd: r.path, mcpServers: [] }, 12e4)
        await this.setup(t, link, { ...s, sessionId: r.thread })
        r.now = '正在处理你的回复'
        // 先记录再开始，新的内容才会排在后面
        const list: Msg[] = (r.messages ??= [])
        list.push({ role: 'user', text: cut(msg, 4000) })
        pushFeed(r, { at: this.now(), kind: 'reply', text: as, detail: cut(msg, 160) })
        try {
          await this.begin(t, r, link, [...(r.unsent ?? []), msg].join('\n\n'))
          r.unsent = undefined
        } catch (e) {
          list.pop()
          r.feed.shift()
          throw e
        }
        return this.view(this.touch(t))
      } catch (e) {
        await link?.close()
        r.now = before
        this.touch(t)
        if (e instanceof UserError) throw e
        if (/failed to read session|not found|no such/i.test(textOf(e))) throw new UserError('原来的会话已经不在，请重新执行')
        throw new UserError('发送失败：' + explain(e))
      }
    })
  }
  /* ---------- 客户端里的会话 ---------- */
  /** 在客户端会话里继续，以前的命令行会话先转到客户端 */
  private async replyInClient(t: Task, r: Run, msg: string, as: string, client: Client) {
    try {
      await this.moveToClient(t, r, client)
      const [model] = await this.modelsIn(client, t.model, t.effort)
      await client.send(r.thread!, [...(r.unsent ?? []), msg].join('\n\n'), model)
    } catch (e) {
      throw e instanceof UserError ? e : new UserError('发送失败：' + textOf(e))
    }
    r.unsent = undefined
    this.toldAt.set(t.id, this.now())
    ;(r.messages ??= []).push({ role: 'user', text: cut(msg, 4000) })
    pushFeed(r, { at: this.now(), kind: 'reply', text: as, detail: cut(msg, 160) })
    Object.assign(r, { outside: true, endedAt: undefined, ask: undefined, mark: undefined, now: '正在处理你的回复' })
    Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined })
    return this.view(this.touch(t))
  }
  /** 把任务以前的命令行会话转成客户端会话，任务状态不变 */
  private async moveToClient(t: Task, r: Run, client: Client) {
    if (r.client) return
    if (await this.talks.busy(r.thread!)) throw new UserError('这个会话正在别的窗口里打开，请先关闭那个窗口')
    await client.adopt(r.thread!)
    const state = (await client.list()).get(r.thread!)
    Object.assign(r, { client: true, outside: undefined, seen: state?.steps, mark: state && this.markOf(state) })
    await client.rename(r.thread!, this.talkTitle(t)).catch((e) => this.log('修改会话名称失败：' + textOf(e)))
    this.log(`任务 ${code(t)} 的会话已转到客户端：${r.thread}`)
    this.touch(t, true)
  }
  /** 让客户端里的看板页面跳转，direct 表示请求就来自这个页面，由它自己跳转。没有页面时返回未发送，由界面提示到左侧栏查找 */
  private jump(conversation: string, direct: boolean): Opened {
    const sent = direct || !!this.d.client?.page
    if (sent && !direct) this.d.post('jump', { conversation, at: this.now() })
    return { conversation, sent }
  }
  private markOf = (s: TalkState) => `${s.steps}:${s.running}:${s.waiting}`
  /** 读取客户端会话的进度，用户直接在会话里继续时也会发现。客户端退出一段时间后，把执行中的任务标为中断 */
  async follow() {
    const { client } = this.d
    if (!client || this.following || this.store.readOnly) return
    const list = [...this.store.tasks.values()].filter((t) => t.run?.client && t.run.thread && !t.archivedAt && !this.busy.has(t.id))
    this.postMeta()
    if (client.on) this.clientAt = this.now()
    if (!list.length) return
    this.following = true
    try {
      if (!client.on) {
        this.clientAt ||= this.now()
        if (this.now() - this.clientAt < CLIENT_LOST * this.pace) return
        for (const t of list.filter((t) => t.status === 'running')) {
          // 重新连接后按会话的实际内容再判断一次
          Object.assign(t.run!, { mark: '', outside: undefined })
          this.pend(t, 'lost', 'Antigravity 客户端已经关闭，执行中断。会话仍然保留，重新打开客户端后可以继续。', { kind: 'fail', text: '客户端已关闭' })
          this.log(`客户端已关闭，任务 ${code(t)} 中断`)
        }
        return
      }
      const states = await client.list()
      for (const t of list) {
        const r = t.run!
        const state = states.get(r.thread!)
        if (!state) {
          if (t.status === 'running' && this.now() - (this.toldAt.get(t.id) ?? r.startedAt) > CLIENT_START * this.pace) {
            r.outside = undefined
            this.pend(t, 'lost', '客户端里已经没有这个会话，可以重新执行。', { kind: 'fail', text: '会话已被删除' })
          }
          continue
        }
        const idle = !state.running && !state.waiting
        if (idle && r.mark === this.markOf(state)) continue
        // 刚转到客户端的会话，只记下现在的状态，不改变任务原来的结果
        if (idle && r.mark === undefined && t.status !== 'running') {
          Object.assign(r, { mark: this.markOf(state), seen: state.steps })
          this.touch(t, true)
          continue
        }
        await this.track(t, r, state, client).catch((e) => this.log(`读取任务 ${code(t)} 的客户端会话失败：${textOf(e)}`))
      }
    } catch (e) {
      this.log('读取客户端会话失败：' + textOf(e))
    } finally {
      this.following = false
    }
  }
  /** 按会话的最新内容更新任务：执行中更新进度，停下后判断结果 */
  private async track(t: Task, r: Run, state: TalkState, client: Client) {
    let track = this.tracks.get(t.id)
    if (!track) this.tracks.set(t.id, (track = new Track()))
    await track.sync(client, r.thread!, state.steps)
    // 读取期间任务可能已经重新执行或被删除
    if (t.run !== r || this.store.tasks.get(t.id) !== t || this.busy.has(t.id)) return
    const steps = track.list.filter((s) => !!s)
    const out = replay(steps.flatMap((s) => (s.update ? [s.update] : [])), r.path)
    const raw = steps.findLast((s) => s.error || s.update)?.error
    const error = raw && signedOut({ message: raw }) ? 'Antigravity 客户端的登录已经失效，请在客户端里重新登录后继续。' : raw
    r.messages = out.messages
    let changed = false
    for (const s of steps.slice(Math.min(r.seen ?? 0, steps.length))) {
      const a = s.update?.sessionUpdate === 'tool_call' && describe(s.update, r.path)
      if (!a) continue
      addActivity(r, a, s.at || this.now())
      if (a.kind === 'edit') this.note(r, s.update)
      if (a.kind === 'edit' || a.kind === 'run') changed = true
    }
    r.seen = steps.length
    if (changed) this.queueFiles(t)
    if (state.running || state.waiting) {
      if (t.status !== 'running') pushFeed(r, { at: this.now(), kind: 'reply', text: '你在客户端会话里继续了任务' })
      Object.assign(r, { outside: true, endedAt: undefined, ask: undefined, mark: undefined, now: this.nowIn(steps, state, r) })
      const moved = t.status !== 'running'
      Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined })
      this.touch(t, !moved)
      return
    }
    const last = steps.at(-1)
    // 消息刚发出去，客户端还没有开始处理
    const told = Math.max(this.toldAt.get(t.id) ?? 0, r.startedAt)
    if (t.status === 'running' && !error && last?.update?.sessionUpdate === 'user_message_chunk' && this.now() - told < CLIENT_START * this.pace) return
    r.mark = this.markOf(state)
    this.settle(t, { last: out.last, ...(error ? { error: { message: error } } : last?.stopped ? { stop: 'cancelled' } : {}) })
    this.log(`任务 ${code(t)} 的客户端会话已停下（${t.reason}）`)
  }
  /** 卡片上显示的当前进度：等用户授权、正在说的话、正在做的操作 */
  private nowIn(steps: Track['list'], state: TalkState, r: Run) {
    const last = steps.findLast((s) => s.update || s.focus)
    if (state.waiting) {
      const s = steps.findLast((x) => x.waiting) ?? last
      const a = s?.update?.sessionUpdate === 'tool_call' && s.update.name !== 'ask_question' && describe(s.update, r.path)
      return a ? `等你授权：${a.target || a.now}` : '等你回答'
    }
    if (last?.focus) return last.focus
    if (last?.update?.sessionUpdate === 'agent_message_chunk') return headline(String(last.update.content.text)) || r.now
    const a = last?.update?.sessionUpdate === 'tool_call' && describe(last.update, r.path)
    return a ? a.now : r.now || '正在思考'
  }

  /* ---------- 在终端里继续的会话 ---------- */
  /** 后台重启后，核对中断时正在进行的任务 */
  private async recover(t: Task, resume: boolean) {
    const r = t.run!
    r.request = undefined
    const talk = r.thread && (await this.read(r).catch(() => undefined))
    if (t.run !== r || this.lives.has(t.id)) return
    if (talk) r.messages = talk.messages
    // 已经报告完成，只是没来得及记录
    if (talk && splitMark(talk.last).done) {
      this.settle(t, { last: talk.last })
      return void this.stamp(t, r)
    }
    this.pend(t, 'lost', '看板的后台中途退出，任务还没有做完。会话仍然保留，可以继续。', { kind: 'fail', text: '执行中断' })
    void this.collect(t)
    void this.stamp(t, r)
    if (resume && r.thread)
      await this.reply(t.id, '刚才的执行被打断了。请先检查已经完成的部分，再接着完成任务。', '自动接着执行').catch((e) => this.log('自动继续失败：' + textOf(e)))
  }
  /** 读取整个会话。agy 会把以前的内容重放一遍 */
  private async read(r: Run) {
    const link = await this.d.connect(this.d.dir)
    try {
      const updates: Any[] = []
      link.listen((n) => void (n.id !== undefined ? link.refuse(n.id) : n.method === 'session/update' && updates.push(n.params?.update ?? {})))
      await link.call('session/load', { sessionId: r.thread, cwd: r.path, mcpServers: [] })
      return replay(updates, r.path)
    } finally {
      void link.close()
    }
  }
  /** 定时检查：用户可能在终端里继续了任务。先看文件时间，有变化才读取会话 */
  async look() {
    if (this.looking || this.store.readOnly) return
    this.looking = true
    try {
      const list = [...this.store.tasks.values()]
        .filter((t) => t.run?.thread && !t.run.client && !t.archivedAt && !this.lives.has(t.id) && !this.busy.has(t.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 60)
      for (const t of list) {
        const r = t.run!
        const s = await this.talks.stamp(r.thread!)
        if (!s || t.run !== r || this.lives.has(t.id) || this.busy.has(t.id)) continue
        if (r.stamp === undefined) {
          r.stamp = s.at
          this.touch(t, true)
        } else if ((s.at > r.stamp || r.outside) && this.now() - (this.peeked.get(t.id) ?? 0) > PEEK_GAP * this.pace) {
          this.peeked.set(t.id, this.now())
          await this.peek(t, r, s).catch((e) => this.log('读取会话失败：' + textOf(e)))
        }
      }
    } finally {
      this.looking = false
    }
  }
  private async peek(t: Task, r: Run, s: { at: number; open: boolean }) {
    const moved = s.at > (r.stamp ?? 0)
    /** 窗口还开着，而且刚刚有新内容 */
    const going = s.open && this.now() - s.at < QUIET * this.pace
    // 没有新内容，也还没到结束的时候
    if (!moved && going) return
    const talk = await this.read(r)
    if (t.run !== r || this.lives.has(t.id) || this.busy.has(t.id)) return
    r.stamp = s.at
    const known = (r.said ??= [])
    const fresh = talk.users.map(brief)
    // 只是打开看了看，没有说新的话
    if (!r.outside && (fresh.length <= known.length || fresh.at(-1) === known.at(-1))) return void this.touch(t, true)
    r.said = fresh
    r.messages = talk.messages
    if (!going) {
      this.settle(t, { last: talk.last })
      return
    }
    if (!r.outside) {
      if (t.status !== 'running') pushFeed(r, { at: this.now(), kind: 'reply', text: '你在终端里继续了会话' })
      Object.assign(r, { outside: true, endedAt: undefined, ask: undefined })
      Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined })
    }
    const last = talk.messages.at(-1)
    r.now = last?.role === 'agent' ? headline(last.text) : '终端里的会话正在处理'
    this.queueFiles(t)
    this.touch(t)
  }

  /**
   * 打开任务的会话。连接过客户端时跳转到客户端左侧栏里的会话，以前的命令行会话先转过去；
   * 只用命令行时在终端窗口里打开。embedded 表示从客户端里的看板打开，不能退回到终端；
   * direct 表示由当前页面自己跳转
   */
  async open(id: string, { embedded = false, direct = false } = {}): Promise<Opened | null> {
    const t = this.need(id)
    if (!t.run?.thread) throw new UserError('任务还没有会话')
    const client = this.clientOr()
    if (client) {
      if (!t.run.client && this.lives.has(id)) throw new UserError('任务正在由看板执行，结束或停止后才能打开会话', 'conflict')
      await this.exclusive(id, () => this.moveToClient(t, t.run!, client)).catch((e) => {
        this.log(`打开任务 ${code(t)} 的会话失败：${textOf(e)}`)
        throw e instanceof UserError ? e : new UserError('打开会话失败：' + textOf(e))
      })
      this.log(`打开任务 ${code(t)} 的客户端会话：${t.run.thread}`)
      return { ...this.jump(t.run.thread, direct), title: this.talkTitle(t) }
    }
    if (embedded) throw new UserError('看板还没有和客户端的会话连接上，请重启 Antigravity 客户端后再试')
    // 看板正在执行时再开一个窗口，两边会互相覆盖
    if (this.lives.has(id)) throw new UserError('任务正在由看板执行。想在终端里继续，请先停止', 'conflict')
    this.log(`正在为任务 ${code(t)} 打开独立会话窗口（会话：${t.run.thread}）`)
    await this.talks.show(t.run.thread, t.run.path).catch((e) => {
      this.log(`打开任务 ${code(t)} 独立会话窗口失败：${textOf(e)}`)
      throw new UserError('打开终端失败：' + textOf(e))
    })
    return null
  }
  private async locate(id: string, file: unknown) {
    const r = this.need(id).run
    if (!r) throw new UserError('任务还没有执行过')
    const root = (await this.git.top(r.path)) ?? r.path
    const full = path.resolve(root, String(file))
    if (!within(full, root)) throw new UserError('文件不在项目里', 'invalid_params')
    if (!(await stat(full).catch(() => null))) throw new UserError('文件已经不存在')
    return full
  }
  /** 返回文件位置，由客户端在旁边打开。direct 为真时改为在文件夹里显示 */
  async file(id: string, file: unknown, direct = false) {
    const full = await this.locate(id, file)
    if (direct) await (this.d.reveal ?? reveal)(full)
    return { path: full, uri: pathToFileURL(full).href }
  }

  /* ---------- 文件变更 ---------- */
  private queueFiles(t: Task) {
    if (this.filing.has(t.id)) return
    this.filing.set(
      t.id,
      setTimeout(() => {
        this.filing.delete(t.id)
        void this.collect(t)
      }, FILES_FOR * this.pace)
    )
  }
  private async collect(t: Task) {
    const r = t.run
    if (!r?.base) return
    const list = await this.git.changes(r.path, r.base)
    if (!list || t.run !== r) return
    const files = this.git.sinceBaseline(list, r.baseline)
    if (JSON.stringify(files) === JSON.stringify(r.files)) return
    r.files = files
    this.touch(t, true)
  }
  tidy(id: string) {
    return this.exclusive(id, async () => {
      const t = this.need(id)
      const r = t.run
      if (!r?.worktree) throw new UserError('这个任务没有独立的工作树', 'conflict')
      if (t.status === 'running' || r.request) throw new UserError('任务正在执行，请先停止', 'conflict')
      // 只删除看板自己建的目录
      if (!within(r.worktree, this.treeRoot)) throw new UserError('这个目录不是任务看板创建的，不能删除')
      if (await stat(r.worktree).catch(() => null))
        await this.git.removeTree(r.worktree).catch((e) => {
          const m = textOf(e)
          throw new UserError(/modified or untracked/i.test(m) ? '工作树里还有没提交的改动，请先提交或处理后再删除' : '删除失败：' + m)
        })
      r.worktree = undefined
      pushFeed(r, { at: this.now(), kind: 'other', text: '删除了工作树', detail: `分支 ${r.branch} 仍然保留` })
      return this.view(this.touch(t))
    })
  }

  /* ---------- 完成、归档与撤销 ---------- */
  private undoable(id: string, change: (t: Task) => void) {
    this.writable()
    const t = this.need(id)
    const before = structuredClone(t)
    change(t)
    this.touch(t)
    for (const [k, u] of this.undos) if (this.now() - u.at > UNDO_FOR) this.undos.delete(k)
    const token = `${id}:${this.now()}:${this.undos.size}`
    this.undos.set(token, { at: this.now(), before })
    return { task: this.view(t), undo: token }
  }
  /** 撤销最近一次可撤销的任务状态变更，若撤销的是归档则按配置同步取消归档会话 */
  undo(token: string) {
    const u = this.undos.get(token)
    this.undos.delete(token)
    if (!u || this.now() - u.at > UNDO_FOR || this.lives.has(u.before.id)) throw new UserError('已经超过可撤销的时间')
    const cur = this.store.tasks.get(u.before.id)
    const unarchiving = !!cur?.archivedAt && !u.before.archivedAt
    this.store.tasks.set(u.before.id, u.before)
    const view = this.view(this.touch(u.before))
    if (unarchiving) {
      this.log(`撤销任务归档：${code(u.before)}`)
      void this.syncTalkArchive(u.before, false)
    }
    return { task: view }
  }
  private idle(id: string) {
    const t = this.need(id)
    if (t.status === 'running' || this.lives.has(id)) throw new UserError('任务正在执行，请先停止或等待结束', 'conflict')
  }
  accept(id: string) {
    this.idle(id)
    return this.undoable(id, (t) => {
      const now = this.now()
      t.run ??= { branch: t.branch, path: t.path, startedAt: now, now: '', calls: [], feed: [], files: [] }
      t.run.endedAt ??= now
      pushFeed(t.run, { at: now, kind: 'done', text: t.run.thread ? '验收通过' : '手动标记完成' })
      Object.assign(t, { status: 'done', reason: undefined, doneAt: now })
    })
  }
  reopen(id: string) {
    this.idle(id)
    return this.undoable(id, (t) => Object.assign(t, { status: 'todo', reason: undefined, doneAt: undefined, run: undefined }))
  }
  /** 归档已完成任务，并在开启同步归档会话时联动归档对应的 Antigravity 会话 */
  archive(id: string) {
    if (this.need(id).status !== 'done') throw new UserError('只有已完成的任务可以归档', 'conflict')
    const res = this.undoable(id, (t) => this.slim(t))
    const t = this.store.tasks.get(id)
    if (t) {
      this.log(`手动归档任务：${code(t)}`)
      void this.syncTalkArchive(t, true)
    }
    return res
  }
  /** 归档时精简记录，控制存储占用 */
  private slim(t: Task) {
    t.archivedAt = this.now()
    const r = t.run
    if (!r) return
    r.messages = r.messages?.slice(-6).map((m) => ({ ...m, text: cut(m.text, 800) }))
    r.baseline = undefined
    r.feed = r.feed.slice(0, 12).map(({ names: _, ...f }) => f)
    r.files = r.files.slice(0, 50)
  }
  /** 恢复已归档任务到看板，并在开启同步归档会话时联动取消归档对应会话 */
  restore(id: string) {
    this.writable()
    const t = this.need(id)
    const days = this.store.settings.autoArchiveDays
    t.archivedAt = undefined
    // 超过期限的任务从恢复时重新计时，否则会立刻被再次归档
    if (days && t.doneAt && this.now() - t.doneAt > days * DAY) t.doneAt = this.now()
    this.log(`恢复归档任务：${code(t)}`)
    const view = this.view(this.touch(t))
    void this.syncTalkArchive(t, false)
    return { task: view }
  }
  /** 按同步归档会话开关记下要归档或取消归档的会话并立即尝试一次，待办随任务保存，后台重启后继续 */
  private async syncTalkArchive(t: Task, archived: boolean) {
    if (!this.store.settings.archiveChatWithTask || !t.run?.thread) {
      if (t.run?.archiving) {
        t.run.archiving = undefined
        this.archiveRetryAt.delete(t.id)
        this.store.put(t)
        this.d.post('task', this.view(t))
      }
      return
    }
    t.run.archiving = { to: archived, since: this.now() }
    this.store.put(t)
    this.d.post('task', this.view(t))
    await this.queueTalkArchive(t.id, true)
  }
  /** 等待当前首次会话归档同步尝试完成或到达短超时，返回任务最新摘要视图 */
  async waitArchiveSync(id: string, timeoutMs = ARCHIVE_SYNC_WAIT): Promise<TaskView> {
    await Promise.race([
      this.archiveJobs.catch(() => {}),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, Math.max(10, timeoutMs * this.pace))
        timer.unref?.()
      })
    ])
    return this.view(this.need(id))
  }
  /** 将任务的会话归档待办排入队列，first 表示首次尝试，失败时记录原因 */
  private queueTalkArchive(id: string, first = false) {
    this.archiveRetryAt.set(id, Infinity)
    this.archiveJobs = this.archiveJobs.then(() => this.applyTalkArchive(id, first)).catch((e) => this.log('同步会话归档异常：' + textOf(e)))
    return this.archiveJobs
  }
  /** 执行任务当前的会话归档待办，失败时保留待办等待重试，完成或放弃后清除并推送最新状态 */
  private async applyTalkArchive(id: string, first: boolean) {
    if (this.closing) return
    const t = this.store.tasks.get(id)
    const thread = t?.run?.thread
    const want = t?.run?.archiving
    if (!t || !thread || !want) return void this.archiveRetryAt.delete(id)
    const inClient = !!t.run?.client
    const what = `任务 ${code(t)} 的会话 ${thread}`
    const verb = want.to ? '归档' : '取消归档'
    const fn = want.to ? this.talks.archive : this.talks.unarchive
    let note: string
    if (!this.store.settings.archiveChatWithTask) note = `「同步归档会话」已关闭，不再${verb}${what}`
    else if (want.to && [...this.store.tasks.values()].some((o) => o.id !== id && !o.archivedAt && o.run?.thread === thread))
      note = `${what}仍被其他未归档任务使用，暂不归档`
    else
      try {
        note = (await (inClient ? this.d.client?.archive(thread, want.to) : fn?.call(this.talks, thread))) ? `已同步${verb}${what}` : `没有找到${what}或可用的会话服务，跳过${verb}`
      } catch (e) {
        const waited = this.now() - want.since
        if (!(e instanceof NoHub) && waited < ARCHIVE_GIVE_UP) {
          if (first) this.log(`${what}暂时无法${verb}，稍后自动重试：${textOf(e)}`)
          this.archiveRetryAt.set(id, this.now() + (waited < 36e5 ? ARCHIVE_RETRY : ARCHIVE_RETRY_SLOW))
          return
        }
        note = `放弃${verb}${what}：${textOf(e)}`
      }
    this.log(note)
    // 执行期间可能已经撤销或再次归档，只清除本次处理的待办
    const cur = this.store.tasks.get(id)
    if (cur?.run?.archiving !== want) return
    cur.run.archiving = undefined
    this.archiveRetryAt.delete(id)
    this.store.put(cur)
    this.d.post('task', this.view(cur))
  }
  /** 重试到期的会话归档待办，force 为真时忽略冷却时间立即抢占重试 */
  retryTalkArchives(force = false) {
    if (this.store.readOnly) return
    const now = this.now()
    for (const t of this.store.tasks.values()) {
      if (!t.run?.archiving) continue
      const retryAt = this.archiveRetryAt.get(t.id) ?? 0
      if (retryAt === Infinity) continue
      if (force || retryAt <= now) void this.queueTalkArchive(t.id)
    }
  }
  /** 删除单个任务并同步清理其独占关联会话，支持任意状态 */
  async delete(id: string): Promise<DeleteResult> {
    this.writable()
    const targetId = String(id ?? '').trim()
    this.need(targetId)
    if (this.busy.has(targetId)) throw new UserError('上一步操作还没有完成，请稍候', 'conflict')
    return this.removeTasks([targetId], true)
  }
  /** 批量删除任务并同步清理独占关联会话，支持所有任务状态 */
  async deleteMany(ids: string[]): Promise<DeleteResult> {
    this.writable()
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? '').trim()).filter(Boolean))]
    if (!uniqueIds.length) throw new UserError('请选择要删除的任务', 'invalid_params')
    return this.removeTasks(uniqueIds, false)
  }
  /** 统一执行任务删除、运行态中止、引用校验与独占会话清理，不触碰项目代码与工作树 */
  private async removeTasks(ids: string[], single: boolean): Promise<DeleteResult> {
    const targets: Task[] = []
    const skipped: DeleteSkipped[] = []
    const lockedIds: string[] = []

    try {
      for (const id of ids) {
        const t = this.store.tasks.get(id)
        if (!t) {
          if (single) throw new UserError('任务已经不存在', 'invalid_params')
          this.log(`批量删除跳过不存在的任务：${id}`)
          continue
        }
        if (this.busy.has(id)) {
          if (single) throw new UserError('上一步操作还没有完成，请稍候', 'conflict')
          skipped.push({ id: t.id, code: code(t), title: t.title, reason: '上一步操作还没有完成，请稍候' })
          this.log(`批量删除跳过操作中的任务：${code(t)}（${t.title}）`)
          continue
        }
        this.busy.add(id)
        lockedIds.push(id)
        targets.push(t)
      }

      if (!targets.length) {
        if (skipped.length) {
          throw new UserError(skipped[0]!.reason, 'conflict')
        }
        this.log('本次删除无有效目标任务，直接返回空结果')
        return { deletedIds: [], skipped: [], deletedSessions: 0, retainedSessions: 0, sessionFailures: [] }
      }

      const deletingIds = new Set(targets.map((t) => t.id))
      const remainingThreads = new Set<string>()
      for (const task of this.store.tasks.values()) {
        if (!deletingIds.has(task.id) && task.run?.thread) remainingThreads.add(task.run.thread)
      }

      const retainedThreads = new Set<string>()
      const ownedThreads = new Map<string, string>()
      const clientThreads = new Set(targets.flatMap((t) => (t.run?.client && t.run.thread ? [t.run.thread] : [])))
      for (const t of targets) {
        const thread = t.run?.thread
        if (!thread) continue
        if (remainingThreads.has(thread)) {
          if (!retainedThreads.has(thread)) {
            retainedThreads.add(thread)
            this.log(`保留共享会话 ${thread}（任务 ${code(t)} 删除后仍被其他任务关联）`)
          }
        } else if (!ownedThreads.has(thread)) {
          ownedThreads.set(thread, code(t))
          this.log(`待清理独占会话 ${thread}（关联任务 ${code(t)}）`)
        }
      }

      for (const [token, item] of this.undos) {
        if (deletingIds.has(item.before.id)) this.undos.delete(token)
      }

      const deletedIds: string[] = []
      const removedImages: string[] = []
      for (const t of targets) {
        const live = this.lives.get(t.id)
        if (live) {
          this.log(`删除进行中任务前中止执行：${code(t)}（${t.title}）`)
          await this.halt(t, live)
        }
        const postTimer = this.posting.get(t.id)
        if (postTimer) {
          clearTimeout(postTimer)
          this.posting.delete(t.id)
        }
        const fileTimer = this.filing.get(t.id)
        if (fileTimer) {
          clearTimeout(fileTimer)
          this.filing.delete(t.id)
        }
        this.archiveRetryAt.delete(t.id)
        this.tracks.delete(t.id)
        this.toldAt.delete(t.id)
        this.store.remove(t.id)
        deletedIds.push(t.id)
        removedImages.push(...this.imagesOf(t))
        this.d.post('removed', { id: t.id })
        this.log(`已删除任务：${code(t)}（${t.title}）`)
      }

      if (removedImages.length) void this.cleanImages([...new Set(removedImages)])

      let deletedSessions = 0
      const sessionFailures: DeleteSessionFailure[] = []
      const missingServiceMsg = '未连接到 Antigravity 会话服务，关联会话未自动删除'

      for (const [sessionId, taskCode] of ownedThreads) {
        if (clientThreads.has(sessionId)) {
          try {
            if (!this.d.client) throw new ClientGone()
            await this.d.client.remove(sessionId)
            // 从命令行转过来的会话，原来的一份也要删除
            if (await this.talks.stamp(sessionId)) await this.talks.delete?.(sessionId)
            deletedSessions++
            this.log(`已删除任务 ${taskCode} 的客户端会话：${sessionId}`)
          } catch (e) {
            this.log(`删除任务 ${taskCode} 的客户端会话 ${sessionId} 失败：${textOf(e)}`)
            sessionFailures.push({ sessionId, taskCode, message: textOf(e) })
          }
          continue
        }
        if (!this.talks.delete) {
          this.log(`未配置会话删除能力，跳过清理任务 ${taskCode} 的关联会话：${sessionId}`)
          sessionFailures.push({ sessionId, taskCode, message: missingServiceMsg })
          continue
        }
        try {
          const ok = await this.talks.delete(sessionId)
          if (ok) {
            deletedSessions++
            this.log(`已同步删除任务 ${taskCode} 的关联会话：${sessionId}`)
          } else {
            this.log(`未检测到 Antigravity 会话服务凭据，未能删除任务 ${taskCode} 的关联会话：${sessionId}`)
            sessionFailures.push({ sessionId, taskCode, message: missingServiceMsg })
          }
        } catch (e) {
          const message = textOf(e)
          this.log(`删除任务 ${taskCode} 的关联会话 ${sessionId} 失败：${message}`)
          sessionFailures.push({ sessionId, taskCode, message })
        }
      }

      const result: DeleteResult = {
        deletedIds,
        skipped,
        deletedSessions,
        retainedSessions: retainedThreads.size,
        sessionFailures
      }
      this.log(
        `任务删除完成：删除 ${deletedIds.length} 个任务，跳过 ${skipped.length} 个，清理会话 ${deletedSessions} 个，保留共享会话 ${retainedThreads.size} 个，会话清理失败 ${sessionFailures.length} 个`
      )
      return result
    } finally {
      for (const id of lockedIds) this.busy.delete(id)
    }
  }
  private imagesOf(t: Partial<Pick<Task, 'images' | 'accept'>>) {
    return [...(t.images ?? []), ...(t.accept ?? []).flatMap((a) => a?.images ?? [])]
  }
  /** 清理没有任务使用的图片。复制出来的任务、可撤销的旧内容和未提交的表单也算在用 */
  async cleanImages(only?: string[]) {
    if (this.store.readOnly || only?.length === 0) return
    const used = new Set([...this.store.tasks.values(), ...[...this.undos.values()].map((u) => u.before)].flatMap((t) => this.imagesOf(t)))
    for (const ui of Object.values(this.ui)) {
      const draft = (ui as { modal?: { init?: Partial<TaskInput> & { line?: Check } } } | null)?.modal?.init
      if (draft) for (const id of this.imagesOf({ images: draft.images, accept: [...(draft.accept ?? []), ...(draft.line ? [draft.line] : [])] })) used.add(id)
    }
    await this.images.clean(used, only).catch((e) => this.log('清理图片失败：' + textOf(e)))
  }
  /** 保存看板设置，支持兼容单传自动归档天数或按字段增量更新归档与新建任务默认配置 */
  saveSettings(input: number | (Partial<Omit<Settings, 'taskDefaults'>> & { taskDefaults?: TaskDefaults | null })): Settings {
    this.writable()
    const patch: Partial<Omit<Settings, 'taskDefaults'>> & { taskDefaults?: TaskDefaults | null } =
      typeof input === 'number' ? { autoArchiveDays: input } : input ?? {}
    const days = patch.autoArchiveDays ?? this.store.settings.autoArchiveDays
    if (![0, 3, 7, 30].includes(days)) throw new UserError('不支持的天数', 'invalid_params')
    const archiveChatWithTask =
      typeof patch.archiveChatWithTask === 'boolean' ? patch.archiveChatWithTask : this.store.settings.archiveChatWithTask
    const hasTaskDefaults = Object.hasOwn(patch, 'taskDefaults')
    const taskDefaults = hasTaskDefaults
      ? patch.taskDefaults === null
        ? undefined
        : normalizeTaskDefaults(patch.taskDefaults)
      : this.store.settings.taskDefaults
    this.store.settings = {
      autoArchiveDays: days,
      archiveChatWithTask,
      ...(taskDefaults ? { taskDefaults } : {})
    }
    this.store.saveMeta()
    this.log(
      `更新看板设置：autoArchiveDays=${days}，archiveChatWithTask=${archiveChatWithTask}，taskDefaults=${JSON.stringify(taskDefaults ?? null)}`
    )
    this.sweep()
    this.postMeta()
    return this.store.settings
  }
  /** 自动归档已到期的已完成任务，并按配置同步归档会话 */
  sweep() {
    const days = this.store.settings.autoArchiveDays
    if (!days || this.store.readOnly) return
    for (const t of this.store.tasks.values()) {
      if (t.status !== 'done' || t.archivedAt || !t.doneAt || this.now() - t.doneAt <= days * DAY) continue
      this.slim(t)
      this.touch(t)
      this.log(`到期自动归档任务：${code(t)}`)
      void this.syncTalkArchive(t, true)
    }
  }
}
