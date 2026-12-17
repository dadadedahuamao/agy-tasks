// 原型：插件界面加演示数据，逐屏展示并可以直接操作。不进入插件产物
declare const APP_VERSION: string
import { render } from 'preact'
import type { DeleteResult, DeleteSkipped, FeedItem, Run, Task, TaskView } from '../shared/types.ts'
import { code } from '../shared/util.ts'
import { App, type Stage } from '../ui/app.tsx'
import { type Api, env } from '../ui/env.ts'
import { agy, folders, images, NOW, projects as known, recents, tasks as seeds, workspaces } from './data.ts'
import { Bar, Browser, Client, Terminal } from './shell.tsx'

const params = new URLSearchParams((window as unknown as { SCENE?: string }).SCENE ?? location.search)
const scene = params.get('s') ?? '00'
const dark = params.get('theme') === 'dark'
const opened = Date.now()
env.frozen = params.has('freeze')
env.now = () => (env.frozen ? NOW : NOW + Date.now() - opened)
document.documentElement.classList.toggle('dark', dark)
document.documentElement.classList.toggle('freeze', env.frozen)

const SCENES: [string, string][] = [
  ['00', '看板'], ['01', '列表'], ['02', '时间线'], ['03', '新建任务'], ['04', '选择项目'], ['05', '搜索项目'], ['06', '选择执行位置'], ['07', '选择模型'],
  ['08', '选择权限'], ['09', '完全访问提醒'], ['10', '快速新建'], ['11', '执行确认'], ['12', '同目录有任务在执行'], ['13', '默认模型不可用'],
  ['18', '卡片待处理提问'], ['21', '退回修改'], ['22', '执行失败'], ['27', '任务菜单'],
  ['28', '筛选'], ['29', '搜索任务'], ['30', '编辑任务'], ['31', '设置排期'], ['32', '归档与同步会话'], ['33', '归档设置'], ['34', '恢复任务'], ['35', '停止执行'],
  ['36', '删除任务'], ['37', '删除工作树'], ['38', '操作提示'], ['39', '还没有任务'], ['40', '第一次新建任务'], ['41', '后台未连接'], ['42', 'agy 未登录'],
  ['44', '关于与自动更新'], ['45', '逐个处理'], ['46', '全部处理完'], ['47', '在终端里继续'], ['48', '修改优先级'], ['49', '没有任务等你处理'],
  ['51', '添加项目'], ['52', '浏览文件夹'], ['53', '只看一个项目'], ['54', '移除项目'], ['55', '在会话旁边打开'], ['56', '从命令行打开'], ['57', '命令行打开的网页'], ['58', '在表单里选文件夹'], ['59', '看板选项'], ['60', '问题与建议'],
  ['61', '提示词建单'], ['62', '新建任务默认设置'], ['63', '批量选择任务'], ['64', '批量删除确认'], ['65', '检测到新版本']
]

let tasks: Task[] = ['39', '40', '41'].includes(scene) ? [] : structuredClone(seeds)
const projects = scene === '40' ? [] : [...known]
const places = scene === '40' ? [] : [...workspaces]
if (scene === '49' || scene === '46') tasks = tasks.filter((t) => t.status !== 'pending')
const state = { agy: structuredClone(agy) }
if (scene === '13') state.agy.model = 'gemini-3.1-pro'
if (scene === '42') state.agy = { ...state.agy, ready: false, problem: 'agy 还没有登录，任务暂时不能执行。在终端里运行它完成登录：', fix: 'agy' }

const need = (id: string) => tasks.find((t) => t.id === id)!
const view = ({ run: r, ...t }: Task): TaskView => ({
  ...t,
  run: r && { startedAt: r.startedAt, endedAt: r.endedAt, now: r.now, calls: r.calls, ask: r.ask, request: r.request, thread: r.thread, worktree: r.worktree, outside: r.outside }
})
const feed = (t: Task, e: Omit<FeedItem, 'at'>) => t.run!.feed.unshift({ at: env.now(), ...e })
const handlers = new Map<string, (v: any) => void>()
const push = (t: Task) => {
  handlers.get('task')?.(view(t))
  return view(t)
}
const begin = (t: Task, mode = t.worktree ? 'new' : 'here') => {
  const own = mode === 'new' ? { worktree: `D:\\work\\.agy-tasks\\${code(t)}`, branch: 'agy/' + code(t).toLowerCase() } : {}
  const run = { thread: 'demo-' + t.id, messages: [], startedAt: env.now(), now: '正在启动 agy', calls: [], feed: [], files: [], path: t.path, branch: t.branch, ...own } as Run
  Object.assign(t, { status: 'running', reason: undefined, updatedAt: env.now(), branch: run.branch, run })
  feed(t, { kind: 'start', text: '开始执行', detail: run.branch })
  return push(t)
}
const proceed = (t: Task, now: string, e: Omit<FeedItem, 'at'>, text?: string) => {
  Object.assign(t, { status: 'running', reason: undefined, doneAt: undefined, updatedAt: env.now() })
  Object.assign(t.run!, { endedAt: undefined, ask: undefined, request: undefined, now })
  if (text) (t.run!.messages ??= []).push({ role: 'user', text })
  feed(t, e)
  return push(t)
}
const uploads: Record<string, string[]> = {}
const undos: Task[] = []
const undoable = (t: Task, p: Partial<Task>) => {
  undos.push(structuredClone(t))
  Object.assign(t, { updatedAt: env.now(), ...p })
  return { task: push(t), undo: String(undos.length - 1) }
}
/** 演示模式下统一模拟单个或批量删除，支持所有状态并统计独占与共享会话 */
function deleteDemoTasks(ids: string[], _single: boolean): DeleteResult {
  const uniqueIds = [...new Set(ids.map((x) => String(x ?? '').trim()).filter(Boolean))]
  const targets: Task[] = []
  const skipped: DeleteSkipped[] = []
  for (const id of uniqueIds) {
    const t = tasks.find((o) => o.id === id)
    if (!t) continue
    targets.push(t)
  }
  const deletingIds = new Set(targets.map((t) => t.id))
  const remainingThreads = new Set(tasks.filter((t) => !deletingIds.has(t.id) && t.run?.thread).map((t) => t.run!.thread!))
  const owned = new Set<string>()
  const retained = new Set<string>()
  for (const t of targets) {
    const thread = t.run?.thread
    if (!thread) continue
    if (remainingThreads.has(thread)) retained.add(thread)
    else owned.add(thread)
  }
  tasks = tasks.filter((t) => !deletingIds.has(t.id))
  for (const id of deletingIds) handlers.get('removed')?.({ id })
  return {
    deletedIds: [...deletingIds],
    skipped,
    deletedSessions: owned.size,
    retainedSessions: retained.size,
    sessionFailures: []
  }
}
let demoSettings = { autoArchiveDays: 7, archiveChatWithTask: true } as Record<string, unknown>
let no = 35
const calls: Record<string, (v: any) => unknown> = {
  snapshot: () => {
    if (scene === '41') throw { code: 'unavailable' }
    return {
      seq: 0, tasks: tasks.map(view), projects, workspaces: places, agy: state.agy, settings: demoSettings,
      prefer: { workspaceId: 'D:\\work\\shop-web' }, ui: null
    }
  },
  refresh: () => ({ agy: state.agy }),
  detail: (v) => {
    const r = need(v.id).run
    return { id: v.id, feed: [...(r?.feed ?? [])], files: r?.files ?? [], messages: r?.messages ?? [], result: r?.result }
  },
  'task.save': ({ run, ...v }) => {
    const old = v.id && need(v.id)
    if (old) return { task: push(Object.assign(old, v, { updatedAt: env.now() })) }
    const w = places.find((x) => x.id === v.workspaceId)!
    const t = { ...v, id: 't' + no, no: no++, status: 'todo', branch: w.branch, path: w.path, projectName: '', createdAt: env.now(), updatedAt: env.now() } as Task
    tasks.push(t)
    return { task: run ? begin(t) : push(t) }
  },
  'task.patch': (v) => push(Object.assign(need(v.id), v)),
  'task.run': (v) => begin(need(v.id), v.mode),
  'task.stop': (v) => {
    const t = need(v.id)
    Object.assign(t, { status: 'pending', reason: 'stopped', updatedAt: env.now() })
    Object.assign(t.run!, { endedAt: env.now(), request: undefined, ask: '执行已停止。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。' })
    feed(t, { kind: 'stop', text: '你停止了执行' })
    return push(t)
  },
  'task.reply': (v) => {
    const t = need(v.id)
    const live = t.status === 'running'
    return proceed(t, live ? t.run!.now : '正在处理你的回复', { kind: 'reply', text: live ? '你补充了要求' : '你回复了 agy', detail: v.text }, v.text)
  },
  'task.decide': (v) => {
    const t = need(v.id)
    const { what } = t.run!.request!
    const no = v.decision === 'deny'
    return proceed(t, no ? '正在换一种做法' : '运行 ' + what, { kind: 'reply', text: no ? '你拒绝了请求' : v.decision === 'always' ? '你允许了以后的同类操作' : '你允许了一次', detail: what })
  },
  'task.answer': (v) => proceed(need(v.id), '正在处理你的答复', { kind: 'reply', text: '你回答了问题', detail: Object.values(v.answers).join('、') }),
  'task.open': () => null,
  'task.tidy': (v) => {
    const t = need(v.id)
    t.run!.worktree = undefined
    return push(t)
  },
  'task.accept': (v) => undoable(need(v.id), { status: 'done', reason: undefined, doneAt: env.now() }),
  'task.reopen': (v) => undoable(need(v.id), { status: 'todo', reason: undefined, doneAt: undefined, run: undefined }),
  'task.archive': (v) => undoable(need(v.id), { archivedAt: env.now() }),
  'task.restore': (v) => ({ task: push(Object.assign(need(v.id), { archivedAt: undefined })) }),
  'task.delete': (v) => deleteDemoTasks([v.id], true),
  'task.deleteMany': (v) => deleteDemoTasks(Array.isArray(v.ids) ? v.ids : [], false),
  'task.undo': (v) => {
    const t = undos[v.token]!
    tasks[tasks.findIndex((o) => o.id === t.id)] = t
    return { task: push(t) }
  },
  'settings.save': (v) => (demoSettings = { ...demoSettings, ...v }),
  /** 交互原型只演示提交入口，不启动真实会话 */
  'prompt.start': () => { throw new Error('演示模式不会创建真实会话，请在 Agy Tasks 看板中执行') },
  'image.put': (v) => {
    const parts = (uploads[v.key] ??= [])
    parts.push(v.data)
    if (parts.length < v.n) return null
    images[v.key] = `data:${v.type};base64,${parts.join('').split('\n')[1]}`
    return v.key
  },
  'image.thumb': (v) => images[v.id],
  'image.read': (v) => {
    const [head, body] = images[v.id]!.split(/,(.*)/s) as [string, string]
    return { n: 1, type: head.slice(5).split(';')[0], data: head.endsWith(';base64') ? body : btoa(decodeURIComponent(body)) }
  },
  'file.open': () => null,
  'folder.recent': () => recents,
  'folder.list': (v) => folders(v.path),
  'project.add': ({ path }) => {
    const name = path.split('\\').filter(Boolean).at(-1)!
    const old = places.find((w) => w.path === path)
    if (old) return { projects, workspaces: places, id: old.projectId }
    const git = folders(path).git
    projects.push({ id: name, name, dir: name, git, path })
    places.push({ id: path, projectId: name, name, branch: git ? 'main' : '', path })
    return { projects, workspaces: places, id: name }
  },
  'project.remove': ({ id }) => {
    projects.splice(projects.findIndex((p) => p.id === id), 1)
    return { projects }
  },
  'ui.save': () => null,
  'update.status': () =>
    scene === '65'
      ? {
          phase: 'available',
          currentVersion: APP_VERSION,
          available: true,
          lastCheckedAt: env.now(),
          latest: {
            version: '1.2.0',
            assetName: 'agy-tasks-v1.2.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases',
            sha256: 'demo',
            size: 340000,
            releaseUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases',
            notes: '示例更新：支持卡片前置操作、批量删除、提示词建单与自动更新。'
          }
        }
      : { phase: 'idle', currentVersion: APP_VERSION, available: false },
  'update.check': () =>
    scene === '65'
      ? {
          phase: 'available',
          currentVersion: APP_VERSION,
          available: true,
          lastCheckedAt: env.now(),
          latest: {
            version: '1.2.0',
            assetName: 'agy-tasks-v1.2.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases',
            sha256: 'demo',
            size: 340000,
            releaseUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases',
            notes: '示例更新：支持卡片前置操作、批量删除、提示词建单与自动更新。'
          }
        }
      : { phase: 'latest', currentVersion: APP_VERSION, available: false, lastCheckedAt: env.now() },
  'update.install': () => ({ phase: 'done', currentVersion: APP_VERSION, installedVersion: APP_VERSION, available: false }),
  'update.dismiss': (v: { version?: string } | null) => ({
    phase: scene === '65' ? 'available' : 'idle',
    currentVersion: APP_VERSION,
    available: scene === '65',
    dismissedVersion: v?.version || '1.2.0',
    ...(scene === '65'
      ? {
          latest: {
            version: '1.2.0',
            assetName: 'agy-tasks-v1.2.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases',
            sha256: 'demo',
            size: 340000,
            releaseUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases',
            notes: '示例更新：支持卡片前置操作、批量删除、提示词建单与自动更新。'
          }
        }
      : {})
  })
}
const api: Api = {
  request: async (key, v) => JSON.parse(JSON.stringify((await calls[key]!(v && JSON.parse(JSON.stringify(v)))) ?? null)),
  on: (event, fn) => {
    handlers.set(event, fn)
    return () => handlers.delete(event)
  },
  embedded: scene !== '57'
}

function play(c: Stage) {
  const at = (q: string) => c.root.querySelector(q)!.getBoundingClientRect()
  const more = (id: string) => at(`[data-id="${id}"] .card-t .ib`)
  const draft = { title: '补充运行日志导出功能', desc: '支持按时间范围和服务筛选运行日志，并将筛选结果导出为 CSV 文件。', projectId: 'data-report', workspaceId: 'D:\\work\\data-report' }
  const full = {
    ...draft, images: ['log-list.png', 'export-dialog.png'],
    accept: [{ text: '导出行数与筛选结果一致', done: false, images: ['csv-result.png'] }, { text: '中文内容无乱码', done: false }]
  }
  const later = (fn: () => void, ms = 60) => setTimeout(fn, ms)
  const both = (id: 'archive' | null, modal: Parameters<Stage['setModal']>[0]) => (c.setDrawer(id), c.setModal(modal))
  const choose = (label: string, init: object = draft) => {
    c.setModal({ type: 'new', init })
    later(() => c.root.querySelector<HTMLElement>(`.modal [aria-label=${label}]`)!.click())
  }
  const mark = (id: string, p: Partial<Task>, r: Partial<Run>, e: FeedItem) => {
    const t = need(id)
    Object.assign(t, p)
    Object.assign(t.run!, r)
    t.run!.feed.unshift(e)
    push(t)
  }
  const go: Record<string, () => void> = {
    '01': () => c.setView('list'),
    '02': () => c.setView('timeline'),
    '03': () => c.setModal({ type: 'new', init: { ...full, model: 'gemini-4-hydrogen', effort: 'high' } }),
    '04': () => choose('项目'),
    '05': () => {
      choose('项目')
      later(() => {
        const el = c.root.querySelector<HTMLInputElement>('.psearch input')!
        el.value = '服务'
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }, 120)
    },
    '06': () => choose('执行位置'),
    '07': () => choose('模型'),
    '08': () => choose('权限'),
    '09': () => c.setModal({ type: 'new', init: { ...draft, access: 'full' } }),
    '10': () => c.setPop({ type: 'quick', anchor: at('.col-h .ib') }),
    '11': () => c.setModal({ type: 'run', id: 't34' }),
    '12': () => c.setModal({ type: 'run', id: 't31' }),
    '13': () => c.setModal({ type: 'run', id: 't31' }),
    '14': () => {},
    '15': () => c.setModal({ type: 'chat', id: 't28' }),
    '16': () => {},
    '17': () => c.setModal({ type: 'chat', id: 't33' }),
    '18': () =>
      mark(
        't33',
        { status: 'pending', reason: 'question' },
        {
          ask: '过期时间以哪一份为准？',
          request: {
            id: 'q1', kind: 'question',
            questions: [
              {
                id: 'ttl', title: '过期时间', text: '三个页面设置的过期时间不一样，合并后以哪一份为准？',
                options: [{ name: '统一为 5 秒', note: '与验收标准一致' }, { name: '保留各页面自己的设置', note: '入口合并，过期时间作为参数传入' }]
              }
            ]
          }
        },
        { at: NOW - 6e4, kind: 'ask', text: '等你回答', detail: '过期时间以哪一份为准' }
      ),
    '19': () => {},
    '20': () => {},
    '21': () => c.setModal({ type: 'reject', id: 't30', text: '请补充回滚方案，并标注影响范围。' }),
    '22': () =>
      mark(
        't28',
        { status: 'pending', reason: 'failed', updatedAt: NOW - 2e4 },
        { endedAt: NOW - 2e4, ask: '账号的可用额度已经用完，会话仍然保留。额度恢复后可以继续。' },
        { at: NOW - 2e4, kind: 'fail', text: '执行失败', detail: '额度已用完' }
      ),
    '23': () => {},
    '24': () => {},
    '25': () => {},
    '26': () => {},
    '27': () => c.setPop({ type: 'menu', id: 't32', anchor: more('t32') }),
    '28': () => {
      c.setF({ status: ['running', 'pending'] })
      later(() => c.setPop({ type: 'filter', anchor: at('[data-k=filter]') }))
    },
    '29': () => c.setF({ q: '日志' }),
    '30': () => c.setModal({ type: 'edit', id: 't31' }),
    '31': () => c.setModal({ type: 'new', schedule: true, init: { ...draft, start: '2026-01-15', due: '2026-01-18' } }),
    '32': () => c.setDrawer('archive'),
    '33': () => c.setModal({ type: 'policy' }),
    '34': () => both('archive', { type: 'restore', id: 't23' }),
    '35': () => c.setModal({ type: 'stop', id: 't28' }),
    '36': () => c.setModal({ type: 'delete', id: 't34' }),
    '37': () => c.setModal({ type: 'tidy', id: 't32' }),
    '38': () => c.x.accept(view(need('t30'))),
    '40': () => choose('项目', {}),
    '58': () => {
      choose('项目')
      later(() => c.root.querySelector<HTMLElement>('.pfoot')!.click(), 120)
    },
    '43': () => {},
    '59': () => c.setPop({ type: 'help', anchor: at('[data-k=help]') }),
    '60': () => c.setModal({ type: 'feedback' }),
    '44': () => c.setModal({ type: 'about' }),
    '45': () => c.setView('inbox'),
    '46': () => c.setView('inbox'),
    '47': () =>
      mark(
        't30',
        { status: 'running', reason: undefined },
        { outside: true, startedAt: NOW - 34e3, endedAt: undefined, ask: undefined, now: '正在终端里进行' },
        { at: NOW - 3e4, kind: 'reply', text: '你在终端里继续了会话' }
      ),
    '48': () => c.setPop({ type: 'priority', id: 't28', anchor: more('t28') }),
    '51': () => c.setModal({ type: 'folder' }),
    '52': () => {
      c.setModal({ type: 'folder' })
      later(() => [...c.root.querySelectorAll<HTMLElement>('.folders .btn')].find((b) => b.textContent === '浏览文件夹')!.click())
    },
    '53': () => c.setF({ project: ['data-report'] }),
    '54': () => {
      c.setF({ project: ['shop-web'] })
      later(() => c.setPop({ type: 'filter', anchor: at('[data-k=filter]') }))
    },
    '61': () => c.setModal({ type: 'prompt' }),
    '62': () => c.setModal({ type: 'defaults' }),
    '63': () => {
      c.root.querySelector<HTMLElement>('[data-k=batch]')?.click()
      later(() => {
        c.root.querySelector<HTMLElement>('[data-id="t31"] .ck')?.click()
        c.root.querySelector<HTMLElement>('[data-id="t34"] .ck')?.click()
      }, 80)
    },
    '64': () => c.setModal({ type: 'deleteMany', ids: ['t31', 't34'] }),
    '65': () => c.setModal({ type: 'about' })
  }
  go[scene]?.()
}

function Prototype() {
  const small = params.get('size') === 'small'
  const app = <App api={api} stage={play} />
  const cls = ['bare', 'framed'].filter((k) => params.has(k)).join(' ')
  return (
    <div class={`pt ${cls}${small ? ' small' : ''}`}>
      {!params.has('bare') && <Bar scenes={SCENES} scene={scene} dark={dark} small={small} />}
      <div class="pt-win">{params.has('only') ? app : scene === '56' ? <Terminal /> : scene === '57' ? <Browser waits={tasks.filter((t) => t.status === 'pending').length}>{app}</Browser> : <Client side={scene === '55'}>{app}</Client>}</div>
    </div>
  )
}
render(<Prototype />, document.getElementById('app')!)
