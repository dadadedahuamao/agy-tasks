import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs'
import { get as get2 } from 'node:http'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import type { Task, TaskView } from '../src/shared/types.ts'
import { locate } from '../src/service/acp.ts'
import { Feed, makeApi } from '../src/service/api.ts'
import { fileKV, secret, socketPath } from '../src/service/files.ts'
import { browse, clientProjects } from '../src/service/folders.ts'
import * as git from '../src/service/git.ts'
import { Images } from '../src/service/images.ts'
import { Store } from '../src/service/store.ts'
import { Web } from '../src/service/web.ts'
import { newer } from '../src/service/wire.ts'
import { git as run, memory, repo, setup, temp } from './helpers.ts'
// @ts-ignore 测试用的假 agy 没有类型
import { World } from './agy.mjs'

const make = (no: number, o: Partial<Task> = {}) => ({ id: 't' + no, no, title: 'x', status: 'todo', updatedAt: no, ...o }) as Task

test('任务写入文件后能完整读回，归档任务合并存放', async () => {
  const dir = temp()
  const a = new Store(fileKV(dir))
  await a.load()
  assert.deepEqual([a.takeNo(), a.takeNo()], [1, 2])
  a.put(make(1))
  a.put(make(2, { archivedAt: 5 }))
  a.put(make(3, { archivedAt: 5 }), true)
  a.settings = { autoArchiveDays: 3, archiveChatWithTask: true }
  a.folders = ['/w']
  a.saveMeta()
  await a.flush()
  assert.deepEqual(readdirSync(dir).sort(), ['arc~1.json', 'meta.json', 'task~t1.json'])
  const b = new Store(fileKV(dir))
  await b.load()
  assert.deepEqual([...b.tasks.keys()].sort(), ['t1', 't2', 't3'])
  assert.equal(b.settings.autoArchiveDays, 3)
  assert.deepEqual(b.folders, ['/w'])
  assert.equal(b.takeNo(), 4)
  b.remove('t2')
  await b.flush()
  assert.deepEqual(((await fileKV(dir).get('arc:1')) as Task[]).map((t) => t.id), ['t3'])
})

test('写入失败后重试，数据版本更新时只读', async () => {
  const kv = memory()
  const s = new Store(kv)
  await s.load()
  kv.fail = true
  s.put(make(1))
  await s.flush()
  assert.match(s.lastError, /disk full/)
  kv.fail = false
  s.retry()
  await s.flush()
  assert.equal(s.lastError, '')
  assert.ok(kv.data.has('task:t1'))
  kv.data.set('meta', { version: 99 })
  const r = new Store(kv)
  await r.load()
  assert.ok(r.readOnly)
})

test('口令只生成一次，不同数据目录使用不同地址', async () => {
  const dir = temp()
  const [a, b] = await Promise.all([secret(dir), secret(dir)])
  assert.equal(a, b)
  assert.equal(a.length, 48)
  assert.notEqual(socketPath(dir), socketPath(dir + 'x'))
})

test('变化按序号取回，同一任务只取最新', () => {
  const f = new Feed()
  const at = f.last
  const view = (id: string, title: string) => ({ id, title }) as TaskView
  f.push('task', view('a', '1'))
  f.push('task', view('b', '1'))
  f.push('task', view('a', '2'))
  const r = f.since(at)
  assert.deepEqual(r.list.map((c) => (c[1] as TaskView).title), ['1', '2'])
  assert.deepEqual(f.since(r.seq), { seq: r.seq, list: [] })
  f.push('removed', { id: 'a' })
  assert.deepEqual(f.since(r.seq).list, [['removed', { id: 'a' }]])
  assert.ok(f.since(1).reset && f.since(f.last + 5).reset && f.since(undefined).reset)
})

test('图片分段上传、读取和清理', async () => {
  const root = temp()
  const s = new Images(path.join(root, 'images'))
  const raw = Buffer.from('p'.repeat(300e3))
  const all = 'data:image/webp;base64,AA==\n' + raw.toString('base64')
  const n = Math.ceil(all.length / 256e3)
  let id: string | null = null
  for (let i = 0; i < n; i++) id = await s.put({ key: 'k', i, n, type: 'image/png', data: all.slice(i * 256e3, (i + 1) * 256e3) })
  assert.match(id!, /\.png$/)
  assert.equal(await s.thumb(id!), 'data:image/webp;base64,AA==')
  const parts = []
  for (let i = 0, m = 1; i < m; i++) {
    const p = (await s.read(id!, i))!
    m = p.n
    parts.push(p.data)
  }
  assert.ok(Buffer.from(parts.join(''), 'base64').equals(raw))
  await assert.rejects(s.put({ key: 'z', i: 1, n: 2, type: 'image/png', data: '' }), /重新添加/)
  assert.throws(() => s.file('../x.png'), /编号/)
  await s.clean(new Set())
  assert.ok(await s.thumb(id!), '新图片保留一天')
  utimesSync(s.file(id!), 1, 1)
  await s.clean(new Set([id!]))
  assert.ok(await s.thumb(id!))
  await s.clean(new Set())
  assert.equal(await s.thumb(id!), null)
})

test('Git：变更排除启动前的改动，列出工作树', async () => {
  const dir = repo()
  writeFileSync(path.join(dir, '说明.md'), 'a\nb\n')
  run(dir, 'add', '.')
  run(dir, 'commit', '-qm', 'y')
  writeFileSync(path.join(dir, 'src/a.ts'), 'a\n2\n')
  const base = await git.head(dir)
  const before = git.baselineOf((await git.changes(dir, base))!)
  writeFileSync(path.join(dir, '说明.md'), 'a\nc\nd\n')
  writeFileSync(path.join(dir, 'new.ts'), 'x\ny')
  assert.deepEqual(git.sinceBaseline((await git.changes(dir, base))!, before), [{ path: '说明.md', add: 2, del: 1 }, { path: 'new.ts', add: 2, del: 0 }])
  const root = temp()
  const one = await git.addTree(dir, path.join(root, 'w'), 'agy/t-1')
  const two = await git.addTree(dir, path.join(root, 'w'), 'agy/t-1')
  assert.deepEqual([one.branch, two.branch], ['agy/t-1', 'agy/t-1-2'])
  assert.deepEqual((await git.trees(dir))!.map((t) => t.branch), ['main', 'agy/t-1', 'agy/t-1-2'])
  assert.equal(await git.trees(temp()), null)
})

test('版本比较', () => {
  assert.ok(newer('0.2.0', '0.1.9') && newer('1.0.0', '0.9.9') && !newer('0.1.0', '0.1.0') && !newer('0.1.0', '0.2.0'))
})

test('浏览文件夹，读取客户端里的项目', async () => {
  const root = temp()
  for (const d of ['b', 'a10', 'a2', '.hidden', 'node_modules']) mkdirSync(path.join(root, d))
  repo(path.join(root, 'code'))
  writeFileSync(path.join(root, 'x.txt'), '')
  const l = await browse(root, (p) => p.endsWith('b'))
  assert.deepEqual(l.list.map((f) => [f.name, f.git, !!f.added]), [['a2', false, false], ['a10', false, false], ['b', false, true], ['code', true, false]])
  assert.equal(l.parent, path.dirname(root))
  assert.equal((await browse(`"${root}"`, () => false)).path, root, '可以带引号')
  await assert.rejects(browse(path.join(root, 'none'), () => false), /没有这个文件夹/)
  await assert.rejects(browse(path.join(root, 'x.txt'), () => false), /不是文件夹/)
  if (process.platform === 'win32') assert.ok((await browse('', () => false)).list.some((d) => d.path === 'C:\\'))

  const home = temp()
  mkdirSync(path.join(home, 'config/projects'), { recursive: true })
  const put = (n: string, v: unknown) => writeFileSync(path.join(home, 'config/projects', n + '.json'), typeof v === 'string' ? v : JSON.stringify(v))
  put('a', { id: 'a', name: '商城', projectResources: { resources: [{ gitFolder: { folderUri: pathToFileURL(root).href } }, { folder: { folderUri: pathToFileURL(home).href } }] } })
  put('b', { id: 'b', name: '没有文件夹', projectResources: {} })
  put('c', { id: 'c', name: '已归档', archived: true, projectResources: { resources: [{ folder: { folderUri: pathToFileURL(root).href } }] } })
  put('d', '{坏的')
  process.env.AGY_TASKS_GEMINI = home
  assert.deepEqual(await clientProjects(), [{ id: 'a', name: '商城', roots: [root, home] }])
  delete process.env.AGY_TASKS_GEMINI
})

test('网页只接受自己打开的页面', async () => {
  const page = path.join(temp(), 'board.html')
  writeFileSync(page, '<p>看板</p>')
  const web = new Web({ key: 'k', page, log: () => {}, call: async (method, p) => (method === 'bad' ? Promise.reject(Object.assign(new Error('坏了'), { code: 'x' })) : { method, p }) })
  const url = await web.url()
  const at = web.address
  const get = (u: string, headers = {}) => fetch(u, { redirect: 'manual', headers })
  assert.equal((await get(at)).status, 403)
  const first = await get(url)
  assert.equal(first.status, 302)
  const cookie = first.headers.get('set-cookie')!.split(';')[0]!
  assert.match(first.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/)
  assert.equal((await get(url)).headers.get('set-cookie'), null, '口令只能用一次')
  const ok = await get(at, { cookie })
  assert.equal(await ok.text(), '<p>看板</p>')
  assert.match(ok.headers.get('content-security-policy')!, /default-src 'none'/)
  const post = (headers: Record<string, string>, body: unknown = { method: 'm', params: { a: 1 } }) => fetch(at + 'call', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: at.slice(0, -1), cookie, ...headers } })
  assert.deepEqual(await (await post({})).json(), { value: { method: 'm', p: { a: 1 } } })
  assert.deepEqual(await (await post({}, { method: 'bad' })).json(), { error: { message: '坏了', code: 'x' } })
  assert.equal((await post({ origin: 'http://evil.test' })).status, 403)
  assert.equal((await post({ cookie: '' })).status, 403)
  assert.equal((await post({ 'content-type': 'text/plain' })).status, 403)
  const other = await new Promise<number>((r) => get2({ host: '127.0.0.1', port: new URL(at).port, headers: { host: 'evil.test', cookie } }, (x) => r(x.statusCode!)))
  assert.equal(other, 403)
  web.close()
})

test('指定的 agy 不存在时，使用正常安装的', async () => {
  const dir = temp()
  const exe = path.join(dir, process.platform === 'win32' ? 'agy.exe' : 'agy')
  writeFileSync(exe, '')
  const env = { PATH: dir, LOCALAPPDATA: temp() }
  if (process.platform === 'win32') assert.deepEqual(await locate({ ...env, AGY_TASKS_AGY: path.join(dir, 'none.exe') }), [exe])
  assert.deepEqual(await locate({ ...env, AGY_TASKS_AGY: exe }), [exe])
})

test('任务保存后，再打开页面不会重新出现填好的弹窗', async () => {
  const { s, input } = await setup()
  const api = makeApi(s, new Feed())
  await api('ui.save', { where: 'web', view: 'list', modal: { type: 'new', init: { title: 'x' } } })
  await api('task.save', { ...input({ title: 'x' }), where: 'web' })
  assert.deepEqual(s.ui, { web: { view: 'list', modal: null } })
})

test('只提供 Gemini 模型，agy 默认用其他模型时在对话里新建也换成 Gemini', async () => {
  const world = new World(repo())
  world.model = 'other'
  const { s, store, sent, input } = await setup({ world })
  assert.deepEqual(s.agy.models.map((m) => m.name), ['Gemini m-fast', 'Gemini m-deep', 'Gemini m-plain'])
  assert.equal(s.agy.model, 'other')
  assert.ok(!sent('session/set_config_option').some((p: { value: string }) => ['other', 'gemini-orch'].includes(p.value)), '不为筛掉的模型读取推理强度')
  const api = makeApi(s, new Feed())
  const only = () => [...store.tasks.values()].at(-1)!
  await api('tool.create', { title: '一', project: world.root })
  assert.equal(only().model, 'm-fast')
  // 单次手动指定模型仅影响当前任务，不改写默认设置
  await s.save(input({ model: 'm-deep', effort: 'low' }))
  await api('tool.create', { title: '二', project: world.root })
  assert.deepEqual([only().model, only().effort], ['m-fast', undefined], '未保存默认设置时单次修改不影响后续建单')
  // 显式保存默认设置后，对话建单自动应用默认配置
  await api('settings.save', { taskDefaults: { model: 'm-deep', effort: 'low' } })
  await api('tool.create', { title: '三', project: world.root })
  assert.deepEqual([only().model, only().effort], ['m-deep', 'low'], '保存默认设置后在对话建单中自动生效')
})
