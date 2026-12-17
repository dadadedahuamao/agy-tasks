// 用构建产物跑通插件入口、后台和测试用的 agy。先执行 npm run build
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, readFileSync, renameSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { repo, temp, until, wait } from './helpers.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const plugin = path.join(root, 'plugins/agy-tasks')
const open: { close(): void }[] = []
after(() => open.forEach((o) => o.close()))

function client(env: Record<string, string>, cwd = plugin) {
  const p = spawn(process.execPath, ['./dist/server.mjs'], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'inherit'] })
  const waits = new Map<number, (m: any) => void>()
  let buf = ''
  let id = 0
  p.stdout.setEncoding('utf8').on('data', (d: string) => {
    const l = (buf += d).split('\n')
    buf = l.pop()!
    for (const x of l) {
      const m = JSON.parse(x)
      waits.get(m.id)?.(m)
    }
  })
  const rpc = (method: string, params?: unknown) =>
    new Promise<any>((ok) => {
      waits.set(++id, ok)
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
    })
  const tool = async (name: string, args: unknown = {}) => (await rpc('tools/call', { name, arguments: args })).result
  const c = { rpc, tool, close: () => void p.stdin.end() }
  open.push(c)
  return c
}

test('插件入口、后台和执行', { skip: !existsSync(path.join(plugin, 'dist/server.mjs')) && '还没有构建' }, async () => {
  const home = temp()
  const env = { AGY_TASKS_HOME: home, AGY_TASKS_AGY: path.join(root, 'test/agy.mjs'), AGY_TASKS_GEMINI: home, FAKE_ROOT: repo(), FAKE_STATE: path.join(home, 'threads.json') }
  const a = client(env)
  const init = (await a.rpc('initialize', { protocolVersion: '2025-06-18' })).result
  assert.equal(init.protocolVersion, '2025-06-18')
  const { tools } = (await a.rpc('tools/list')).result
  const board = tools.find((t: any) => t.name === 'open_board')
  assert.deepEqual(board._meta['com.google.antigravity/ui'].entrypoints.map((e: any) => e.type), ['global', 'aux_pane'])
  const page = (await a.rpc('resources/read', { uri: board._meta.ui.resourceUri })).result.contents[0]
  assert.equal(page.mimeType, 'text/html;profile=mcp-app')
  assert.ok(!/<script[^>]+src=|<link/.test(page.text), '页面不依赖外部文件')
  assert.equal((await a.rpc('nope')).error.code, -32601)

  // 两个入口同时启动时共用一个后台
  const b = client(env)
  const read = async (c: typeof a, method: string, params = {}) => (await c.tool('board_read', { method, params })).structuredContent
  const [x, y] = await Promise.all([read(a, 'snapshot'), read(b, 'snapshot')])
  assert.deepEqual([x.value.projects, y.value.tasks], [[], []])
  assert.match((await read(a, 'task.delete', { id: 'x' })).error.message, /不支持的读取/)

  const made = await a.tool('create_task', { title: '修复分页', description: '需要授权', project: env.FAKE_ROOT, acceptance: ['不重复'], access: 'ask', run: true })
  assert.ok(!made.isError, JSON.stringify(made))
  assert.equal(made.structuredContent.code, 'AGY-001')
  const of = async () => (await read(b, 'snapshot')).value.tasks[0]
  let t: any
  await until(async () => (t = await of()).run?.request, 15e3)
  const changes = await read(b, 'events', { since: y.value.seq })
  assert.ok(changes.value.list.some((c: any) => c[0] === 'task'))
  assert.match((await a.tool('list_tasks', { status: 'pending' })).structuredContent.tasks[0].waiting_for, /pnpm add lru-cache/)

  // 关闭全部入口，后台继续执行，重新打开后能接着看到
  await b.tool('board_call', { method: 'task.decide', params: { id: t.id, request: t.run.request.id, decision: 'allow' } })
  a.close()
  b.close()
  await wait(1500)
  const c = client(env)
  await until(async () => (t = (await read(c, 'snapshot')).value.tasks[0]).status === 'pending', 15e3)
  assert.equal(t.reason, 'review')
  assert.match((await c.tool('create_task', { title: 'x', project: '没有的项目' })).content[0].text, /请指定项目/)
})

test('运行时不占用安装目录，可以直接升级', { skip: !existsSync(path.join(plugin, 'dist/server.mjs')) && '还没有构建' }, async () => {
  const home = temp()
  const at = path.join(home, 'installed')
  cpSync(plugin, at, { recursive: true })
  const a = client({ AGY_TASKS_HOME: home, AGY_TASKS_AGY: path.join(root, 'test/agy.mjs'), AGY_TASKS_GEMINI: home, FAKE_ROOT: repo(), FAKE_STATE: path.join(home, 'threads.json') }, at)
  assert.ok(!(await a.tool('list_tasks')).isError)
  renameSync(at, at + '-old')
  renameSync(at + '-old', at)
})

test('后台随会话一起被结束时，其他会话接管并接着执行', { skip: !existsSync(path.join(plugin, 'dist/server.mjs')) && '还没有构建' }, async () => {
  const home = temp()
  const env = { AGY_TASKS_HOME: home, AGY_TASKS_AGY: path.join(root, 'test/agy.mjs'), AGY_TASKS_GEMINI: home, FAKE_ROOT: repo(), FAKE_STATE: path.join(home, 'threads.json') }
  const a = client(env)
  const b = client(env)
  const snap = async () => (await b.tool('board_read', { method: 'snapshot', params: {} })).structuredContent?.value
  const pids = () => [...readFileSync(path.join(home, 'daemon.log'), 'utf8').matchAll(/进程 (\d+)/g)].map((m) => Number(m[1]))
  await snap()
  // 第一轮要很久，接管后的一轮很快结束
  assert.ok(!(await a.tool('create_task', { title: '慢任务', description: '慢慢做', project: env.FAKE_ROOT, run: true })).isError)
  await until(async () => /step/.test((await snap()).tasks[0].run.now), 15e3)
  await wait(500)
  a.close()
  process.kill(pids()[0]!, 'SIGKILL')
  await until(() => pids().length > 1, 15e3)
  let t: any
  await until(async () => (t = (await snap())?.tasks[0])?.status === 'pending' && t.reason === 'review', 20e3)
  assert.equal(pids().length, 2)
  const d = (await b.tool('board_read', { method: 'detail', params: { id: t.id } })).structuredContent.value
  assert.ok(d.feed.some((f: any) => f.text === '自动接着执行'), JSON.stringify(d.feed))
})

test('客户端左侧栏的看板页面：核对口令，转发请求，接管整页入口', { skip: !existsSync(path.join(plugin, 'dist/page.mjs')) && '还没有构建' }, async () => {
  const home = temp()
  const base = { AGY_TASKS_HOME: home, AGY_TASKS_AGY: path.join(root, 'test/agy.mjs'), AGY_TASKS_GEMINI: home, FAKE_ROOT: repo(), FAKE_STATE: path.join(home, 'threads.json') }
  const config = JSON.parse(readFileSync(path.join(plugin, 'sidecars/board/sidecar.json'), 'utf8'))
  assert.equal(config.ui_config.views[0].entrypoint, 'SIDECAR_UI_ENTRYPOINT_SIDEBAR')
  const port = 20000 + Math.floor(Math.random() * 20000)
  const p = spawn(process.execPath, config.args, {
    cwd: path.join(plugin, 'sidecars/board'), stdio: 'ignore',
    env: { ...process.env, ...base, ANTIGRAVITY_SIDECAR_WEB_PORT: String(port), ANTIGRAVITY_SIDECAR_UI_TOKEN: 'pass', ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:9', ANTIGRAVITY_CSRF_TOKEN: 'secret' }
  })
  open.push({ close: () => void p.kill() })
  const at = `http://127.0.0.1:${port}`
  await until(() => fetch(at).then(() => true, () => false), 15e3)
  assert.equal((await fetch(at + '/')).status, 401)
  const page = await fetch(at + '/?token=pass')
  assert.match(await page.text(), /<div id="app">/)
  assert.match(page.headers.get('content-security-policy')!, /default-src 'none'/)
  const call = async (method: string, token = 'pass') => fetch(at + '/call', { method: 'POST', headers: { 'x-sidecar-token': token }, body: JSON.stringify({ method }) })
  assert.equal((await call('snapshot', 'x')).status, 401)
  const snap = (await (await call('snapshot')).json()) as any
  assert.deepEqual([snap.value.tasks, snap.value.client], [[], 'on'])
  assert.match(((await (await call('client.hello')).json()) as any).error.message, /不支持/)

  // 页面开着时，左侧栏不再出现第二个看板
  const c = client(base)
  await c.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: { extensions: { 'io.modelcontextprotocol/ui': {} } } })
  const entries = async () => (await c.rpc('tools/list')).result.tools[0]._meta['com.google.antigravity/ui'].entrypoints.map((e: any) => e.type)
  assert.deepEqual(await entries(), ['global', 'aux_pane'])
  const stop = new AbortController()
  void fetch(at + '/hold', { method: 'POST', headers: { 'x-sidecar-token': 'pass' }, signal: stop.signal }).catch(() => {})
  await until(async () => (await entries()).length === 1, 5000)
  stop.abort()
})
