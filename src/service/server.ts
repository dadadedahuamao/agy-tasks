// 插件入口：把看板页面和工具提供给 agy，实际工作交给后台
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { appendFile, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { READS } from '../shared/methods.ts'
import { dataDir } from './files.ts'
import { daemonScript, lines, Wire } from './wire.ts'

const dist = path.dirname(fileURLToPath(import.meta.url))
const wire = new Wire(dataDir(), daemonScript(dist), APP_VERSION)
/** 计算看板页面内容短指纹，避免客户端强缓存过期 HTML */
const boardHash = (() => {
  try {
    return createHash('sha256').update(readFileSync(path.join(dist, 'board.html'))).digest('hex').slice(0, 8)
  } catch {
    return 'live'
  }
})()
// 启动时的工作目录是插件自己的安装目录。Windows 不能移动正在使用的目录，不离开就无法升级和卸载
process.chdir(os.homedir())
const BOARD = `ui://agy-tasks/board-${APP_VERSION}-${boardHash}.html`
const PAGE = 'text/html;profile=mcp-app'
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
/** 能在对话旁边显示页面的客户端会声明这项能力。终端里没有，改为打开浏览器 */
let shows = false

const call = (description: string) => ({ type: 'object', properties: { method: { type: 'string', description }, params: { type: 'object', additionalProperties: true } }, required: ['method'] })
const appOnly = { ui: { resourceUri: BOARD, visibility: ['app'] } }
const tools = [
  {
    name: 'open_board', title: '任务看板',
    description: '打开任务看板，查看和管理各个项目的任务。用户想看看板、任务进度或等待处理的事项时使用。',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: '当前工作目录的完整路径。传入后看板会包含这个项目并优先显示它' } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: BOARD },
      'com.google.antigravity/ui': { entrypoints: [{ type: 'global', title: '任务看板' }, { type: 'aux_pane', title: '任务看板', hideFloatingComposer: true }] }
    }
  },
  {
    name: 'create_task', title: '新建任务',
    description: '在任务看板里新建一项任务。支持按条目批量逐项建单；建单时不查库、不搜代码、不预设结论，标题写对象和目标，描述用一句话写清交付物和必要约束；只有用户明确要求立即执行时才把 run 设为 true',
    inputSchema: {
      type: 'object', required: ['title'],
      properties: {
        title: { type: 'string', description: '简短任务标题，写明对象和要做的事，不预设结论' },
        description: { type: 'string', description: '一句话写清范围、交付物和必要约束，不提前写分析或方案' },
        project: { type: 'string', description: '项目名称或目录。用户没有说明时传当前工作目录的完整路径' },
        acceptance: { type: 'array', items: { type: 'string' }, description: '用户明确给出的验收标准，未提及则不填' },
        priority: { type: 'string', enum: ['urgent', 'high', 'normal', 'low'], description: '任务优先级，不填则使用默认设置' },
        model: { type: 'string', description: '指定执行模型，不填则使用默认设置' },
        effort: { type: 'string', description: '指定推理强度，不填则使用默认设置' },
        access: { type: 'string', enum: ['ask', 'edit', 'auto', 'full'], description: '执行权限；未明确要求受限时不要传此字段，默认沿用看板默认设置（默认完全放行）' },
        start: { type: 'string', description: '开始日期，格式 2026-01-31' },
        due: { type: 'string', description: '截止日期，格式 2026-01-31' },
        worktree: { type: 'boolean', description: '是否在独立的 Git 工作树里执行' },
        run: { type: 'boolean', description: '创建后立即交给 agy 执行' },
        sessionId: { type: 'string', description: '已有 agy 会话编号（支持纯 ID 或 conversation://*）；传入后直接绑定追踪该会话，不发送新消息、不打断原会话执行' }
      }
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'list_tasks', title: '查看任务',
    description: '列出任务看板里的任务和状态。',
    inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['todo', 'running', 'pending', 'done'], description: '只看某种状态：未开始、进行中、待处理、已完成' } } },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  { name: 'board_read', title: '读取看板', description: '供看板界面读取数据。', inputSchema: call('读取的内容'), annotations: { readOnlyHint: true, openWorldHint: false }, _meta: appOnly },
  { name: 'board_call', title: '操作看板', description: '供看板界面执行用户的操作。', inputSchema: call('执行的操作'), annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }, _meta: appOnly }
]

/**
 * 客户端支持插件页面时，左侧栏的看板由 page.ts 提供，只有它能跳转到会话。
 * 这时不再声明整页入口，避免左侧栏出现两个看板；客户端没有加载插件页面时自动恢复
 */
let paged = false
const startedAt = Date.now()
const WAIT_PAGE = 6e4
const listed = () => (paged ? tools.map((t) => (t.name === 'open_board' ? { ...t, _meta: { ...t._meta, 'com.google.antigravity/ui': { entrypoints: (t._meta as any)['com.google.antigravity/ui'].entrypoints.filter((e: { type: string }) => e.type !== 'global') } } } : t)) : tools)
/** 核对左侧栏的看板由谁提供，有变化时返回 true。启动后的一分钟内沿用上次的结果，等页面加载 */
async function checkPage() {
  const s = await Promise.race([wire.call('client.hello', hello()), new Promise<undefined>((ok) => setTimeout(ok, 5000))]).catch(() => undefined)
  if (!s) return false
  const next = !!(s.page || (s.before && Date.now() - startedAt < WAIT_PAGE))
  const changed = next !== paged
  paged = next
  return changed
}
/** 客户端启动插件进程时可能带上会话服务的地址，有的话一并报给后台 */
const hello = () => ({ address: process.env.ANTIGRAVITY_LS_ADDRESS, token: process.env.ANTIGRAVITY_CSRF_TOKEN, exe: process.env.ANTIGRAVITY_AGENTAPI_EXE })

const text = (s: string) => [{ type: 'text', text: s }]
/** 在终端里也能看懂的任务概况 */
async function summary() {
  const { tasks } = await wire.call('tool.list', {})
  const count = (s: string) => tasks.filter((t: { status: string }) => t.status === s).length
  const waits = tasks.filter((t: { status: string }) => t.status === '待处理')
  return [
    `进行中 ${count('进行中')} 项，待处理 ${waits.length} 项，未开始 ${count('未开始')} 项。`,
    ...waits.slice(0, 5).map((t: { code: string; title: string; project: string }) => `等你处理：${t.code} ${t.title}（${t.project}）`)
  ].join('\n')
}
async function open(args: Record<string, any>) {
  const dir = typeof args.project === 'string' ? args.project.trim() : ''
  // 传来的目录不存在等情况不影响打开看板
  const project = dir ? await wire.call('project.add', { path: dir }).then((r) => r.id as string, () => undefined) : undefined
  if (shows) return { content: text('任务看板已经打开。\n' + (await summary())), structuredContent: { project } }
  const { url } = await wire.call('web.open', {})
  return { content: text(`任务看板已经在浏览器里打开：${url}\n${await summary()}`), structuredContent: { project } }
}
async function run(name: string, args: Record<string, any>) {
  if (name === 'board_read' || name === 'board_call') {
    const method = String(args.method ?? '')
    try {
      if ((name === 'board_read' && !READS.has(method)) || method.startsWith('client.')) throw new Error('不支持的读取 ' + method)
      return { content: [], structuredContent: { value: await wire.call(method, args.params) } }
    } catch (e) {
      const { message, code } = e as Error & { code?: string }
      return { content: text(message), structuredContent: { error: { message, code } } }
    }
  }
  try {
    if (name === 'open_board') return await open(args)
    const method = { create_task: 'tool.create', list_tasks: 'tool.list' }[name]
    if (!method) throw Object.assign(new Error('没有这个工具 ' + name), { rpc: -32602 })
    const r = await wire.call(method, args)
    return { content: text(JSON.stringify(r)), structuredContent: r }
  } catch (e) {
    if ((e as { rpc?: number }).rpc) throw e
    return { isError: true, content: text((e as Error).message) }
  }
}

const handlers: Record<string, (p: any) => unknown> = {
  initialize: (p) => {
    const c = p?.capabilities ?? {}
    shows = !!(c.extensions?.['io.modelcontextprotocol/ui'] ?? c.experimental?.['io.modelcontextprotocol/ui'])
    // 排查问题时记录客户端声明的能力
    if (process.env.AGY_TASKS_DEBUG) void appendFile(process.env.AGY_TASKS_DEBUG, JSON.stringify({ ...p, argv: process.argv, exec: process.execPath, cwd: process.cwd(), env: Object.keys(process.env) }) + '\n').catch(() => {})
    return {
      protocolVersion: VERSIONS.includes(p?.protocolVersion) ? p.protocolVersion : VERSIONS[0],
      capabilities: { tools: { listChanged: true }, resources: {} },
      serverInfo: { name: 'agy-tasks', title: '任务看板', version: APP_VERSION }
    }
  },
  ping: () => ({}),
  'tools/list': async () => {
    if (shows) await checkPage()
    return { tools: listed() }
  },
  'tools/call': (p) => run(p.name, p.arguments ?? {}),
  'resources/list': () => ({ resources: [{ uri: BOARD, name: '任务看板', mimeType: PAGE }] }),
  'resources/templates/list': () => ({ resourceTemplates: [] }),
  'resources/read': async (p) => {
    if (p.uri !== BOARD) throw Object.assign(new Error('没有这个资源'), { rpc: -32002 })
    return { contents: [{ uri: BOARD, mimeType: PAGE, text: await readFile(path.join(dist, 'board.html'), 'utf8'), _meta: { ui: { prefersBorder: false } } }] }
  }
}
const send = (o: unknown) => void process.stdout.write(JSON.stringify(o) + '\n')
lines(process.stdin, async (m) => {
  if (m.id === undefined || !m.method) return
  const fn = Object.hasOwn(handlers, m.method) ? handlers[m.method] : undefined
  if (!fn) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } })
  try {
    send({ jsonrpc: '2.0', id: m.id, result: await fn(m.params) })
  } catch (e) {
    send({ jsonrpc: '2.0', id: m.id, error: { code: (e as { rpc?: number }).rpc ?? -32603, message: (e as Error).message } })
  }
})
// 左侧栏的看板换了提供方时，通知客户端重新读取入口
setInterval(() => {
  if (shows) void checkPage().then((changed) => changed && send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }))
}, 1e4).unref()
process.stdin.on('end', () => {
  wire.close()
  process.exit(0)
})
process.stdout.on('error', () => process.exit(0))
