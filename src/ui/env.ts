// 界面运行环境：时间、数据通道，以及按任务查询项目、目录和模型
import type { Access, Folder, Meta, Prefer, Priority, Reason, TaskView, Workspace } from '../shared/types.ts'

export const REASON: Record<Reason, string> = {
  question: '等你确认', permission: '等你授权', review: '交付待验收', paused: '未报告完成', failed: '执行失败', stopped: '已停止', lost: '执行已中断'
}
export interface Api {
  request(name: string, input?: unknown): Promise<any>
  on(event: string, handler: (payload: any) => void): () => void
  /** 看板嵌在 Antigravity 应用里，主题由应用决定 */
  embedded?: boolean
  openLink?: (url: string) => Promise<boolean>
}
/** 演示模式会替换时间并冻结刷新，用于逐屏比对 */
export const env = { now: () => Date.now(), frozen: false }

/** recent 是最近用过的项目编号，folders 是最近在 agy 里用过的文件夹 */
export const db: Meta & { prefer: Prefer; recent: string[]; folders: Folder[] } = {
  projects: [],
  workspaces: [],
  agy: { ready: true, models: [] },
  settings: { autoArchiveDays: 7, archiveChatWithTask: true },
  prefer: {},
  recent: [],
  folders: []
}

/** 任务的会话在 Antigravity 客户端里进行，授权、停止和回复都在会话里完成 */
export const inClient = (t: TaskView) => !!t.run?.client
/** 待处理的原因。客户端会话停下后由用户自己看内容判断，不猜测含义 */
export const reasonOf = (t: TaskView) =>
  inClient(t) && ['question', 'paused', 'review'].includes(t.reason ?? 'review') ? '会话已停下' : REASON[t.reason ?? 'review']

export const projectName = (t: TaskView) => db.projects.find((p) => p.id === t.projectId)?.name ?? t.projectName
export const wsOf = (t: TaskView) => db.workspaces.find((w) => w.id === t.workspaceId)
export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
/** 显示分支名，不是 Git 仓库时显示目录名 */
export const placeOf = (t: TaskView) => t.branch || wsOf(t)?.name || baseName(t.path)
/** 项目的默认目录：优先上次用过的 */
export const wsIn = (projectId: string) => {
  const list = db.workspaces.filter((w) => w.projectId === projectId)
  return (list.find((w) => w.id === db.prefer.workspaceId) ?? list[0])?.id ?? ''
}
export const wsLabel = (w: Workspace) => (w.branch ? `${w.name} · ${w.branch}` : w.name)
export const defaultProject = () => db.workspaces.find((w) => w.id === db.prefer.workspaceId)?.projectId ?? db.projects[0]?.id ?? ''

/** agy 里用过、还没有加到看板的文件夹 */
export const otherFolders = () => db.folders.filter((f) => !db.workspaces.some((w) => w.path.toLowerCase() === f.path.toLowerCase()))

/* ---------- 模型与权限 ---------- */
const EFFORT: Record<string, string> = { none: '无', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高', ultra: '极高' }
export const effortName = (id: string) => EFFORT[id] ?? id
export const modelOf = (id?: string) => db.agy.models.find((m) => m.id === id)
/** agy 设置里的默认模型能不能在看板里用：账号支持，并且属于 Gemini 系列 */
export const defaultWorks = () => !db.agy.model || !db.agy.models.length || !!modelOf(db.agy.model)
const PRIORITY_LABEL: Record<Priority, string> = { urgent: '紧急', high: '高', normal: '普通', low: '低' }
/** 生成 Agy 看板初始的新建任务默认配置 */
export const initialTaskDefaults = (): { model?: string; effort?: string; access: Access; priority: Priority } => ({
  model: undefined,
  effort: undefined,
  access: 'full',
  priority: 'normal'
})
/** 解析当前生效的默认模型与推理强度：优先用户已保存的默认设置，默认模型不可用时选首个可用模型 */
export const defaultModel = (): { model?: string; effort?: string } => {
  const cfg = db.settings.taskDefaults
  const savedModel = cfg?.model && modelOf(cfg.model) ? cfg.model : undefined
  const m = savedModel ? modelOf(savedModel) : defaultWorks() ? modelOf(db.agy.model) : db.agy.models[0]
  const resolvedModel = savedModel ?? (defaultWorks() || !m ? undefined : m.id)
  const validEffort = cfg?.effort && (!m?.efforts.length || m.efforts.includes(cfg.effort)) ? cfg.effort : undefined
  return { model: resolvedModel, effort: validEffort }
}
/** 解析当前生效的默认执行权限 */
export const defaultAccess = (): Access => {
  const saved = db.settings.taskDefaults?.access
  if (!saved) return 'full'
  if (saved === 'auto' && !db.agy.auto) return 'full'
  return saved
}
/** 解析当前生效的默认优先级 */
export const defaultPriority = (): Priority => db.settings.taskDefaults?.priority ?? 'normal'
/** 生成顶栏默认设置按钮悬停展示的当前配置摘要 */
export const defaultsSummary = (): string => {
  const { model, effort } = defaultModel()
  const modelText = model ? (modelOf(model)?.name ?? model) : '默认模型'
  const effortText = effort ? effortName(effort) : '跟随模型默认'
  const accessText = ACCESS[defaultAccess()].name
  const priorityText = PRIORITY_LABEL[defaultPriority()]
  return [modelText, effortText, accessText, priorityText].join(' · ')
}
export const modelLabel = (t: { model?: string; effort?: string }) => {
  const id = t.model ?? db.agy.model
  const name = id ? (modelOf(id)?.name ?? id) : '默认模型'
  return t.effort ? `${name} · ${effortName(t.effort)}` : name
}
export const ACCESS: Record<Access, { name: string; icon: string; note: string }> = {
  ask: { name: '逐项确认', icon: 'hand', note: '运行命令前先来问你；改文件问不问，按 agy 的权限设置' },
  edit: { name: '自动改文件', icon: 'pencil', note: '项目内的文件直接修改，运行命令前问你' },
  auto: { name: '自动执行', icon: 'shield-check', note: '能撤销的操作直接执行，有风险的才问你' },
  full: { name: '完全放行', icon: 'shield-alert', note: '任何操作都不再询问' }
}
/** 「自动执行」要看账号和系统支不支持。已经选了的任务仍然显示 */
export const accessIds = (cur?: Access) => (Object.keys(ACCESS) as Access[]).filter((id) => id !== 'auto' || db.agy.auto || cur === 'auto')
