import { Help, UpdateToast } from './help.tsx'
import type { PromptInput } from '../shared/prompt.ts'
import { clearSentPrompt, PromptModal } from './prompt.tsx'
// 应用根组件：载入数据、接收推送、执行操作、保存界面状态
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Decision, DeleteResult, Folder, Meta, Opened, Settings, Snapshot, Status, Task, TaskDefaults, TaskInput, TaskView, UpdateState } from '../shared/types.ts'
import { UPDATE_INITIAL_DELAY_MS, UPDATE_POLL_TICK_MS } from '../shared/update.ts'
import { code, dayKey, monday, recentProjects } from '../shared/util.ts'

declare const APP_VERSION: string
import { type Anchor, Icon, MI, Pop, rectOf, surfaceOpen, TriCheck } from './base.tsx'
import { Answer, Archive, useDetail } from './drawer.tsx'
import { type Api, db, defaultsSummary, env } from './env.ts'
import { bindImages, upload } from './images.tsx'
import { ChatModal, Confirm, CONFIRM, type ConfirmType, DefaultsModal, DeleteConfirm, type Draft, Policy, Reject, RunModal, TaskForm } from './forms.tsx'
import { FolderPicker } from './folders.tsx'
import { FilterPop, PrioPop, QuickPop, TaskMenu } from './menus.tsx'
import { type BatchSelect, Board, EMPTY, type Filter, List, matches, Timeline } from './views.tsx'

export type ModalState =
  | { type: 'new'; init?: Partial<Draft>; schedule?: boolean; browse?: boolean }
  | { type: 'edit'; id: string; init?: Partial<Draft> }
  | { type: 'reject'; id: string; text?: string }
  | { type: 'run' | 'chat' | ConfirmType; id: string }
  | { type: 'deleteMany'; ids: string[] }
  | { type: 'policy' | 'about' | 'feedback' | 'folder' | 'prompt' | 'defaults' }
export interface PopState {
  type: 'filter' | 'quick' | 'menu' | 'priority' | 'help' | 'more' | 'create'
  anchor: Anchor
  id?: string
  inDrawer?: boolean
}
interface Toast {
  text: string
  undo?: string
  bad?: boolean
  k: number
}
export interface Actions {
  busy: boolean
  filtered: boolean
  open(id: string): void
  close(): void
  modal(m: ModalState): void
  closeModal(): void
  pop(p: PopState): void
  closePop(): void
  menu(id: string, anchor: Anchor, inDrawer?: boolean): void
  drag(t: TaskView | null): void
  canDrop(t: TaskView, s: Status): boolean
  drop(t: TaskView, s: Status): void
  draft(v: unknown): void
  /** 提示一条问题，不影响当前操作 */
  warn(text: string): void
  patch(t: TaskView, p: Partial<Pick<Task, 'priority' | 'accept'>>): void
  save(v: TaskInput): void
  run(t: TaskView, mode: 'here' | 'new'): void
  accept(t: TaskView): void
  reopen(t: TaskView): void
  confirm(t: TaskView): void
  resume(t: TaskView): void
  reply(t: TaskView, text: string, msg?: string): void
  /** 在内嵌会话弹窗中发送消息，返回是否发送成功 */
  send(t: TaskView, text: string): Promise<boolean>
  /** 处理 agy 的授权请求 */
  decide(t: TaskView, request: string, decision: Decision): void
  /** 回答 agy 的提问 */
  answer(t: TaskView, request: string, answers: Record<string, string>): void
  /** 打开会话：连接过客户端时跳转到左侧栏里的会话，只用命令行时在看板里显示 */
  talk(t: TaskView): void
  /** 在终端窗口里打开 agy 的这次会话，只用命令行时提供 */
  thread(t: TaskView): void
  /** 用默认程序打开任务改动过的文件 */
  file(t: TaskView, path: string): void
  /** 把文件夹加到看板，返回它的项目编号。没有成功时为空 */
  addFolder(f: Folder): Promise<string | undefined>
  addProject(f: Folder): void
  dropProject(id: string): void
  theme(v: Theme): void
  sure(type: ConfirmType, t: TaskView): void
  /** 执行单个或批量删除任务并反馈关联会话清理结果 */
  remove(ids: string[], batch?: boolean): void
  /** 保存归档设置，支持部分字段增量更新 */
  policy(settings: Partial<Settings>, opts?: { close?: boolean; toast?: string }): void
  /** 保存新建任务默认设置并持久化到后台 */
  saveDefaults(taskDefaults: TaskDefaults | null): void
}
export type View = 'board' | 'list' | 'timeline'
export type Theme = 'auto' | 'light' | 'dark'
/** 交给后台暂存的界面状态，重新打开看板时还原 */
interface UiState {
  view: View
  f: Filter
  drawer: 'archive' | null
  modal: ModalState | null
  theme: Theme
}
/** 演示模式用来直接定位到某个界面 */
export interface Stage {
  x: Actions
  root: HTMLElement
  setView(v: View): void
  setF(p: Partial<Filter>): void
  setDrawer(id: 'archive' | null): void
  setModal(m: ModalState | null): void
  setPop(p: PopState | null): void
}
const VIEWS: [View, string, string][] = [['board', 'columns-3', '看板'], ['list', 'list', '列表'], ['timeline', 'gantt-chart', '时间线']]

const Illustration = () => (
  <svg width="176" height="108" viewBox="0 0 176 108" fill="none" aria-hidden="true">
    <rect x="10" y="22" width="60" height="72" rx="11" fill="var(--idle-soft)" />
    <rect x="106" y="22" width="60" height="72" rx="11" fill="var(--idle-soft)" />
    <rect x="18" y="32" width="44" height="22" rx="6" fill="var(--surface)" stroke="var(--line-2)" />
    <rect x="25" y="40" width="24" height="5" rx="2.5" fill="var(--ink-4)" />
    <rect x="114" y="32" width="44" height="22" rx="6" fill="var(--surface)" stroke="var(--line-2)" />
    <circle cx="123" cy="43" r="4" fill="var(--done-dot)" />
    <rect x="131" y="40.5" width="20" height="5" rx="2.5" fill="var(--ink-4)" />
    <g transform="rotate(-5 88 46)">
      <rect x="56" y="30" width="64" height="34" rx="9" fill="var(--raised)" stroke="var(--line-2)" />
      <rect x="66" y="39" width="34" height="5.5" rx="2.75" fill="var(--ink)" />
      <circle cx="69" cy="53" r="3" fill="var(--run)" />
      <rect x="76" y="50.5" width="26" height="5" rx="2.5" fill="var(--run-line)" />
    </g>
  </svg>
)
/** 不能执行时说明原因，需要在终端里处理的给出命令 */
const Trouble = ({ busy, onCheck }: { busy: boolean; onCheck: () => void }) => {
  const [copied, setCopied] = useState(false)
  const { problem, fix } = db.agy
  return (
    <div class="warn bad strip" role="status">
      <Icon n="circle-alert" s />
      <span class="grow">
        {problem}
        {fix && <code>{fix}</code>}
      </span>
      {fix && (
        <button class="btn sm" onClick={() => void navigator.clipboard.writeText(fix).then(() => setCopied(true), () => {})}>
          {copied ? '已复制' : '复制命令'}
        </button>
      )}
      <button class="btn sm" disabled={busy} onClick={onCheck}>
        重新检查
      </button>
    </div>
  )
}
const messageOf = (e: unknown) => {
  const { code: c, message } = (e ?? {}) as { code?: string; message?: string }
  if (c === 'timeout') return '操作超时，请稍后查看任务状态'
  if (c === 'unavailable') return '任务看板的后台没有响应'
  return message || '操作没有成功'
}

export function App({ api, stage }: { api: Api; stage?: (s: Stage) => void }) {
  bindImages(api)
  const [phase, setPhase] = useState<'loading' | 'slow' | 'ready' | 'broken'>('loading')
  const [tasks, setTasks] = useState<TaskView[]>([])
  const [promptRequests, setPromptRequests] = useState<TaskView[]>([])
  const [, repaint] = useState(0)
  const [readOnly, setReadOnly] = useState(false)
  const [view, setView] = useState<View>('board')
  const [f, setF0] = useState<Filter>(EMPTY)
  const [week, setWeek] = useState(() => monday(dayKey(env.now())))
  const [drawer, setDrawer] = useState<'archive' | null>(null)
  const [modal, setModal] = useState<ModalState | null>(null)
  const [pop, setPop] = useState<PopState | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [dragging, setDrag] = useState<TaskView | null>(null)
  const [busy, setBusy] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [theme, setTheme] = useState<Theme>('auto')
  const [width0, setWidth] = useState(0)
  const [update, setUpdate] = useState<UpdateState>({ phase: 'idle', currentVersion: APP_VERSION, available: false })
  const root = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const draft = useRef<unknown>(null)
  const working = useRef(false)

  const setF = (p: Partial<Filter>) => setF0((o) => ({ ...o, ...p }))
  const say = (text: string, undo?: string) => setToast({ text, undo, k: Math.random() })
  const fail = (e: unknown) => setToast({ text: messageOf(e), bad: true, k: Math.random() })
  const put = (t: TaskView) => setTasks((l) => (l.some((o) => o.id === t.id) ? l.map((o) => (o.id === t.id ? t : o)) : [...l, t]))
  /** 合并并刷新后台元数据，兼容旧版本缺失 archiveChatWithTask 与 taskDefaults 字段 */
  const applyMeta = (m: Partial<Meta>) => {
    const nextSettings: Settings = m.settings
      ? {
          autoArchiveDays: typeof m.settings.autoArchiveDays === 'number' ? m.settings.autoArchiveDays : db.settings.autoArchiveDays,
          archiveChatWithTask: typeof m.settings.archiveChatWithTask === 'boolean' ? m.settings.archiveChatWithTask : true,
          ...(m.settings.taskDefaults ? { taskDefaults: m.settings.taskDefaults } : {})
        }
      : db.settings
    Object.assign(db, m, { settings: nextSettings }, 'projects' in m ? { client: m.client } : {})
    repaint((n) => n + 1)
  }

  /* ---------- 载入与推送 ---------- */
  const restored = useRef(false)
  const load = async (quiet = false) => {
    if (!quiet) setPhase('loading')
    const slow = quiet ? 0 : window.setTimeout(() => setPhase((p) => (p === 'loading' ? 'slow' : p)), 300)
    // 后台可能还在启动，先重试几次再报错
    for (let i = 0; ; i++) {
      try {
        const s: Snapshot = await api.request('snapshot')
        const { tasks: list, promptRequests = [], ui, readOnly: ro, ...meta } = s
        setPromptRequests(promptRequests)
        applyMeta(meta)
        setTasks(list)
        setReadOnly(!!ro)
        if (!restored.current && ui) restoreUi(ui as UiState, list)
        restored.current = true
        if (focus.current) focusOn(focus.current)
        setPhase('ready')
        break
      } catch {
        if (quiet) break
        if (i >= 3) {
          setPhase('broken')
          break
        }
        await new Promise((r) => setTimeout(r, 700))
      }
    }
    clearTimeout(slow)
  }
  /** 从会话里打开时只看当前项目 */
  const focus = useRef('')
  const focusOn = (id: string) => {
    focus.current = id
    if (!db.projects.some((p) => p.id === id)) return
    focus.current = ''
    db.prefer = { ...db.prefer, workspaceId: db.workspaces.find((w) => w.projectId === id)?.id }
    setF({ project: [id] })
  }
  /** 还原后台暂存的界面状态，兼容旧版 inbox 视图自动回退至看板 */
  const restoreUi = (u: UiState, list: TaskView[]) => {
    const exists = (id: string) => list.some((t) => t.id === id)
    const nextView: View = u.view === 'list' || u.view === 'timeline' ? u.view : 'board'
    setView(nextView)
    setTheme(u.theme ?? 'auto')
    setF0({ ...EMPTY, ...u.f })
    if (u.f?.q) setSearchOpen(true)
    if (u.drawer === 'archive') setDrawer('archive')
    if (u.modal && (!('id' in u.modal) || exists(u.modal.id))) setModal(u.modal)
  }
  useEffect(() => {
    const off = [
      api.on('task', put),
      api.on('promptRequests', setPromptRequests),
      api.on('removed', ({ id }: { id: string }) => setTasks((l) => l.filter((t) => t.id !== id))),
      api.on('meta', applyMeta),
      api.on('update', (next: UpdateState) => next && setUpdate(next)),
      api.on('focus', focusOn),
      api.on('notice', (text: string) => fail({ message: text })),
      api.on('reset', () => void load(true))
    ]
    void load()
    void api.request('update.status').then((s: UpdateState | null) => s && setUpdate(s), () => {})
    return () => off.forEach((fn) => fn())
  }, [])
  // 首次打开 10 秒后后台静默检测更新，此后按 2 小时冷却周期检查并在窗口恢复或联网时补检
  useEffect(() => {
    if (env.frozen) return
    const checkSilent = () => void api.request('update.check', { force: false, silent: true }).then((s: UpdateState | null) => s && setUpdate(s), () => {})
    const initTimer = window.setTimeout(checkSilent, UPDATE_INITIAL_DELAY_MS)
    const tick = window.setInterval(checkSilent, UPDATE_POLL_TICK_MS)
    const onVisible = () => document.visibilityState === 'visible' && checkSilent()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', checkSilent)
    return () => {
      clearTimeout(initTimer)
      clearInterval(tick)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', checkSilent)
    }
  }, [])

  // 分支可能已经切换，新建时重新读取
  const creating = modal?.type === 'prompt' || modal?.type === 'new' || pop?.type === 'quick'
  useEffect(() => {
    if (creating && restored.current) void load(true)
  }, [creating])
  const choosing = phase === 'ready' && (modal?.type === 'new' || pop?.type === 'quick' || modal?.type === 'folder')
  const readFolders = () =>
    void api.request('folder.recent').then((l: Folder[]) => {
      db.folders = l
      repaint((n) => n + 1)
    }, () => {})
  // 打开看板时先读一次，选择时就不用等
  useEffect(() => {
    if (phase === 'ready') readFolders()
  }, [phase, choosing])
  // 时间文案每 30 秒刷新一次；标签页重新可见时补齐期间的变化
  useEffect(() => {
    if (env.frozen) return
    const i = setInterval(() => repaint((n) => n + 1), 3e4)
    const back = () => document.visibilityState === 'visible' && restored.current && void load(true)
    document.addEventListener('visibilitychange', back)
    return () => {
      clearInterval(i)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])
  useEffect(() => {
    if (env.frozen || api.embedded) return
    const media = matchMedia('(prefers-color-scheme: dark)')
    const paint = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'auto' && media.matches))
    paint()
    media.addEventListener('change', paint)
    return () => media.removeEventListener('change', paint)
  }, [theme])

  /* ---------- 界面状态暂存 ---------- */
  const ui = useRef<UiState | null>(null)
  const saving = useRef(0)
  const flush = useRef(() => {})
  const saveUi = () => {
    if (!restored.current || env.frozen) return
    clearTimeout(saving.current)
    const now = () => {
      saving.current = 0
      const u = ui.current!
      let m = u.modal
      // 只还原含有输入内容的弹窗
      if (m?.type === 'new' || m?.type === 'edit') m = { ...m, browse: undefined, init: (draft.current as Draft) ?? m.init } as ModalState
      else if (m?.type === 'reject') m = { ...m, text: (draft.current as string) ?? m.text }
      else m = null
      void api.request('ui.save', { ...u, modal: m }).catch(() => {})
    }
    flush.current = now
    saving.current = window.setTimeout(now, 300)
  }
  // 切走或关闭页面时，把还没写出的状态先写出去
  useEffect(() => {
    const leave = () => {
      if (!saving.current || document.visibilityState === 'visible') return
      clearTimeout(saving.current)
      flush.current()
    }
    document.addEventListener('visibilitychange', leave)
    return () => document.removeEventListener('visibilitychange', leave)
  }, [])
  ui.current = { view, f, drawer, modal, theme }
  useEffect(saveUi, [view, f, drawer, modal, theme, phase])

  useEffect(() => {
    if (!toast || env.frozen) return
    const i = setTimeout(() => setToast(null), toast.bad ? 8000 : toast.undo ? 6000 : 4200)
    return () => clearTimeout(i)
  }, [toast])

  /* ---------- 操作 ---------- */
  /** 同一时间只执行一个操作，避免重复提交。失败时界面保持原样并说明原因 */
  const act = async (fn: () => Promise<void>) => {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      working.current = false
      setBusy(false)
    }
  }
  const openModal = (m: ModalState | null) => {
    draft.current = null
    setModal(m)
  }
  /** 图片全部上传后才发送首条消息，失败保留草稿，成功仅关闭本次弹窗 */
  const startPrompt = (input: Omit<PromptInput, 'images'>, files: File[]) =>
    act(async () => {
      const images: string[] = []
      for (const file of files) images.push(await upload(file, true))
      const result: (Opened & { thread?: string }) | null = await api.request('prompt.start', { ...input, images }).catch((error) => {
        if (error?.code === 'timeout') throw new Error('创建会话超时，请先查看项目中的会话，避免重复建单')
        throw error
      })
      if (!result?.thread) throw new Error('未收到启动回执，请先查看项目中的会话，避免重复建单')
      clearSentPrompt()
      setModal((m) => m?.type === 'prompt' ? null : m)
      if (result.conversation) say(result.sent ? '已启动建单会话' : '已启动建单会话，请在客户端左侧点开「提示词建单」')
      else say('已启动建单会话，授权和提问可在看板处理，首轮结束后自动打开终端')
    })
  /** 独立建单会话的答复仅更新请求区，避免作为任务插入看板 */
  const applyReply = (t: TaskView) => {
    if (!t.id.startsWith('prompt:')) return put(t)
    setPromptRequests((list) => list.flatMap((item) => item.id !== t.id ? [item] : t.run?.request ? [t] : []))
  }
  const change = (name: string, t: TaskView, text: string | ((next: TaskView) => string)) =>
    act(async () => {
      const r: { task: TaskView; undo?: string } = await api.request(name, { id: t.id })
      put(r.task)
      setPop(null)
      openModal(null)
      say(typeof text === 'function' ? text(r.task) : text, r.undo)
    })
  const x: Actions = {
    busy,
    filtered: JSON.stringify(f) !== JSON.stringify(EMPTY),
    open: (id) => {
      setPop(null)
      openModal({ type: 'edit', id })
    },
    close: () => setDrawer(null),
    modal: (m) => {
      setPop(null)
      openModal(m)
    },
    closeModal: () => openModal(null),
    pop: setPop,
    closePop: () => setPop(null),
    menu: (id, anchor, inDrawer) => setPop({ type: 'menu', id, anchor, inDrawer }),
    drag: setDrag,
    canDrop: (t, s) => s !== t.status && !t.run?.request && ((s === 'running' && t.status !== 'done') || (s === 'done' && t.status !== 'running') || (s === 'todo' && t.status !== 'running')),
    drop: (t, s) => {
      setDrag(null)
      if (s === 'running') openModal({ type: 'run', id: t.id })
      else if (s === 'done') x.accept(t)
      else x.reopen(t)
    },
    draft: (v) => {
      draft.current = v
      saveUi()
    },
    warn: (text) => fail({ message: text }),
    patch: (t, p) => {
      put({ ...t, ...p })
      api.request('task.patch', { id: t.id, ...p }).then(put, (e) => {
        put(t)
        fail(e)
      })
    },
    save: (v) =>
      void act(async () => {
        const r: { task: TaskView; error?: string } = await api.request('task.save', v)
        put(r.task)
        db.prefer = { ...db.prefer, workspaceId: v.workspaceId, worktree: v.worktree }
        setPop(null)
        openModal(null)
        if (r.error) return fail({ message: `${code(r.task)} 已创建，但没有启动：${r.error}` })
        say(v.id ? '修改已保存' : v.run ? `${code(r.task)} 已开始执行` : `已创建 ${code(r.task)}`)
      }),
    run: (t, mode) =>
      void act(async () => {
        put(await api.request('task.run', { id: t.id, mode }))
        openModal(null)
        say(`${code(t)} 已开始执行`)
      }),
    accept: (t) => void change('task.accept', t, '任务已完成'),
    reopen: (t) => void change('task.reopen', t, '已移回「未开始」'),
    confirm: (t) => x.reply(t, '确认，按当前方案继续。', '已确认，agy 继续执行'),
    resume: (t) => x.reply(t, '继续完成上面的任务。', 'agy 继续执行'),
    reply: (t, text, msg = '意见已发送，agy 继续处理') =>
      void act(async () => {
        put(await api.request('task.reply', { id: t.id, text }))
        openModal(null)
        say(msg)
      }),
    send: async (t, text) => {
      let ok = false
      await act(async () => {
        put(await api.request('task.reply', { id: t.id, text }))
        ok = true
      })
      return ok
    },
    decide: (t, request, decision) => void act(async () => applyReply(await api.request('task.decide', { id: t.id, request, decision }))),
    answer: (t, request, answers) => void act(async () => applyReply(await api.request('task.answer', { id: t.id, request, answers }))),
    talk: (t) => {
      if (!db.client && !api.embedded) return x.modal({ type: 'chat', id: t.id })
      setPop(null)
      openModal(null)
      void act(async () => {
        const r: Opened | null = await api.request('task.open', { id: t.id })
        if (r && !r.sent) say(`会话在客户端左侧，请点开「${r.title}」`)
        else if (r && !api.embedded) say('已在客户端里打开会话')
      })
    },
    thread: (t) => {
      setPop(null)
      void act(() => api.request('task.open', { id: t.id }))
    },
    file: (t, path) => void act(() => api.request('file.open', { id: t.id, path })),
    theme: setTheme,
    addFolder: async (o) => {
      let added: string | undefined
      await act(async () => {
        const { id, ...meta } = await api.request('project.add', { path: o.path })
        applyMeta(meta)
        added = id
      })
      return added
    },
    addProject: (o) =>
      void x.addFolder(o).then((id) => {
        if (!id) return
        openModal(null)
        const p = db.projects.find((q) => q.id === id)
        if (p) db.prefer = { ...db.prefer, workspaceId: db.workspaces.find((w) => w.projectId === p.id)?.id }
        say(`已添加「${p?.name ?? o.name}」`)
      }),
    dropProject: (id) =>
      void act(async () => {
        const name = db.projects.find((p) => p.id === id)?.name
        applyMeta(await api.request('project.remove', { id }))
        setPop(null)
        if (f.project.includes(id)) setF({ project: [] })
        say(`已从看板移除「${name}」`)
      }),
    sure: (type, t) => {
      if (type === 'move')
        return void change('task.archive', t, (next) =>
          next.run?.archiving?.to ? '已移入归档，会话暂忙，稍后自动归档' : '已移入归档'
        )
      if (type === 'restore')
        return void change('task.restore', t, (next) =>
          next.run?.archiving?.to === false ? '已恢复到看板，会话暂忙，稍后自动取消归档' : '已恢复到看板'
        )
      if (type === 'delete') return void x.remove([t.id], false)
      void act(async () => {
        put(await api.request('task.' + type, { id: t.id }))
        openModal(null)
        say(type === 'stop' ? '任务已停止' : '工作树已删除')
      })
    },
    remove: (ids, isBatch = false) =>
      void act(async () => {
        if (!ids.length) return
        const res: DeleteResult =
          !isBatch && ids.length === 1
            ? await api.request('task.delete', { id: ids[0] })
            : await api.request('task.deleteMany', { ids })
        const gone = new Set(res.deletedIds)
        setTasks((l) => l.filter((o) => !gone.has(o.id)))
        if (isBatch) {
          setSelectMode(false)
          setSelected([])
        } else {
          setSelected((prev) => prev.filter((id) => !gone.has(id)))
        }
        openModal(null)
        const base = res.deletedIds.length === 1 ? '任务已删除' : `已删除 ${res.deletedIds.length} 个任务`
        if (res.sessionFailures.length) {
          const skipTip = res.skipped.length ? `，跳过 ${res.skipped.length} 个进行中任务` : ''
          const failTip = `，但 ${res.sessionFailures.length} 个关联会话未能自动删除（${res.sessionFailures[0]!.message}）`
          return fail({ message: base + skipTip + failTip })
        }
        const parts = [base]
        if (res.deletedSessions > 0) parts.push(`同步清理 ${res.deletedSessions} 个关联会话`)
        if (res.retainedSessions > 0) parts.push(`保留 ${res.retainedSessions} 个共享会话`)
        if (res.skipped.length > 0) parts.push(`跳过 ${res.skipped.length} 个进行中任务`)
        say(parts.join('，'))
      }),
    policy: (settings, opts) =>
      void act(async () => {
        applyMeta({ settings: await api.request('settings.save', settings) })
        if (opts?.close !== false) openModal(null)
        say(opts?.toast ?? '归档设置已保存')
      }),
    saveDefaults: (taskDefaults) =>
      void act(async () => {
        applyMeta({ settings: await api.request('settings.save', { taskDefaults }) })
        openModal(null)
        say('默认设置已保存')
      })
  }
  const undo = (token: string) => {
    setToast(null)
    void act(async () => put((await api.request('task.undo', { token })).task))
  }

  /* ---------- 布局与快捷键 ---------- */
  useLayoutEffect(() => {
    const el = root.current!
    const fit = () => setWidth(el.clientWidth)
    fit()
    const o = new ResizeObserver(fit)
    o.observe(el)
    return () => o.disconnect()
  }, [])
  const width = ([[1200, ' w-m'], [800, ' w-s'], [540, ' w-xs']] as const).map(([w, name]) => (width0 && width0 < w ? name : '')).join('')
  const broken = phase === 'broken'
  const locked = phase !== 'ready' || readOnly
  /** 还在载入时先记下，载入完立刻打开 */
  const wanted = useRef(false)
  const create = () => {
    if (!locked) openModal({ type: 'new' })
    else wanted.current = phase === 'loading' || phase === 'slow'
  }
  useEffect(() => {
    if (phase === 'loading' || phase === 'slow') return
    if (wanted.current && !locked) openModal({ type: 'new' })
    wanted.current = false
  }, [phase])
  /** 退出批量选择模式并清空已勾选任务 */
  const exitSelectMode = () => {
    setSelectMode(false)
    setSelected([])
  }
  /** 切换批量选择模式开关 */
  const toggleSelectMode = () => {
    if (selectMode) return exitSelectMode()
    setPop(null)
    setSelectMode(true)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (surfaceOpen() || /INPUT|TEXTAREA/.test(document.activeElement?.tagName ?? '') || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return
      if (e.key === 'Escape' && selectMode) {
        e.preventDefault()
        exitSelectMode()
        return
      }
      if (e.key === '/') {
        e.preventDefault()
        openSearch()
      }
      if (e.key.toLowerCase() === 'n' && !locked) {
        e.preventDefault()
        openModal({ type: 'new' })
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [locked, selectMode])
  useEffect(() => {
    if (phase === 'ready' && stage) stage({ x, root: root.current!, setView, setF, setDrawer, setModal, setPop })
  }, [phase])

  /* ---------- 渲染 ---------- */
  const byId = (id?: string | null) => (id ? tasks.find((t) => t.id === id) : undefined)
  db.recent = useMemo(() => recentProjects(tasks), [tasks])
  const live = useMemo(() => tasks.filter((t) => !t.archivedAt), [tasks])
  const batchView = view === 'board' || view === 'list'
  useEffect(() => {
    const valid = new Set(live.map((t) => t.id))
    setSelected((prev) => {
      const next = prev.filter((id) => valid.has(id))
      return next.length === prev.length ? prev : next
    })
  }, [live])
  useEffect(() => {
    if (selectMode && (!batchView || readOnly || !live.length)) exitSelectMode()
  }, [selectMode, batchView, readOnly, live.length])
  const selectedSet = useMemo(() => new Set(selected), [selected])
  const batch: BatchSelect = {
    on: selectMode && batchView && !readOnly,
    selected: selectedSet,
    toggle: (item) => {
      setSelected((prev) => (prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]))
    },
    toggleGroup: (items) => {
      const ids = items.map((item) => item.id)
      if (!ids.length) return
      setSelected((prev) => {
        const cur = new Set(prev)
        const allPicked = ids.every((id) => cur.has(id))
        if (allPicked) return prev.filter((id) => !ids.includes(id))
        for (const id of ids) cur.add(id)
        return [...cur]
      })
    }
  }
  const list = live.filter((t) => matches(t, f))
  const pickedInList = list.filter((item) => selectedSet.has(item.id)).length
  const listCheckState: 'off' | 'some' | 'on' = !list.length || !pickedInList ? 'off' : pickedInList === list.length ? 'on' : 'some'
  const waits = live.filter((t) => t.status === 'pending')
  const nRun = live.filter((t) => t.status === 'running').length
  const hasUpdate = update.available && !!update.latest && update.phase !== 'done'
  /** 手动立即检查插件更新 */
  const checkUpdateNow = () => {
    setUpdate((prev) => ({ ...prev, phase: 'checking', errorTitle: undefined, errorMessage: undefined }))
    void api.request('update.check', { force: true, silent: false }).then(
      (s: UpdateState | null) => s && setUpdate(s),
      (e) => setUpdate((prev) => ({ ...prev, phase: 'error', errorTitle: '检查更新失败', errorMessage: messageOf(e) }))
    )
  }
  /** 触发一键下载校验并热更新插件 */
  const installUpdateNow = () => {
    void api.request('update.install', {}).then(
      (s: UpdateState | null) => s && setUpdate(s),
      (e) => setUpdate((prev) => ({ ...prev, phase: 'error', errorTitle: '更新安装失败', errorMessage: messageOf(e) }))
    )
  }
  /** 记录忽略指定版本的右下角浮卡提醒 */
  const dismissUpdateNow = (version: string) => {
    setUpdate((prev) => ({ ...prev, dismissedVersion: version }))
    void api.request('update.dismiss', { version }).then(
      (s: UpdateState | null) => s && setUpdate(s),
      () => {}
    )
  }
  const t = modal && 'id' in modal ? byId(modal.id) : undefined
  const deleteTargets = modal?.type === 'deleteMany' ? modal.ids.flatMap((id) => byId(id) ?? []) : []
  const pt = byId(pop?.id)
  const chatDetail = useDetail(api, t && modal?.type === 'chat' ? t : null)
  const extra = f.project.length + f.status.length + f.priority.length + (f.updated ? 1 : 0)
  const pName = f.project.length ? (db.projects.find((p) => p.id === f.project[0])?.name ?? '项目已移除') : ''
  const searchExpanded = searchOpen || !!f.q
  const usable = phase === 'ready' && live.length > 0
  const heading = phase === 'slow' ? '正在读取任务' : broken ? '后台未连接' : ''
  /** 展开顶栏搜索框并聚焦输入 */
  const openSearch = () => {
    setPop(null)
    setSearchOpen(true)
    window.setTimeout(() => search.current?.focus(), 0)
  }
  /** 清空搜索关键词并收起搜索框 */
  const closeSearch = () => {
    setF({ q: '' })
    setSearchOpen(false)
    search.current?.blur()
  }
  // 页面标题带上待处理的数量，切到别的标签页也能看到
  useEffect(() => {
    if (!api.embedded) document.title = (waits.length ? `(${waits.length}) ` : '') + '任务看板'
  }, [waits.length])
  const tools = () => (
    <>
      <div class="seg" role="tablist" aria-label="视图">
        {VIEWS.map(([k, i, n]) => (
          <button role="tab" aria-selected={view === k} aria-label={n} title={n} onClick={() => setView(k)}>
            <Icon n={i} s />
            <span>{n}</span>
          </button>
        ))}
      </div>
      <span class="grow" />
      <div
        class={'search collapsible' + (searchExpanded ? ' open' : '')}
        data-k="search"
        title={searchExpanded ? undefined : '搜索任务（快捷键 /）'}
        onClick={() => {
          if (!searchExpanded) openSearch()
        }}
      >
        <Icon n="search" s />
        <input
          ref={search}
          placeholder="搜索任务"
          aria-label="搜索任务"
          value={f.q}
          onInput={(e) => setF({ q: e.currentTarget.value })}
          onBlur={() => {
            if (!f.q) setSearchOpen(false)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || e.isComposing) return
            closeSearch()
          }}
        />
        {searchExpanded && (
          <button
            type="button"
            class="ib sm"
            aria-label={f.q ? '清空搜索' : '收起搜索'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation()
              closeSearch()
            }}
          >
            <Icon n="x" s />
          </button>
        )}
      </div>
      <button class={'btn ghost' + (extra ? ' on' : '')} data-k="filter" aria-haspopup="menu" title={pName ? `筛选（项目：${pName}）` : '筛选'} onClick={(e) => setPop({ type: 'filter', anchor: rectOf(e) })}>
        <Icon n="list-filter" s />
        <span class="tx">筛选</span>
        {extra > 0 && <span class="num">{extra}</span>}
      </button>
    </>
  )
  const body = () => {
    if (broken)
      return (
        <div class="welcome">
          <h2>无法读取任务数据</h2>
          <p>{api.embedded ? '任务看板的后台没有响应。已保存的任务不会丢失。' : '看板的后台已经退出。在 agy 里重新运行 /agy-tasks 就能继续，已保存的任务不会丢失。'}</p>
          <button class="btn" onClick={() => void load()}>
            <Icon n="rotate-ccw" s />
            重试
          </button>
        </div>
      )
    if (phase !== 'ready') return null
    if (live.length)
      return (
        <>
          {view === 'board' && <Board list={list} f={f} x={x} dragging={dragging} batch={batch} />}
          {view === 'list' && <List list={list} f={f} x={x} batch={batch} />}
          {view === 'timeline' && <Timeline list={list} week={week} setWeek={setWeek} x={x} />}
        </>
      )
    return (
      <div class="welcome">
        <Illustration />
        <h2>把第一件事交给 agy</h2>
        <p>写下要完成什么、做到什么算完成，再选择项目。进度和需要你决定的事都会回到这里。</p>
        <button class="btn primary" disabled={locked} onClick={() => openModal({ type: 'new' })}>
          <Icon n="plus" s />
          新建任务
        </button>
      </div>
    )
  }
  const confirmType = modal && modal.type !== 'delete' && modal.type in CONFIRM ? (modal.type as ConfirmType) : null
  const showBatchBar = usable && batch.on
  return (
    <div class={'ot' + width} ref={root}>
      <main class="main">
        <header class="top">
          <div class="board-heading" data-k="help">
            <div class="ttl">
              <h1>任务看板</h1>
              <button class="help-trigger" aria-label={hasUpdate ? '更多选项（有新版本）' : '更多选项'} aria-haspopup="menu" aria-expanded={pop?.type === 'help'}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault()
                    e.currentTarget.click()
                  }
                }}
                onClick={(e) => setPop({ type: 'help', anchor: e.currentTarget.closest('.board-heading')!.getBoundingClientRect() })}>
                <Icon n="chevron-down" />
                {hasUpdate && <i class="update-dot" aria-hidden="true" />}
              </button>
            </div>
            {!usable && heading && <span class="dim">{heading}</span>}
          </div>
          {usable && tools()}
          <div class="acts">
            <button
              type="button"
              class={'btn ghost icon-only' + (pop?.type === 'more' || selectMode ? ' on' : '')}
              data-k="more"
              aria-label="更多操作"
              aria-haspopup="menu"
              aria-expanded={pop?.type === 'more'}
              title="更多操作（批量选择、归档、新建默认设置）"
              onClick={(e) => setPop(pop?.type === 'more' ? null : { type: 'more', anchor: rectOf(e) })}
            >
              <Icon n="ellipsis" s />
            </button>
            <div class="btn-split">
              <button class="btn primary split-main" disabled={locked && phase !== 'loading' && phase !== 'slow'} onClick={create}>
                <Icon n="plus" s />
                <span>新建任务</span>
              </button>
              <button
                type="button"
                class="btn primary split-cfg"
                data-k="create-menu"
                aria-label="更多新建方式"
                aria-haspopup="menu"
                aria-expanded={pop?.type === 'create'}
                disabled={phase !== 'ready' || readOnly}
                title="更多新建方式（提示词建单、新建默认设置）"
                onClick={(e) => setPop(pop?.type === 'create' ? null : { type: 'create', anchor: rectOf(e) })}
              >
                <Icon n="chevron-down" s />
              </button>
            </div>
          </div>
        </header>
        {readOnly && (
          <div class="warn strip">
            <Icon n="info" s />
            <span class="grow">数据来自更新版本的插件，当前只能查看</span>
          </div>
        )}
        {promptRequests.length > 0 && (
          <section class="prompt-requests" aria-label="建单会话待确认">
            {promptRequests.map((item) => item.run?.request && (
              <div key={item.id}>
                <strong>{item.projectName} · 建单会话</strong>
                <Answer key={item.run.request.id} t={item} r={item.run.request} x={x} />
              </div>
            ))}
          </section>
        )}
        {phase === 'ready' && db.client === 'off' && (
          <div class="warn strip" role="status">
            <Icon n="info" s />
            <span class="grow">Antigravity 客户端没有打开，暂时不能执行任务或打开会话</span>
          </div>
        )}
        {phase === 'ready' && !db.client && db.agy.problem && <Trouble busy={busy} onCheck={() => void act(async () => applyMeta(await api.request('refresh')))} />}
        {showBatchBar && (
          <div class="batch-bar" role="region" aria-label="批量操作">
            <div class="batch-l">
              <TriCheck
                state={listCheckState}
                disabled={!list.length}
                label="全选当前结果"
                onClick={() => batch.toggleGroup(list)}
              >
                <span>全选当前结果</span>
              </TriCheck>
              <span class="batch-sep" aria-hidden="true" />
              <span class="batch-cnt num">
                已选 <b>{selectedSet.size}</b> 项
              </span>
            </div>
            <div class="batch-r">
              <button type="button" class="btn ghost sm" onClick={exitSelectMode}>
                退出批量选择
              </button>
              <button
                type="button"
                class="btn danger-fill sm"
                disabled={!selectedSet.size || busy}
                onClick={() => openModal({ type: 'deleteMany', ids: [...selectedSet] })}
              >
                <Icon n="trash-2" s />
                删除所选 ({selectedSet.size})
              </button>
            </div>
          </div>
        )}
        {body()}
      </main>
      {drawer === 'archive' && <Archive list={tasks.filter((o) => o.archivedAt)} x={x} />}
      {modal?.type === 'new' && <TaskForm key="new" api={api} init={modal.init} schedule={modal.schedule} browse={modal.browse} x={x} />}
      {t && modal?.type === 'edit' && <TaskForm key={t.id} api={api} t={t} init={modal.init} x={x} />}
      {t && modal?.type === 'run' && <RunModal t={t} all={live} x={x} />}
      {t && modal?.type === 'chat' && <ChatModal t={t} state={chatDetail} x={x} />}
      {t && modal?.type === 'delete' && <DeleteConfirm targets={[t]} all={tasks} x={x} />}
      {modal?.type === 'deleteMany' && deleteTargets.length > 0 && <DeleteConfirm targets={deleteTargets} all={tasks} x={x} />}
      {t && confirmType && <Confirm type={confirmType} t={t} x={x} />}
      {t && modal?.type === 'reject' && <Reject t={t} text={modal.text} x={x} />}
      <Help openLink={api.openLink} x={x} modal={modal} pop={pop} say={say} theme={api.embedded ? undefined : theme} update={update} onCheckUpdate={checkUpdateNow} onInstallUpdate={installUpdateNow} runningCount={nRun} />
      <UpdateToast
        update={update}
        modalOpen={modal?.type === 'about'}
        onInstallUpdate={installUpdateNow}
        onDismissUpdate={dismissUpdateNow}
        onOpenAbout={() => openModal({ type: 'about' })}
        runningCount={nRun}
      />
      {modal?.type === 'prompt' && <PromptModal onClose={x.closeModal} busy={busy} onStart={startPrompt} />}
      {modal?.type === 'defaults' && <DefaultsModal x={x} />}
      {modal?.type === 'policy' && <Policy x={x} />}
      {modal?.type === 'folder' && <FolderPicker api={api} x={x} />}
      {pop?.type === 'filter' && <FilterPop f={f} setF={setF} p={pop} all={live} x={x} />}
      {pop?.type === 'more' && (
        <Pop anchor={pop.anchor} align="end" width={204} label="更多操作" onClose={x.closePop}>
          {usable && !readOnly && batchView && (
            <MI
              icon="list-checks"
              on={selectMode}
              onClick={() => {
                x.closePop()
                toggleSelectMode()
              }}
            >
              {selectMode ? '退出批量选择' : '批量选择'}
            </MI>
          )}
          <MI
            icon="archive"
            onClick={() => {
              x.closePop()
              setDrawer('archive')
            }}
          >
            任务归档
          </MI>
          <div class="sep" />
          <MI
            icon="sliders-horizontal"
            disabled={phase !== 'ready' || readOnly}
            onClick={() => {
              x.closePop()
              openModal({ type: 'defaults' })
            }}
          >
            新建默认设置
          </MI>
        </Pop>
      )}
      {pop?.type === 'create' && (
        <Pop anchor={pop.anchor} align="end" width={224} label="更多新建方式" onClose={x.closePop}>
          <MI
            icon="sparkles"
            sub="AI 拆单"
            disabled={locked || busy || !db.projects.length}
            onClick={() => {
              x.closePop()
              openModal({ type: 'prompt' })
            }}
          >
            提示词建单
          </MI>
          <div class="sep" />
          <MI
            icon="sliders-horizontal"
            note={defaultsSummary()}
            disabled={phase !== 'ready' || readOnly}
            onClick={() => {
              x.closePop()
              openModal({ type: 'defaults' })
            }}
          >
            新建默认设置
          </MI>
        </Pop>
      )}
      {pop?.type === 'quick' && <QuickPop p={pop} x={x} />}
      {pt && pop?.type === 'menu' && <TaskMenu t={pt} p={pop} x={x} />}
      {pt && pop?.type === 'priority' && <PrioPop key="prio" t={pt} p={pop} x={x} />}
      {toast && (
        <div class={'toast' + (toast.bad ? ' bad' : '')} role={toast.bad ? 'alert' : 'status'} key={toast.k}>
          <Icon n={toast.bad ? 'circle-alert' : 'circle-check'} />
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => undo(toast.undo!)}>撤销</button>}
        </div>
      )}
    </div>
  )
}
