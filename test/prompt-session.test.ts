import assert from 'node:assert/strict'
import test from 'node:test'
import { Feed, makeApi } from '../src/service/api.ts'
import { setup, until } from './helpers.ts'

test('独立建单会话在选定项目按默认配置发送文字和多图，授权后结束且不产生额外任务', async () => {
  const { s, store, world, input, sent, links, posts } = await setup()
  const api = makeApi(s, new Feed())
  const { projectId, workspaceId } = input()
  const images = []
  for (const data of ['YWJj', 'ZGVm']) {
    images.push(await s.images.put({ key: data, i: 0, n: 1, type: 'image/png', data: 'data:image/webp;base64,AAAA\n' + data }))
  }
  s.saveSettings({ taskDefaults: { model: 'm-deep', effort: 'high', access: 'edit' } })
  const res = await api('prompt.start', { projectId, workspaceId, images, status: '待执行', request: '需要授权\n核对两张图' }) as { thread: string }
  assert.ok(res.thread)
  assert.equal(store.tasks.size, 0)
  assert.equal(sent('session/prompt').length, 1)
  const first = sent('session/prompt')[0]
  const parts = first.prompt
  assert.match(parts[0].text, /create_task/)
  assert.match(parts[0].text, /待执行.*run=false.*2 张图片/)
  assert.match(parts[0].text, /需要授权\n核对两张图/)
  assert.ok(parts[0].text.includes(world.root.replaceAll('\\', '/')))
  const thread = world.threads.get(res.thread)
  assert.deepEqual([thread.cwd, thread.model, thread.effort, thread.mode], [world.root, 'm-deep', 'high', 'accept-edits'])
  assert.deepEqual(parts.slice(1).map((p: any) => [p.type, p.data]), [['image', 'YWJj'], ['image', 'ZGVm']])
  assert.deepEqual(links, [])
  await until(() => posts.some(([k, v]) => k === 'promptRequests' && v.length))
  const { promptRequests } = await api('snapshot', {}) as any
  assert.equal(promptRequests.length, 1)
  const pending = promptRequests[0]
  await api('task.decide', { id: pending.id, request: pending.run.request.id, decision: 'allow' })
  await until(() => !s.running && links.length)
  assert.deepEqual((await api('snapshot', {}) as any).promptRequests, [])
  assert.equal(store.tasks.size, 0)
  assert.ok(!posts.some(([k]) => k === 'task'))
  assert.deepEqual(links, [res.thread + ' ' + world.root])
  await s.dispose()
})

test('仅上传图片时自动补充建单指令并接收新会话编号', async () => {
  const { s, store, input, sent, links } = await setup()
  const { projectId, workspaceId } = input()
  const image = await s.images.put({ key: 'only', i: 0, n: 1, type: 'image/png', data: 'data:image/webp;base64,AAAA\nYWJj' })
  const api = makeApi(s, new Feed())
  const result = await api('prompt.start', { projectId, workspaceId, request: ' ', status: '执行中', images: [image] }) as { thread: string }
  assert.ok(result.thread)
  const parts = sent('session/prompt')[0].prompt
  assert.equal(parts.length, 2)
  assert.match(parts[0].text, /run=true.*1 张图片[\s\S]*请根据图片内容建单/)
  await until(() => !s.running && links.length)
  assert.equal(store.tasks.size, 0)
  await s.dispose()
})

test('空需求、项目错配或失效图片不启动会话，发送失败不重发', async () => {
  const { s, input, store, sent, links, world } = await setup()
  const api = makeApi(s, new Feed())
  const { projectId, workspaceId } = input()
  const v = { projectId, workspaceId, request: '分析接口', status: '执行中', images: [] }
  const before = sent('session/new').length
  await assert.rejects(api('prompt.start', { ...v, request: ' ' }), /需求/)
  await assert.rejects(api('prompt.start', { ...v, projectId: 'missing' }), /工作区/)
  await assert.rejects(api('prompt.start', { ...v, images: ['../bad.png'] }), /图片/)
  await assert.rejects(api('prompt.start', { ...v, images: ['missing-1.png'] }), /图片/)
  assert.equal(sent('session/new').length, before)
  world.fail = { 'session/prompt': 'boom' }
  await assert.rejects(api('prompt.start', v), /失败/)
  assert.equal(sent('session/prompt').length, 1)
  assert.match(sent('session/prompt')[0].prompt[0].text, /run=true/)
  assert.deepEqual(links, [])
  assert.equal(store.tasks.size, 0)
  assert.equal(s.running, 0)
  await s.dispose()
})

test('未配置默认设置时提示词建单与工具建单默认完全放行，且完全放行下权限请求自动通过', async () => {
  const { s, store, world, input, posts } = await setup()
  const api = makeApi(s, new Feed())
  const { projectId, workspaceId } = input()

  // 未配置 taskDefaults 时，tool.create 默认采用 full 权限
  await api('tool.create', { title: '默认放行任务', project: world.root, run: false })
  const created = [...store.tasks.values()].find((t) => t.title === '默认放行任务')!
  assert.equal(created.access, 'full')

  // 未配置 taskDefaults 时，prompt.start 默认以完全放行模式启动，遇到权限请求自动放行不挂起
  const res = await api('prompt.start', { projectId, workspaceId, images: [], status: '执行中', request: '需要授权\n批量建单' }) as { thread: string }
  assert.ok(res.thread)
  const thread = world.threads.get(res.thread)
  assert.deepEqual([thread.full, thread.mode], [true, 'default'])
  await until(() => !s.running)
  assert.deepEqual((await api('snapshot', {}) as any).promptRequests, [])
  assert.ok(!posts.some(([k, v]) => k === 'promptRequests' && v.length > 0))

  await s.dispose()
})
