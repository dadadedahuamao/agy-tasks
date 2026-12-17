// Antigravity 客户端会话：执行、进度、跳转，以及把以前的命令行会话转过去
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { after, test } from 'node:test'
import { type Client, ClientGone, ClientTalks, type TalkState, toStep, Track } from '../src/service/client.ts'
import { memory, setup, temp, until, wait } from './helpers.ts'

const user = (text: string) => ({ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE', metadata: {}, userInput: { userResponse: text } })
const agent = (response: string, status = 'DONE') => ({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', status: 'CORTEX_STEP_STATUS_' + status, metadata: {}, plannerResponse: { response } })
const tool = (name: string, args: object, status = 'DONE') => ({ type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_' + status, metadata: { toolCall: { id: name + JSON.stringify(args), name, argumentsJson: JSON.stringify(args) } } })
const failed = (text: string) => ({ type: 'CORTEX_STEP_TYPE_ERROR_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE', metadata: {}, errorMessage: { error: { shortError: text } } })

/** 测试用的客户端，会话内容由测试直接修改 */
class Fake implements Client {
  on = true
  page = true
  chats = new Map<string, { title: string; steps: any[]; running: boolean; waiting: boolean; project: string; model?: string }>()
  log: any[] = []
  hello() {}
  project = async (dir: string) => 'p:' + path.basename(dir)
  pick = async (w: { id: string; effort?: string }) => (w.id === 'm-plain' ? [] : [`${w.id}-${w.effort}`])
  async create(v: { title: string; project: string; models: string[]; text: string }) {
    const id = 'c' + (this.chats.size + 1)
    this.log.push(['create', v])
    this.chats.set(id, { title: v.title, project: v.project, model: v.models[0], steps: [user(v.text)], running: true, waiting: false })
    return id
  }
  async send(id: string, text: string, model?: string) {
    this.log.push(['send', id, text, model])
    Object.assign(this.chats.get(id)!, { running: true }).steps.push(user(text))
  }
  list = async () => new Map<string, TalkState>([...this.chats].map(([id, c]) => [id, { running: c.running, waiting: c.waiting, steps: c.steps.length }]))
  steps = async (id: string, from: number) => {
    this.log.push(['steps', id, from])
    return this.chats.get(id)!.steps.slice(from)
  }
  rename = async (id: string, title: string) => void (this.chats.get(id)!.title = title)
  archive = async (id: string, archived: boolean) => {
    this.log.push(['archive', id, archived])
    return true
  }
  remove = async (id: string) => void this.chats.delete(id)
  async adopt(id: string) {
    this.log.push(['adopt', id])
    this.chats.set(id, { title: '', project: '', steps: [user('旧任务'), agent('以前的回复')], running: false, waiting: false })
  }
}
/** 连接着客户端的看板 */
async function online(o: Parameters<typeof setup>[0] = {}) {
  const client = new Fake()
  const x = await setup({ ...o, client })
  x.s.hello({ address: 'localhost:1', token: 't' })
  return { ...x, client }
}

test('任务在客户端会话里执行：名称带编号，进度、等授权、完成和验收都能识别', async () => {
  const x = await online()
  assert.equal(x.s.meta().client, 'on')
  const t = await x.go('第二页重复', { model: 'm-deep', effort: 'high' })
  const chat = x.client.chats.get(t.run!.thread!)!
  assert.equal(chat.title, 'AGY-001 修复分页')
  assert.equal(chat.model, 'm-deep-high')
  assert.match(chat.steps[0].userInput.userResponse, /第二页重复[\s\S]*任务已完成/)
  assert.deepEqual([t.status, t.run!.client, t.run!.outside], ['running', true, true])
  assert.equal(x.sent('session/prompt').length, 0, '不再启动命令行会话')
  assert.deepEqual(x.links, [], '不打开终端')

  chat.steps.push(tool('update_focus', { focus: '检查分页逻辑' }))
  await x.s.follow()
  assert.equal(t.run!.now, '检查分页逻辑')
  chat.steps.push(tool('replace_file_content', { TargetFile: path.join(x.world.root, 'src/a.ts') }), tool('run_command', { CommandLine: 'pnpm test' }, 'RUNNING'))
  await x.s.follow()
  assert.equal(t.run!.now, '运行 pnpm test')
  assert.deepEqual(t.run!.feed.map((f) => f.kind), ['run', 'edit', 'start'])
  await x.s.follow()
  assert.equal(t.run!.feed.length, 3, '同一步不重复计入动态')

  chat.waiting = true
  chat.steps[chat.steps.length - 1] = tool('run_command', { CommandLine: 'pnpm add lru-cache' }, 'WAITING')
  await x.s.follow()
  assert.deepEqual([t.status, t.run!.now], ['running', '等你授权：pnpm add lru-cache'])

  Object.assign(chat, { waiting: false, running: false })
  chat.steps[chat.steps.length - 1].status = 'CORTEX_STEP_STATUS_DONE'
  chat.steps.push(agent('分页已经修好，测试通过。\n\n任务已完成'))
  await x.s.follow()
  assert.deepEqual([t.status, t.reason, t.run!.ask], ['pending', 'review', '分页已经修好，测试通过。'])
  assert.equal(t.run!.messages!.at(-1)!.text, '分页已经修好，测试通过。')

  // 验收后没有新内容时保持完成，用户直接在会话里继续时回到进行中
  x.s.accept(t.id)
  await x.s.follow()
  assert.equal(t.status, 'done')
  chat.steps.push(user('再改一下标题'))
  chat.running = true
  await x.s.follow()
  assert.equal(t.status, 'running')
  assert.equal(t.run!.feed[0]!.text, '你在客户端会话里继续了任务')
})

test('读取进度时只取新的步骤，撤回内容后重新读取', async () => {
  const client = new Fake()
  client.chats.set('c', { title: '', project: '', running: true, waiting: false, steps: [user('a'), agent('b'), agent('写到一半', 'GENERATING')] })
  const track = new Track()
  await track.sync(client, 'c', 3)
  client.chats.get('c')!.steps[2] = agent('写完了')
  await track.sync(client, 'c', 3)
  assert.equal(track.list[2]!.update.content.text, '写完了')
  await track.sync(client, 'c', 3)
  assert.deepEqual(client.log.map((l) => l[2]), [0, 2], '读过并且不再变化的步骤不重复读取')
  client.chats.get('c')!.steps.length = 1
  await track.sync(client, 'c', 1)
  assert.equal(track.list.length, 1)
})

test('客户端会话出错、被停止或被删除时说明原因，继续会话时发到原来的会话', async () => {
  const x = await online()
  const t = await x.go('x', { model: 'm-fast', effort: 'low' })
  const chat = x.client.chats.get(t.run!.thread!)!
  chat.steps.push(failed('RESOURCE_EXHAUSTED'))
  chat.running = false
  await x.s.follow()
  assert.deepEqual([t.status, t.reason], ['pending', 'failed'])
  assert.match(t.run!.ask!, /额度已经用完/)
  assert.equal(t.run!.messages!.filter((m) => m.role === 'error').length, 1)

  await x.s.reply(t.id, '继续')
  assert.deepEqual(x.client.log.at(-1), ['send', t.run!.thread, '继续', 'm-fast-low'])
  assert.equal(t.status, 'running')
  chat.steps.push(tool('run_command', { CommandLine: 'npm test' }, 'CANCELED'))
  chat.running = false
  await x.s.follow()
  assert.equal(t.reason, 'stopped')

  await x.s.reply(t.id, '再试一次')
  await assert.rejects(x.s.stop(t.id), /打开会话后停止/)
  x.client.chats.clear()
  x.clock.t += 6e4
  await x.s.follow()
  assert.equal(t.reason, 'lost')
})

test('刚发出消息、客户端还没有开始时不当作结束', async () => {
  const x = await online()
  const t = await x.go('x')
  x.client.chats.get(t.run!.thread!)!.running = false
  await x.s.follow()
  assert.equal(t.status, 'running')
  x.clock.t += 6e4
  await x.s.follow()
  assert.equal(t.status, 'pending')
})

test('打开会话：跳转到左侧会话，以前的命令行会话先转过去，任务状态不变', async () => {
  const kv = memory()
  const old = await setup({ kv })
  const t0 = await old.go('直接完成')
  await until(() => t0.status === 'pending')
  const before = [t0.status, t0.reason, t0.run!.ask]
  await old.s.dispose()

  // 升级后重新启动，沿用原来的任务数据
  const x = await online({ kv, dir: old.dir, world: old.world })
  const t = x.task(t0.id)
  const r = await x.s.open(t.id, { embedded: true })
  assert.deepEqual(r, { conversation: t.run!.thread, sent: true, title: 'AGY-001 修复分页' })
  assert.deepEqual(x.posts.filter((p) => p[0] === 'jump').map((p) => p[1].conversation), [t.run!.thread])
  assert.equal(x.client.chats.get(t.run!.thread!)!.title, 'AGY-001 修复分页')
  assert.deepEqual(x.links, [], '不打开终端')
  await x.s.follow()
  assert.deepEqual([t.status, t.reason, t.run!.ask], before)

  // 请求就来自左侧栏的看板时由它自己跳转，不再通知其他页面；已经转过的不重复转
  assert.equal((await x.s.open(t.id, { embedded: true, direct: true }))!.sent, true)
  assert.equal(x.posts.filter((p) => p[0] === 'jump').length, 1)
  assert.equal(x.client.log.filter((l) => l[0] === 'adopt').length, 1)
  // 客户端没有看板页面时，告诉用户到左侧栏找哪个会话
  x.client.page = false
  assert.deepEqual(await x.s.open(t.id, { embedded: true }), { conversation: t.run!.thread, sent: false, title: 'AGY-001 修复分页' })
})

test('会话正在别的窗口里打开时不转移', async () => {
  const kv = memory()
  const old = await setup({ kv })
  const t0 = await old.go('直接完成')
  await until(() => t0.status === 'pending')
  await old.s.dispose()
  const x = await online({ kv, dir: old.dir, world: old.world })
  x.files.set(t0.run!.thread!, { at: 1, open: true })
  await assert.rejects(x.s.open(t0.id, { embedded: true }), /别的窗口/)
  assert.equal(x.client.log.filter((l) => l[0] === 'adopt').length, 0)
})

test('客户端关闭后不退回到终端，执行中的任务标为中断，重新打开后按会话内容恢复', async () => {
  const x = await online()
  const t = await x.go('x')
  const chat = x.client.chats.get(t.run!.thread!)!
  x.client.on = false
  assert.equal(x.s.meta().client, 'off')
  await assert.rejects(x.s.open(t.id), /先打开客户端/)
  await assert.rejects(x.s.run((await x.s.save(x.input())).task.id, 'here'), /先打开客户端/)
  await x.s.follow()
  assert.equal(t.status, 'running', '短暂断开不算中断')
  x.clock.t += 12e4
  await x.s.follow()
  assert.deepEqual([t.status, t.reason], ['pending', 'lost'])
  x.client.on = true
  chat.steps.push(agent('做完了。\n\n任务已完成'))
  chat.running = false
  await x.s.follow()
  assert.deepEqual([t.status, t.reason], ['pending', 'review'])
  assert.deepEqual(x.links, [])
})

test('从来没有连接过客户端时仍按命令行的方式执行，客户端里的看板提示重启', async () => {
  const client = new Fake()
  client.on = false
  const x = await setup({ client })
  const t = await x.go('直接完成')
  await until(() => t.status === 'pending')
  assert.equal(t.run!.client, undefined)
  assert.equal(x.s.meta().client, undefined)
  await assert.rejects(x.s.open(t.id, { embedded: true }), /重启 Antigravity 客户端/)
  assert.deepEqual(x.links, [])
  await x.s.open(t.id)
  assert.equal(x.links.length, 1)
})

test('客户端会话跟随任务改名、归档和删除，模型不可用时不建会话', async () => {
  const x = await online()
  const t = await x.go('x')
  const id = t.run!.thread!
  await x.s.save({ ...x.input({ title: '新名称' }), id: t.id })
  assert.equal(x.client.chats.get(id)!.title, 'AGY-001 新名称')
  x.client.chats.get(id)!.running = false
  x.client.chats.get(id)!.steps.push(agent('好了\n\n任务已完成'))
  await x.s.follow()
  x.s.accept(t.id)
  x.s.archive(t.id)
  await until(() => x.client.log.some((l) => l[0] === 'archive' && l[2] === true))
  x.s.restore(t.id)
  await until(() => x.client.log.some((l) => l[0] === 'archive' && l[2] === false))
  assert.deepEqual(x.archivedOps, [])
  assert.equal((await x.s.delete(t.id)).deletedSessions, 1)
  assert.equal(x.client.chats.size, 0)

  const r = await x.s.save(x.input({ model: 'm-plain', run: true }))
  assert.match(r.error!, /没有这个模型/)
  assert.match((await x.s.save(x.input({ worktree: true, run: true }))).error!, /还不能新建工作树/)
  assert.equal(x.client.chats.size, 0)
})

test('绑定客户端里已有的会话，提示词建单也在客户端里进行，图片写明位置', async () => {
  const x = await online()
  x.client.chats.set('mine', { title: '我的会话', project: '', steps: [user('a'), agent('先做第一步')], running: true, waiting: false })
  const { task } = await x.s.save(x.input({ sessionId: 'conversation://mine' }))
  assert.deepEqual([task.status, task.run!.thread, task.run!.client], ['running', 'mine', true])
  assert.equal(x.client.log.filter((l) => l[0] === 'send').length, 0)

  const image = 'a1-b2.png'
  mkdirSync(path.join(x.dir, 'images'), { recursive: true })
  writeFileSync(path.join(x.dir, 'images', image), 'x')
  const w = x.s.workspaces[0]!
  const r = await x.s.startPrompt({ projectId: w.projectId, workspaceId: w.id, status: '执行中', request: '按截图建单', images: [image] }, { access: 'full' })
  assert.equal((r as any).sent, true)
  const made = x.client.log.findLast((l) => l[0] === 'create')[1]
  assert.equal(made.title, '提示词建单 按截图建单')
  assert.ok(made.text.includes('图片 1：' + path.join(x.dir, 'images', image)))
  assert.equal(x.s.store.tasks.size, 1)
})

test('会话步骤的转换', () => {
  assert.equal(toStep(user('你好'), 0).update.sessionUpdate, 'user_message_chunk')
  assert.equal(toStep(agent(''), 1).update, undefined)
  assert.equal(toStep(tool('view_file', { AbsolutePath: 'a' }), 2).update.kind, 'read')
  assert.equal(toStep(tool('run_command', {}, 'WAITING'), 3).waiting, true)
  assert.equal(toStep({ type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_GENERATING', metadata: { toolCall: { name: 'run_command', argumentsJson: '{"Comm' } } }, 4).open, true)
  assert.equal(toStep({ type: 'CORTEX_STEP_TYPE_CHECKPOINT' }, 5).update, undefined)
})

/* ---------- 与客户端的会话服务通信 ---------- */
const open: { close(): void }[] = []
after(() => open.forEach((o) => o.close()))
/** 模拟客户端的会话服务。reply 返回空时按会话不存在处理 */
async function service(reply: (method: string, body: any) => unknown) {
  const calls: [string, any][] = []
  const s = createServer((q, r) => {
    let b = ''
    q.on('data', (d) => (b += d)).on('end', () => {
      if (q.headers['x-antigravity-csrf-token'] !== 'secret') return void r.writeHead(401).end('{"message":"unauthenticated: invalid CSRF token"}')
      const method = q.url!.split('/').at(-1)!
      calls.push([method, JSON.parse(b)])
      const v = reply(method, JSON.parse(b))
      if (v instanceof Error) return void r.writeHead(400).end(JSON.stringify({ message: v.message }))
      if (v === undefined) return void r.writeHead(404).end('{"message":"not_found: missing (error ID: 1a)"}')
      r.end(JSON.stringify(v))
    })
  })
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
  open.push({ close: () => (s.close(), s.closeAllConnections()) })
  return { address: '127.0.0.1:' + (s.address() as { port: number }).port, calls, s }
}

test('模型按编号加推理强度查找，新建会话时换下一个候选', async () => {
  const models = { 'gemini-4-neon-medium': { displayName: 'Gemini 4 Neon (Medium)' }, 'gemini-4-neon-high': { displayName: 'Gemini 4 Neon (High)' }, MODEL_7: { displayName: 'Gemini 4 Carbon (Low)' }, old: { displayName: 'Old', disabled: true } }
  const { address, calls } = await service((m, b) =>
    m === 'GetAvailableModels' ? { response: { models } } : b.model === 'bad' ? new Error('invalid_argument: unknown model "bad"') : { conversation: { id: 'c1' } }
  )
  const c = new ClientTalks({ gemini: temp })
  await assert.rejects(c.list(), ClientGone)
  c.hello({ address: 'example.com:80', token: 'secret' })
  assert.equal(c.on, false, '只接受本机地址')
  c.hello({ address, token: 'secret', page: Date.now() })
  assert.deepEqual([c.on, c.page], [true, true])
  c.hello({ address, token: 'other' })
  assert.deepEqual(await c.pick({ id: 'gemini-4-neon', name: 'Gemini 4 Neon', effort: 'high' }), ['gemini-4-neon-high'], '插件进程报来的地址不覆盖页面的')
  assert.deepEqual(await c.pick({ id: 'carbon', name: 'Gemini 4 Carbon', effort: 'low' }), ['MODEL_7'])
  assert.deepEqual(await c.pick({ id: 'old', name: 'Old' }), [])
  assert.equal(await c.create({ title: 'AGY-001 x', project: 'p', models: ['bad', ''], text: '做' }), 'c1')
  assert.deepEqual(calls.at(-1), ['CreateConversation', { title: 'AGY-001 x', projectId: 'p', tags: ['agy-tasks'], prompt: [{ text: '做' }] }])
  await assert.rejects(c.create({ title: 'x', project: 'p', models: ['bad'], text: '做' }), /没有这个模型/)
})

test('转移命令行会话：只复制不改动原件，客户端不认识时清理干净', async () => {
  const home = temp()
  const cli = path.join(home, 'antigravity-cli')
  const app = path.join(home, 'antigravity')
  mkdirSync(path.join(cli, 'conversations'), { recursive: true })
  mkdirSync(path.join(cli, 'brain/good'), { recursive: true })
  for (const id of ['good', 'bad']) writeFileSync(path.join(cli, `conversations/${id}.db`), id)
  writeFileSync(path.join(cli, 'conversations/good.db-wal'), 'w')
  writeFileSync(path.join(cli, 'brain/good/plan.md'), 'p')
  const { address } = await service((_, b) => (b.conversationId === 'good' && existsSync(path.join(app, 'conversations/good.db')) ? { id: 'good' } : undefined))
  const c = new ClientTalks({ gemini: () => home })
  c.hello({ address, token: 'secret' })
  await c.adopt('good')
  assert.equal(readFileSync(path.join(app, 'conversations/good.db-wal'), 'utf8'), 'w')
  assert.ok(existsSync(path.join(app, 'brain/good/plan.md')))
  assert.ok(existsSync(path.join(cli, 'conversations/good.db')))
  await c.adopt('good')
  await assert.rejects(c.adopt('bad'), /没有识别/)
  assert.ok(!existsSync(path.join(app, 'conversations/bad.db')))
  assert.ok(existsSync(path.join(cli, 'conversations/bad.db')))
  await assert.rejects(c.adopt('none'), /已经不在/)
  await assert.rejects(c.adopt('../x'), /编号不正确/)
})

test('客户端退出后立即识别，不再使用失效的地址', async () => {
  const { address, s } = await service(() => ({}))
  const c = new ClientTalks({ gemini: temp })
  c.hello({ address, token: 'secret' })
  assert.equal((await c.list()).size, 0)
  s.close()
  s.closeAllConnections()
  await wait(50)
  await assert.rejects(c.list(), ClientGone)
  assert.equal(c.on, false)
})
