// 界面与后台共用的数据类型

export type Status = 'todo' | 'running' | 'pending' | 'done'
export type Priority = 'urgent' | 'high' | 'normal' | 'low'
/** 待处理的原因 */
export type Reason = 'question' | 'permission' | 'review' | 'paused' | 'failed' | 'stopped' | 'lost'
export type FeedKind = 'start' | 'read' | 'search' | 'edit' | 'run' | 'web' | 'ask' | 'reply' | 'done' | 'stop' | 'fail' | 'other'
/** 执行权限：逐项确认、自动改文件、自动执行、完全放行 */
export type Access = 'ask' | 'edit' | 'auto' | 'full'

/** images 是图片编号，文件由后台保存 */
export interface Check { text: string; done: boolean; images?: string[] }
export interface FeedItem { at: number; kind: FeedKind; text: string; detail?: string; names?: string[]; n?: number }
/** 会话里的一条内容。连续的同类操作合并成一条 tool */
export interface Msg { role: 'user' | 'agent' | 'tool' | 'error'; text: string; kind?: FeedKind; n?: number }
/** 非 Git 目录没有行数，add、del 为 -1 */
export interface FileChange { path: string; add: number; del: number }

export interface Question { id: string; title: string; text: string; options: { name: string; note?: string }[] }
/** agy 暂停下来等待答复的请求，可以直接在看板里处理 */
export interface Request {
  id: string
  kind: 'command' | 'file' | 'access' | 'question' | 'other'
  /** 要执行的命令、要写入的目录或申请的权限 */
  what?: string
  cwd?: string
  why?: string
  /** agy 提供的「以后都允许」，内容是它的原始说明 */
  always?: string
  questions?: Question[]
}
export type Decision = 'allow' | 'always' | 'deny'

export interface Run {
  thread?: string
  /** 会话在 Antigravity 客户端里，可以从左侧栏打开 */
  client?: boolean
  /** 客户端会话里已经计入动态的步骤数 */
  seen?: number
  /** 最近一次处理过的客户端会话状态，没有变化时不重复判断结果 */
  mark?: string
  branch: string
  path: string
  /** 看板为这次执行新建的工作树目录 */
  worktree?: string
  startedAt: number
  endedAt?: number
  now: string
  /** [分钟序号, 工具调用次数]，只保留最近 12 分钟 */
  calls: [number, number][]
  feed: FeedItem[]
  files: FileChange[]
  base?: string
  baseline?: Record<string, string>
  ask?: string
  request?: Request
  /** agy 已经报告过完成，之后的补充对话不再要求标记 */
  reported?: boolean
  result?: string
  messages?: Msg[]
  /** 这一轮在终端或客户端会话里进行，不由看板控制 */
  outside?: boolean
  /** 会话里已知的用户发言（只留开头），用来发现在终端里新说的话 */
  said?: string[]
  /** 会话最近一次写入的时间 */
  stamp?: number
  /** 停止时 agy 还没有看到的补充要求，下次继续时一并发送 */
  unsent?: string[]
  /** 尚未完成的会话归档（true）或取消归档（false），失败时由后台重试 */
  archiving?: { to: boolean; since: number }
}

export interface Task {
  id: string
  no: number
  title: string
  desc: string
  images?: string[]
  accept: Check[]
  projectId: string
  projectName: string
  workspaceId: string
  branch: string
  path: string
  /** 不填时使用 agy 设置里的默认模型 */
  model?: string
  effort?: string
  access: Access
  priority: Priority
  worktree: boolean
  start?: string
  due?: string
  status: Status
  reason?: Reason
  createdAt: number
  updatedAt: number
  doneAt?: number
  archivedAt?: number
  run?: Run
}

/** 列表用的摘要，不含动态、文件和会话内容 */
export interface TaskView extends Omit<Task, 'run'> {
  run?: Pick<Run, 'startedAt' | 'endedAt' | 'now' | 'calls' | 'ask' | 'request' | 'thread' | 'worktree' | 'outside' | 'client' | 'archiving'>
}
export interface TaskDetail {
  id: string
  feed: FeedItem[]
  files: FileChange[]
  messages: Msg[]
  result?: string
}

/** dir 是项目所在文件夹的名称，path 是完整位置 */
export interface Project { id: string; name: string; git: boolean; dir?: string; path?: string }
/** 添加项目时看到的文件夹 */
export interface Folder { name: string; path: string; git: boolean; at?: number; added?: boolean }
export interface FolderList { path: string; parent?: string; git?: boolean; added?: boolean; list: Folder[] }
/** 项目目录或已有的工作树，id 就是目录 */
export interface Workspace { id: string; projectId: string; name: string; branch: string; path: string }
export interface Model { id: string; name: string; note?: string; efforts: string[]; effort: string }
export interface Agy {
  ready: boolean
  version?: string
  /** 不能执行的原因：没有找到程序、没有登录、版本过低 */
  problem?: string
  /** 在终端运行它可以解决问题 */
  fix?: string
  models: Model[]
  /** 当前账号和系统能不能用「自动执行」 */
  auto?: boolean
  /** agy 设置里的默认模型和推理强度。模型不在 models 里说明当前账号用不了 */
  model?: string
  effort?: string
}
/** 新建任务的默认配置：模型、推理强度、执行权限与优先级 */
export interface TaskDefaults {
  model?: string
  effort?: string
  access?: Access
  priority?: Priority
}
/** 看板全局设置，含归档策略与新建任务默认配置 */
export interface Settings {
  autoArchiveDays: number
  /** 归档任务时自动归档对应会话，恢复任务时同步取消归档 */
  archiveChatWithTask: boolean
  /** 新建任务、提示词建单与会话建单的默认配置 */
  taskDefaults?: TaskDefaults
}

export interface Meta {
  projects: Project[]
  workspaces: Workspace[]
  agy: Agy
  settings: Settings
  /** 会话都在 Antigravity 客户端里进行。off 表示以前连接过，但客户端现在没有打开 */
  client?: 'on' | 'off'
}
/** 打开会话的结果 */
export interface Opened {
  /** 会话编号，由客户端里的看板页面跳转 */
  conversation?: string
  /** 左侧栏里的会话名称 */
  title?: string
  /** 已经交给客户端里的看板页面跳转 */
  sent?: boolean
}
export interface Prefer { workspaceId?: string; model?: string; effort?: string; access?: Access; worktree?: boolean }
export interface Snapshot extends Meta {
  /** 独立建单会话中等待授权或答复的请求，不计入任务列表 */
  promptRequests?: TaskView[]
  tasks: TaskView[]
  /** 新建任务的默认值，沿用最近一次的选择 */
  prefer: Prefer
  ui: unknown
  readOnly?: boolean
  /** 之后用它获取增量变化 */
  seq: number
}
export type Change = ['promptRequests', TaskView[]] | ['task', TaskView] | ['removed', { id: string }] | ['meta', Meta] | ['notice', string] | ['jump', { conversation: string; at: number }] | ['update', UpdateState]
/** reset 为真时界面需要重新读取全部数据 */
export interface Changes { seq: number; list: Change[]; reset?: boolean }

export interface TaskInput {
  id?: string
  title: string
  desc: string
  images?: string[]
  accept: Check[]
  projectId: string
  workspaceId: string
  model?: string
  effort?: string
  access: Access
  priority: Priority
  worktree: boolean
  start?: string | null
  due?: string | null
  run?: boolean
  /** 绑定已有 agy 会话编号，创建任务后直接追踪该会话而不发送新消息 */
  sessionId?: string
}

/** 批量删除时被跳过的任务信息 */
export interface DeleteSkipped { id: string; code: string; title: string; reason: string }
/** 删除任务时关联会话未自动清理的失败明细 */
export interface DeleteSessionFailure { sessionId: string; taskCode: string; message: string }
/** 单个或批量删除任务的汇总结果 */
export interface DeleteResult {
  deletedIds: string[]
  skipped: DeleteSkipped[]
  deletedSessions: number
  retainedSessions: number
  sessionFailures: DeleteSessionFailure[]
}

/** 自动更新状态机阶段 */
export type UpdatePhase = 'idle' | 'checking' | 'latest' | 'available' | 'updating' | 'done' | 'approval' | 'dirty' | 'error'

/** 安装更新时的实时子阶段 */
export type UpdateStage = 'downloading' | 'verifying' | 'installing'

/** 远端发行版本元数据 */
export interface UpdateRelease {
  version: string
  assetName: string
  downloadUrl: string
  sha256: string
  size: number
  releaseUrl: string
  notes: string
  publishedAt?: string
  minHostVersion?: string
}

/** 推送给前端的自动更新完整状态 */
export interface UpdateState {
  phase: UpdatePhase
  currentVersion: string
  installedVersion?: string
  available: boolean
  latest?: UpdateRelease
  stage?: UpdateStage
  progress?: number
  lastCheckedAt?: number
  runningCount?: number
  approvalCommand?: string
  errorTitle?: string
  errorMessage?: string
  deferred?: boolean
  dismissedVersion?: string
}
