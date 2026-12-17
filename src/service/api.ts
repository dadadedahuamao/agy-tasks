// 界面和 agy 可以调用的全部方法，以及推送给界面的变化
import path from 'node:path'
import type { PromptInput } from '../shared/prompt.ts'
import type { Access, Change, Changes, Priority, Status, Task, TaskDefaults, TaskInput } from '../shared/types.ts'
import { code, findProjects } from '../shared/util.ts'
import type { ImagePart } from './images.ts'
import { type Service, UserError } from './service.ts'
import type { Updater } from './updater.ts'

type Params = Record<string, any>
export type Api = (method: string, params: Params) => Promise<unknown>

/** 保留最近的变化，界面用序号取之后的部分 */
export class Feed {
  private list: { seq: number; change: Change }[] = []
  // 用时间作起点，后台重启后旧序号一定对不上，界面会重新读取
  private seq = Date.now() * 1000
  push(...change: Change) {
    this.list.push({ seq: ++this.seq, change })
    if (this.list.length > 400) this.list.splice(0, 200)
  }
  get last() {
    return this.seq
  }
  since(n: unknown): Changes {
    const from = Number(n)
    const first = this.list[0]?.seq ?? this.seq + 1
    if (!(from <= this.seq) || from < first - 1) return { seq: this.seq, list: [], reset: true }
    const out: Change[] = []
    const seen = new Set<string>()
    // 同一任务只取最新的一次
    for (const { seq, change } of [...this.list].reverse()) {
      if (seq <= from) break
      const key = change[0] === 'task' || change[0] === 'removed' ? change[1].id : change[0] === 'meta' ? 'meta' : change[0] === 'update' ? 'update' : String(seq)
      if (!seen.has(key)) out.unshift(change)
      seen.add(key)
    }
    return { seq: this.seq, list: out }
  }
}

/** 客户端整页、客户端侧边和浏览器网页各自记住自己的视图 */
const where = (p: Params) => (['page', 'side', 'web'].includes(p?.where) ? (p.where as string) : 'page')

export function makeApi(s: Service, feed: Feed, saveUi: (ui: unknown) => void = () => {}, updater?: Updater): Api {
  const table: Record<string, (p: Params) => unknown> = {
    snapshot: async (p) => {
      // 先取序号，读取期间的变化会再推送一次
      const seq = feed.last
      return { ...(await s.snapshot(where(p))), seq }
    },
    events: (p) => feed.since(p.since),
    refresh: async () => {
      await s.refresh(true)
      return s.meta()
    },
    detail: (p) => s.detail(p.id),
    'ui.save': (p) => {
      const { where: _, ...ui } = p
      s.ui = { ...s.ui, [where(p)]: ui }
      saveUi(s.ui)
      return null
    },
    'settings.save': (p) =>
      s.saveSettings({
        ...(typeof p.autoArchiveDays === 'number' ? { autoArchiveDays: p.autoArchiveDays } : {}),
        ...(typeof p.archiveChatWithTask === 'boolean' ? { archiveChatWithTask: p.archiveChatWithTask } : {}),
        ...(Object.hasOwn(p, 'taskDefaults') ? { taskDefaults: p.taskDefaults } : {})
      }),
    // 使用与会话工具相同的模型与权限解析，刷新后再校验所选工作区
    'prompt.start': async (p) => {
      await s.refresh()
      const defaults = s.store.settings.taskDefaults
      return s.startPrompt(p as PromptInput, { ...modelFor(s, defaults, {}), access: accessFor(s, defaults) }, !!p.direct)
    },
    'task.save': async ({ where: at, ...p }) => {
      const r = await s.save(p as TaskInput)
      // 保存后页面可能马上关闭，来不及报告弹窗已经收起。不清掉的话，再打开时会把同一个任务又填一遍
      const ui = s.ui[where({ where: at })] as { modal?: unknown } | undefined
      if (ui?.modal) {
        ui.modal = null
        saveUi(s.ui)
      }
      return r
    },
    'task.patch': (p) => s.patch(p.id, p),
    'task.run': (p) => s.run(p.id, p.mode === 'new' ? 'new' : 'here'),
    'task.stop': (p) => s.stop(p.id),
    'task.reply': (p) => s.reply(p.id, p.text),
    'task.decide': (p) => s.decide(p.id, p.request, p.decision),
    'task.answer': (p) => s.answer(p.id, p.request, p.answers),
    'task.open': (p) => s.open(p.id, { embedded: !!p.embedded, direct: !!p.direct }),
    'task.tidy': (p) => s.tidy(p.id),
    'task.accept': (p) => s.accept(p.id),
    'task.reopen': (p) => s.reopen(p.id),
    'task.archive': async (p) => {
      const res = s.archive(p.id)
      return { ...res, task: await s.waitArchiveSync(p.id) }
    },
    'task.restore': async (p) => {
      s.restore(p.id)
      return { task: await s.waitArchiveSync(p.id) }
    },
    'task.delete': (p) => s.delete(p.id),
    'task.deleteMany': (p) => s.deleteMany(Array.isArray(p.ids) ? p.ids : []),
    'task.undo': async (p) => {
      const res = s.undo(p.token)
      return { task: await s.waitArchiveSync(res.task.id) }
    },
    'image.put': (p) => s.images.put(p as ImagePart),
    'image.thumb': (p) => s.images.thumb(p.id),
    'image.read': (p) => s.images.read(p.id, Number(p.i) || 0),
    'file.open': (p) => s.file(p.id, p.path, !!p.direct),
    'folder.recent': () => s.recent(),
    'folder.list': (p) => s.folders(p.path),
    'project.add': (p) => s.addProject(p.path),
    'project.remove': (p) => s.dropProject(p.id),
    'update.status': () => updater?.status() ?? { phase: 'idle', currentVersion: typeof APP_VERSION === 'string' ? APP_VERSION : '1.1.0', available: false },
    'update.check': (p) => updater?.check({ force: !!p.force, silent: !!p.silent }) ?? { phase: 'idle', currentVersion: typeof APP_VERSION === 'string' ? APP_VERSION : '1.1.0', available: false },
    'update.install': () => updater?.install() ?? { phase: 'idle', currentVersion: typeof APP_VERSION === 'string' ? APP_VERSION : '1.1.0', available: false },
    'update.dismiss': (p) => updater?.dismiss(typeof p.version === 'string' ? p.version : undefined) ?? { phase: 'idle', currentVersion: typeof APP_VERSION === 'string' ? APP_VERSION : '1.1.0', available: false },
    'tool.create': (p) => create(s, p),
    'tool.list': (p) => list(s, p)
  }
  return async (method, params) => {
    const fn = Object.hasOwn(table, method) ? table[method] : undefined
    if (!fn) throw new UserError(`不支持的操作 ${method}`, 'invalid_params')
    return fn(params ?? {})
  }
}

/* ---------- 供 agy 在对话里使用 ---------- */
const STATUS: Record<Status, string> = { todo: '未开始', running: '进行中', pending: '待处理', done: '已完成' }
const line = (t: Task) => ({ code: code(t), title: t.title, project: t.projectName, status: STATUS[t.status], priority: t.priority, due: t.due, waiting_for: t.status === 'pending' ? t.run?.ask?.slice(0, 300) : undefined })

const PRIORITIES = new Set<Priority>(['urgent', 'high', 'normal', 'low'])
const ACCESS_SET = new Set<Access>(['ask', 'edit', 'auto', 'full'])

/** 按显式传参与新建任务默认设置解析本次建单使用的模型与推理强度 */
function modelFor(s: Service, defaults: TaskDefaults | undefined, requested: { model?: string; effort?: string }) {
  const { models, model: agyDefault } = s.agy
  const findModel = (val?: string) => {
    const q = val?.trim()
    if (!q) return undefined
    return models.find((m) => m.id === q || m.name.toLowerCase() === q.toLowerCase())
  }
  const has = (id?: string) => models.some((m) => m.id === id)
  const reqModel = findModel(requested.model)
  const defModel = defaults?.model && has(defaults.model) ? defaults.model : undefined
  let model: string | undefined
  if (reqModel) model = reqModel.id
  else if (defModel) model = defModel
  else if (!models.length || !agyDefault || has(agyDefault)) model = undefined
  else model = models[0]!.id

  const targetObj = findModel(model ?? agyDefault)
  const validEffort = (val?: string) => {
    const q = val?.trim()
    if (!q) return undefined
    if (!targetObj?.efforts.length || targetObj.efforts.includes(q)) return q
    return undefined
  }
  const effort = validEffort(requested.effort) ?? (reqModel && reqModel.id !== defModel ? undefined : validEffort(defaults?.effort))
  return { model, effort }
}

/** 解析本次建单的执行权限，优先显式传参，否则使用默认设置（未配置或在账号不支持 auto 时回退完全放行） */
function accessFor(s: Service, defaults: TaskDefaults | undefined, requested?: string): Access {
  const pick = (val?: string): Access | undefined => {
    if (!val || !ACCESS_SET.has(val as Access)) return undefined
    const a = val as Access
    if (a === 'auto' && !s.agy.auto) return undefined
    return a
  }
  return pick(requested?.trim()) ?? pick(defaults?.access) ?? 'full'
}

/** 供会话工具调用创建任务，支持路径、项目名及当前会话项目占位回退，未指定项自动应用默认设置 */
async function create(s: Service, p: Params) {
  await s.refresh()
  const rawWant = String(p.project ?? '').trim()
  const want = rawWant === '当前会话项目' || rawWant.toLowerCase() === 'current' ? '' : rawWant
  const flat = (x: string) => x.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()
  const snap = await s.snapshot()
  const last = snap.prefer
  const defaults = snap.settings.taskDefaults
  // 目录取最长的匹配，子目录也能找到所在项目
  const byPath = s.workspaces.filter((w) => want && (flat(want) + '/').startsWith(flat(w.path) + '/')).sort((a, b) => b.path.length - a.path.length)[0]
  const named = want && !byPath ? findProjects(s.projects, want) : []
  const exact = named.filter((x) => x.name.toLowerCase() === want.toLowerCase())
  const pick = exact.length === 1 ? exact[0] : named.length === 1 ? named[0] : undefined
  if (want && !byPath && !named.length && path.isAbsolute(want)) {
    const { id } = await s.addProject(want)
    return create(s, { ...p, project: id })
  }
  const w = byPath ?? (pick && s.workspaces.find((x) => x.projectId === pick.id)) ?? (want ? undefined : s.workspaces.find((x) => x.id === last.workspaceId) ?? s.workspaces[0])
  if (!w) throw new UserError(`请指定项目。可选：${(named.length ? named : s.projects).slice(0, 30).map((x) => x.name).join('、') || '还没有项目，请先在看板里添加'}`, 'invalid_params')
  const rawPriority = typeof p.priority === 'string' ? (p.priority as Priority) : undefined
  const priority: Priority = rawPriority && PRIORITIES.has(rawPriority) ? rawPriority : defaults?.priority ?? 'normal'
  const chosenModel = modelFor(s, defaults, {
    model: typeof p.model === 'string' ? p.model : undefined,
    effort: typeof p.effort === 'string' ? p.effort : undefined
  })
  const access = accessFor(s, defaults, typeof p.access === 'string' ? p.access : undefined)
  const rawSessionId =
    typeof p.sessionId === 'string' && p.sessionId.trim()
      ? p.sessionId.trim()
      : typeof p.conversationId === 'string' && p.conversationId.trim()
        ? p.conversationId.trim()
        : ''
  const r = await s.save({
    title: p.title, desc: p.description ?? '', accept: (Array.isArray(p.acceptance) ? p.acceptance : []).map((text: unknown) => ({ text: String(text), done: false })),
    projectId: w.projectId, workspaceId: w.id, ...chosenModel, access, priority,
    worktree: !!p.worktree, start: p.start, due: p.due, run: rawSessionId ? false : !!p.run,
    ...(rawSessionId ? { sessionId: rawSessionId } : {})
  })
  const created = s.store.tasks.get(r.task.id)!
  console.info(
    `agy-tasks tool.create 已建单：${code(created)} ${created.title}（${created.projectName}，model=${created.model ?? 'default'}，effort=${created.effort ?? 'default'}，access=${created.access}，priority=${created.priority}，run=${!rawSessionId && !!p.run}${rawSessionId ? `，sessionId=${created.run?.thread ?? rawSessionId}` : ''}）`
  )
  return { ...line(created), ...(rawSessionId ? { sessionId: created.run?.thread ?? rawSessionId } : {}), error: r.error }
}
function list(s: Service, p: Params) {
  const all = [...s.store.tasks.values()].filter((t) => !t.archivedAt && (!p.status || t.status === p.status)).sort((a, b) => b.updatedAt - a.updatedAt)
  return { total: all.length, tasks: all.slice(0, 50).map(line) }
}
