import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { NoHub } from '../src/service/hub.ts'
import { DAY } from '../src/shared/util.ts'
import { git, memory, repo, setup, until, wait } from './helpers.ts'

test('读取项目、目录和模型，不留下多余的会话', async () => {
  const { s, world, sent, store } = await setup()
  assert.deepEqual(s.projects.map((p) => [p.id, p.git]), [[world.root, true]])
  assert.deepEqual(s.workspaces.map((w) => [w.branch, w.path]), [['main', world.root]])
  assert.deepEqual([s.agy.ready, s.agy.model, s.agy.effort, s.agy.auto], [true, 'm-fast', 'high', false])
  assert.deepEqual(s.agy.models.map((m) => [m.id, m.efforts]), [['m-fast', ['low', 'high']], ['m-deep', ['low', 'medium', 'high']], ['m-plain', []]])
  await s.refresh(true)
  assert.equal(sent('session/new').length, 1, '再次读取时沿用同一个会话')
  assert.equal(s.agy.model, 'm-fast', '默认模型不受读取过程影响')
  store.probe = 'gone'
  await s.refresh(true)
  assert.equal(sent('session/new').length, 2)
})

test('添加、移除项目，包含客户端里已有的', async () => {
  const [a, b] = [repo(), repo()]
  const { s, store } = await setup({ bare: true, outer: [{ name: '商城', roots: [a, b] }] })
  assert.deepEqual(s.projects.map((p) => [p.id, p.name]), [[a, '商城']])
  assert.equal(s.workspaces.length, 2)
  assert.equal((await s.addProject(a)).id, a)
  assert.deepEqual(store.folders, [], '客户端里已有的不重复添加')
  await s.dropProject(a)
  assert.deepEqual(s.projects, [])
  assert.equal((await s.addProject(a)).projects[0]!.name, '商城', '重新添加后恢复')
  await assert.rejects(s.addProject(path.join(a, 'none')), /没有这个文件夹/)
  await assert.rejects(s.addProject('src'), /没有这个文件夹/)
  await assert.rejects(s.dropProject('x'), /不在看板里/)
})

test('最近用过的文件夹', async () => {
  const { s, world, go, sent, clock } = await setup()
  const other = repo()
  await go('x')
  world.threads.set('o', { id: 'o', cwd: other, turns: [], at: 5 })
  world.threads.set('p', { id: 'p', cwd: path.join(other, 'none'), turns: [], at: 6 })
  clock.t += 120e3
  // 先给出上次的结果，同时在后台更新
  assert.deepEqual(await s.recent(), [])
  await until(async () => (await s.recent()).length)
  const list = async () => (await s.recent()).map((f) => [f.path, f.git, !!f.added])
  assert.deepEqual(await list(), [[world.root, true, true], [other, true, false]])
  const n = sent('session/list').length
  assert.equal((await list()).length, 2)
  assert.equal(sent('session/list').length, n, '短时间内不重复启动 agy')
  await s.addProject(other)
  assert.deepEqual((await list())[1], [other, true, true], '加到看板后立即反映')
})

test('没有登录时说明原因，不能执行，登录后恢复', async () => {
  const a = await setup()
  a.world.account = false
  await a.s.refresh(true)
  assert.deepEqual([a.s.agy.ready, a.s.agy.fix], [false, 'agy'])
  const r = await a.s.save(a.input({ run: true }))
  assert.match(r.error!, /登录/)
  assert.equal(r.task.status, 'todo')
  a.world.account = true
  await a.s.refresh(true)
  assert.deepEqual([a.s.agy.ready, a.s.agy.problem], [true, undefined])
})

test('执行到完成：说明、模型、权限、动态、对话和文件变更', async () => {
  const { s, go, sent, world } = await setup()
  const t = await go('第二页重复', { model: 'm-deep', effort: 'medium', access: 'edit', accept: [{ text: '不重复', done: false }] })
  assert.equal(t.status, 'running')
  writeFileSync(path.join(world.root, 'src/a.ts'), 'a\nb\n')
  await until(() => t.status === 'pending')
  assert.equal(t.reason, 'review')
  assert.equal(t.run!.ask, '已经改好 `a.ts`，测试通过。')
  const thread = world.threads.get(t.run!.thread)
  assert.deepEqual([thread.cwd, thread.model, thread.effort, thread.mode, thread.full], [world.root, 'm-deep', 'medium', 'accept-edits', false])
  assert.match(sent('session/prompt')[0].prompt[0].text, /修复分页[\s\S]*第二页重复[\s\S]*1\. 不重复[\s\S]*「任务已完成」/)
  assert.deepEqual(t.run!.feed.map((f) => f.text), ['本轮执行结束', '修改文件', '读取文件', '启动 agy'])
  assert.equal(t.run!.feed[1]!.detail, 'src/a.ts')
  assert.deepEqual(t.run!.messages!.map((m) => m.role), ['tool', 'tool', 'agent'])
  await until(() => t.run!.files.length)
  assert.deepEqual(t.run!.files, [{ path: 'src/a.ts', add: 1, del: 0 }])
  assert.equal(world.open.get(thread.id).size, 0, '结束后释放会话')
  assert.equal(s.running, 0)
})

test('完全放行在启动时指定，用不了的权限和模型给出说明', async () => {
  const { s, go, input, world, task } = await setup()
  const t = await go('x', { access: 'full' })
  assert.deepEqual([world.threads.get(t.run!.thread).full, world.threads.get(t.run!.thread).mode], [true, 'default'])
  for (const [v, why] of [[{ access: 'auto' }, /自动执行/], [{ model: 'm-old' }, /换一个模型/]] as const) {
    const r = await s.save(input({ ...v, run: true }))
    assert.match(r.error!, why)
    assert.equal(task(r.task.id).status, 'todo')
  }
  world.auto = true
  assert.equal((await go('x', { access: 'auto' })).status, 'running')
})

test('停下来的几种含义', async () => {
  const { go } = await setup()
  for (const [desc, reason, ask] of [
    ['还要确认', 'question', /是否按这个方案继续/], ['只做一半', 'paused', /第一步/], ['说得太长', 'paused', /截断/], ['额度用完', 'failed', /额度已经用完/]
  ] as const) {
    const t = await go(desc).catch((e) => e)
    if (t instanceof Error) {
      assert.match(t.message, ask)
      continue
    }
    await until(() => t.status === 'pending')
    assert.equal(t.reason, reason, desc)
    assert.match(t.run!.ask!, ask)
  }
})

test('授权：展示命令，允许后继续，重复答复会被拒绝', async () => {
  const { s, go, world } = await setup()
  const t = await go('需要授权')
  await until(() => t.run!.request)
  const q = t.run!.request!
  assert.deepEqual([t.status, t.reason, q.kind, q.what, q.always], ['pending', 'permission', 'command', 'pnpm add lru-cache', "Always allow 'pnpm add'"])
  assert.throws(() => s.decide(t.id, 'other', 'allow'), /已经处理/)
  await assert.rejects(s.reply(t.id, 'x'), /请先处理/)
  s.decide(t.id, q.id, 'always')
  assert.equal(t.status, 'running')
  assert.throws(() => s.decide(t.id, q.id, 'allow'), /已经处理/)
  await until(() => t.reason === 'review')
  assert.equal(world.threads.get(t.run!.thread).turns[0].decision, 'always')
})

test('拒绝授权后 agy 停下，说明情况并可以继续', async () => {
  const { s, go } = await setup()
  const t = await go('需要授权')
  await until(() => t.run!.request)
  s.decide(t.id, t.run!.request!.id, 'deny')
  await until(() => t.reason === 'paused')
  assert.match(t.run!.ask!, /你拒绝了/)
  await s.reply(t.id, '不装了，自己写一个')
  await until(() => t.reason === 'review')
})

test('等待授权时停止', async () => {
  const { s, go, world } = await setup()
  const t = await go('需要授权')
  await until(() => t.run!.request)
  await s.stop(t.id)
  assert.deepEqual([t.reason, t.run!.request, s.running], ['stopped', undefined, 0])
  assert.equal(world.threads.get(t.run!.thread).turns[0].decision, 'cancelled')
})

test('回答 agy 的提问', async () => {
  const { s, go, world } = await setup()
  for (const [given, sent] of [['PostgreSQL', { q1: '1' }], ['都不用，存文件', { q1_other: '都不用，存文件' }]] as const) {
    const t = await go('需要回答')
    await until(() => t.run!.request)
    assert.equal(t.reason, 'question')
    assert.match(t.run!.ask!, /用哪个数据库/)
    s.answer(t.id, t.run!.request!.id, { q1: given })
    await until(() => t.reason === 'review')
    assert.deepEqual(world.threads.get(t.run!.thread).turns[0].answer.content, sent)
  }
})

test('执行中补充要求，以最后一次的结果为准', async () => {
  const { s, go } = await setup()
  const t = await go('慢慢做')
  await until(() => /step/.test(t.run!.now))
  await s.reply(t.id, '改用新接口')
  await until(() => t.status === 'pending')
  assert.equal(t.reason, 'review')
  assert.equal(t.run!.unsent, undefined)
  assert.deepEqual(t.run!.messages!.filter((m) => m.role !== 'tool').map((m) => m.role), ['user', 'agent'])
})

test('停止后没有送达的要求会补发', async () => {
  const { s, go, sent, world } = await setup()
  world.slow = 60
  const t = await go('慢慢做')
  await until(() => /step/.test(t.run!.now))
  await s.reply(t.id, '改用新接口')
  await s.stop(t.id)
  assert.deepEqual([t.status, t.reason, s.running], ['pending', 'stopped', 0])
  assert.deepEqual(t.run!.unsent, ['改用新接口'])
  await s.reply(t.id, '继续')
  assert.equal(t.status, 'running')
  assert.equal(sent('session/prompt').at(-1).prompt[0].text, '改用新接口\n\n继续')
  await until(() => t.reason === 'review')
  assert.deepEqual(t.run!.messages!.filter((m) => m.role === 'user').map((m) => m.text), ['改用新接口', '继续'])
})

test('已完成的任务可以接着补充要求', async () => {
  const { s, go } = await setup()
  const t = await go('x')
  await until(() => t.status === 'pending')
  s.accept(t.id)
  assert.equal(t.status, 'done')
  await s.reply(t.id, '再改一处')
  assert.deepEqual([t.status, t.doneAt], ['running', undefined])
  await until(() => t.reason === 'review')
})

test('会话在终端里打开时不能从看板回复，避免互相覆盖', async () => {
  const { s, go, files, links, world } = await setup()
  const t = await go('x')
  await assert.rejects(s.open(t.id), /由看板执行/)
  await until(() => t.status === 'pending' && t.run!.stamp)
  await s.open(t.id)
  assert.equal(links.at(-1), `${t.run!.thread} ${world.root}`)
  files.set(t.run!.thread!, { at: 5, open: true })
  await assert.rejects(s.reply(t.id, '再改一处'), /终端里打开/)
  files.set(t.run!.thread!, { at: 5, open: false })
  await s.reply(t.id, '再改一处')
  await until(() => t.reason === 'review')
})

test('发现在终端里继续的工作', async () => {
  const { s, go, world, files, clock } = await setup()
  const t = await go('x')
  await until(() => t.status === 'pending' && t.run!.stamp)
  s.accept(t.id)
  const id = t.run!.thread!
  // 只是打开看了看
  files.set(id, { at: clock.t, open: true })
  await s.look()
  assert.equal(t.status, 'done')
  // 说了新的话，还在进行
  const turn = { said: ['换成新接口'], out: [{ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '正在改' }, messageId: 'z' }] }
  world.threads.get(id).turns.push(turn)
  clock.t += 60e3
  files.set(id, { at: clock.t, open: true })
  await s.look()
  assert.deepEqual([t.status, t.run!.outside, t.run!.now], ['running', true, '正在改'])
  await assert.rejects(s.stop(t.id), /到终端窗口里停止/)
  await assert.rejects(s.reply(t.id, 'x'), /终端里打开/)
  // 窗口关闭，这一轮结束
  turn.out[0]!.content.text = '改好了，是否提交？'
  clock.t += 60e3
  files.set(id, { at: clock.t, open: false })
  await s.look()
  assert.deepEqual([t.status, t.reason, t.run!.outside], ['pending', 'question', undefined])
  assert.deepEqual(t.run!.messages!.slice(-2).map((m) => m.text), ['换成新接口', '改好了，是否提交？'])
  // 没有新内容时不再变化
  s.accept(t.id)
  clock.t += 60e3
  await s.look()
  assert.equal(t.status, 'done')
})

test('agy 意外退出', async () => {
  const { go, world } = await setup()
  const t = await go('慢慢做')
  world.conns.at(-1).crash('agy 意外退出')
  assert.deepEqual([t.status, t.reason], ['pending', 'lost'])
})

test('后台重启后核对中断的任务', async () => {
  const a = await setup()
  const t = await a.go('慢慢做')
  await until(() => /step/.test(t.run!.now))
  await a.s.dispose()
  const b = await setup({ kv: memory(a.kv.data), world: a.world, dir: a.dir })
  await until(() => b.task(t.id).status === 'pending')
  assert.equal(b.task(t.id).reason, 'lost')
  await b.s.reply(t.id, '继续')
  await until(() => b.task(t.id).reason === 'review')
})

test('后台退出时其实已经做完的任务，重启后直接等验收', async () => {
  const a = await setup()
  const t = await a.go('x')
  await until(() => t.status === 'pending')
  const kv = memory(a.kv.data)
  kv.data.set('task:' + t.id, { ...structuredClone(t), status: 'running', reason: undefined })
  const b = await setup({ kv, world: a.world, dir: a.dir })
  await until(() => b.task(t.id).status === 'pending')
  assert.equal(b.task(t.id).reason, 'review')
})

test('接管意外退出的后台时自动接着执行', async () => {
  const a = await setup()
  const t = await a.go('慢慢做')
  await until(() => /step/.test(t.run!.now))
  await a.s.dispose()
  const b = await setup({ kv: memory(a.kv.data), world: a.world, dir: a.dir, resume: true })
  await until(() => b.task(t.id).reason === 'review')
  assert.ok(b.task(t.id).run!.feed.some((f) => f.text === '自动接着执行'))
  assert.equal(b.sent('session/prompt').length, 2)
})

test('启动失败时留在未开始，并收回刚建的工作树', async () => {
  const { s, input, world, dir } = await setup()
  world.fail = { 'session/prompt': 'boom' }
  const r = await s.save(input({ run: true, worktree: true }))
  assert.match(r.error!, /启动失败[\s\S]*boom/)
  assert.deepEqual([r.task.status, r.task.run], ['todo', undefined])
  assert.ok(!existsSync(path.join(dir, 'worktrees', path.basename(world.root), 'agy-001')))
  assert.equal(s.running, 0)
})

test('在新工作树里执行，有改动时不删除', async () => {
  const { s, go, world } = await setup()
  const t = await go('x', { worktree: true })
  const dir = t.run!.worktree!
  assert.equal(t.run!.branch, 'agy/agy-001')
  assert.ok(existsSync(path.join(dir, 'src/a.ts')))
  await until(() => t.status === 'pending')
  writeFileSync(path.join(dir, 'new.ts'), '1\n')
  await assert.rejects(s.tidy(t.id), /没提交的改动/)
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'y')
  await s.tidy(t.id)
  assert.ok(!existsSync(dir))
  assert.equal(t.run!.worktree, undefined)
  assert.match(git(world.root, 'branch'), /agy\/agy-001/)
  await s.refresh()
  assert.equal(s.workspaces.length, 1)
})

test('打开改动的文件，不能超出项目', async () => {
  const { s, go, world, links } = await setup()
  const t = await go('x')
  const { path: full, uri } = await s.file(t.id, 'src/a.ts')
  assert.equal(path.resolve(full), path.resolve(world.root, 'src/a.ts'))
  assert.match(uri, /^file:\/\/\/.*src\/a\.ts$/)
  assert.equal(links.length, 0)
  await s.file(t.id, 'src/a.ts', true)
  assert.equal(links.length, 1)
  await assert.rejects(s.file(t.id, '../../x'), /不在项目里/)
  await assert.rejects(s.file(t.id, 'none'), /不存在/)
})

test('编辑、进行中任务直接删除并中止执行和撤销', async () => {
  const { s, go, input, posts, world, deletedOps } = await setup()
  const t = await go('慢慢做')
  const { task } = await s.save(input({ id: t.id, title: '新名称', workspaceId: 'other' }))
  assert.deepEqual([task.title, task.workspaceId], ['新名称', world.root], '执行过的任务不换目录')
  const delRes = await s.delete(t.id)
  assert.equal(world.open.get(t.run!.thread).size, 0)
  assert.deepEqual(delRes, {
    deletedIds: [t.id],
    skipped: [],
    deletedSessions: 1,
    retainedSessions: 0,
    sessionFailures: []
  })
  assert.deepEqual(deletedOps, [t.run!.thread!])
  assert.deepEqual(posts.at(-1), ['removed', { id: t.id }])
  const a = (await s.save(input())).task
  const { undo } = s.accept(a.id)
  assert.equal(s.undo(undo).task.status, 'todo')
  assert.throws(() => s.undo(undo), /超过/)
})

test('自动归档和恢复', async () => {
  const { s, input, clock, task } = await setup()
  const a = (await s.save(input())).task
  s.accept(a.id)
  clock.t += 8 * DAY
  s.sweep()
  assert.ok(task(a.id).archivedAt)
  s.restore(a.id)
  s.sweep()
  assert.ok(!task(a.id).archivedAt)
})

test('图片随说明一起发送，并按顺序编号', async () => {
  const { s, go, sent } = await setup()
  const put = (key: string) => s.images.put({ key, i: 0, n: 1, type: 'image/png', data: 'data:image/webp;base64,AA==\n' + Buffer.from('x').toString('base64') }) as Promise<string>
  const [a, b] = [await put('a'), await put('b')]
  await go('x', { images: [a, 'bad'], accept: [{ text: '', done: false, images: [b] }] })
  const { prompt: input } = sent('session/prompt')[0]
  assert.match(input[0].text, /任务图片：图片 1\n[\s\S]*1\. 与图片一致（见图片 2）/)
  assert.deepEqual(input.slice(1).map((x: any) => [x.type, x.mimeType, x.data]), [['image', 'image/png', 'eA=='], ['image', 'image/png', 'eA==']])
})

test('同步归档会话默认开启，兼容旧配置，且联动 Antigravity 会话归档与取消归档', async () => {
  const kv = memory(new Map([['meta', { version: 1, nextNo: 1, settings: { autoArchiveDays: 7 } }]]))
  const { s, store, go, clock, archivedOps } = await setup({ kv })
  assert.deepEqual(store.settings, { autoArchiveDays: 7, archiveChatWithTask: true })

  const t = await go('x')
  await until(() => t.status === 'pending')
  const thread = t.run!.thread!
  s.accept(t.id)

  // 手动归档与撤销归档
  const { undo } = s.archive(t.id)
  await wait()
  assert.deepEqual(archivedOps, [['archive', thread]])

  s.undo(undo)
  await wait()
  assert.deepEqual(archivedOps, [
    ['archive', thread],
    ['unarchive', thread]
  ])

  // 到期自动归档与手动恢复
  archivedOps.length = 0
  clock.t += 8 * DAY
  s.sweep()
  await wait()
  assert.deepEqual(archivedOps, [['archive', thread]])

  s.restore(t.id)
  await wait()
  assert.deepEqual(archivedOps, [
    ['archive', thread],
    ['unarchive', thread]
  ])

  // 关闭开关后归档与恢复均不联动会话
  archivedOps.length = 0
  const saved = s.saveSettings({ archiveChatWithTask: false })
  assert.deepEqual(saved, { autoArchiveDays: 7, archiveChatWithTask: false })
  s.archive(t.id)
  s.restore(t.id)
  await wait()
  assert.deepEqual(archivedOps, [])
})

test('单删与批删均同步删除独占关联会话', async () => {
  const { s, go, input, store, deletedOps } = await setup()
  const t1 = await go('任务一')
  const t2 = await go('任务二')
  const t3 = await go('任务三')
  await until(() => t1.status === 'pending' && t2.status === 'pending' && t3.status === 'pending')
  const todo = (await s.save(input({ title: '未开始任务' }))).task

  // 单删清理独占会话
  const singleRes = await s.delete(t1.id)
  assert.deepEqual(singleRes, {
    deletedIds: [t1.id],
    skipped: [],
    deletedSessions: 1,
    retainedSessions: 0,
    sessionFailures: []
  })
  assert.equal(store.tasks.has(t1.id), false)
  assert.deepEqual(deletedOps, [t1.run!.thread!])

  // 批删清理多个独占会话以及无会话任务
  deletedOps.length = 0
  const batchRes = await s.deleteMany([t2.id, t3.id, todo.id, t2.id])
  assert.deepEqual(batchRes, {
    deletedIds: [t2.id, t3.id, todo.id],
    skipped: [],
    deletedSessions: 2,
    retainedSessions: 0,
    sessionFailures: []
  })
  assert.deepEqual(deletedOps, [t2.run!.thread!, t3.run!.thread!])
  assert.equal(store.tasks.size, 0)
})

test('共享会话仍被其他活跃或归档任务引用时保留会话，一起删除时仅删除一次', async () => {
  const { s, go, store, deletedOps } = await setup()
  const t1 = await go('共享源任务')
  const t2 = await go('共享活跃副本')
  const t3 = await go('共享归档副本')
  await until(() => t1.status === 'pending' && t2.status === 'pending' && t3.status === 'pending')
  const sharedThread = t1.run!.thread!
  t2.run!.thread = sharedThread
  t3.run!.thread = sharedThread
  s.accept(t3.id)
  s.archive(t3.id)

  // 删除 t1 时，t2（活跃）与 t3（归档）仍引用该会话，应保留会话
  const res1 = await s.delete(t1.id)
  assert.deepEqual(res1, {
    deletedIds: [t1.id],
    skipped: [],
    deletedSessions: 0,
    retainedSessions: 1,
    sessionFailures: []
  })
  assert.deepEqual(deletedOps, [])

  // 仅删除 t2 时，已归档任务 t3 仍引用该会话，依然保留会话
  const res2 = await s.delete(t2.id)
  assert.deepEqual(res2, {
    deletedIds: [t2.id],
    skipped: [],
    deletedSessions: 0,
    retainedSessions: 1,
    sessionFailures: []
  })
  assert.deepEqual(deletedOps, [])

  // 两个任务共用同一会话且一并批量删除时，只调用一次会话删除
  const a = await go('合并删除A')
  const b = await go('合并删除B')
  await until(() => a.status === 'pending' && b.status === 'pending')
  const sameThread = a.run!.thread!
  b.run!.thread = sameThread
  const res3 = await s.deleteMany([a.id, b.id])
  assert.deepEqual(res3, {
    deletedIds: [a.id, b.id],
    skipped: [],
    deletedSessions: 1,
    retainedSessions: 0,
    sessionFailures: []
  })
  assert.deepEqual(deletedOps, [sameThread])
  assert.equal(store.tasks.has(t3.id), true)
})

test('批删支持所有状态（含进行中），自动中止执行并清理独占会话', async () => {
  const { s, go, store, deletedOps, world } = await setup()
  const running1 = await go('慢慢做一')
  const running2 = await go('慢慢做二')
  const done = await go('很快做完')
  await until(() => done.status === 'pending')
  s.accept(done.id)

  // 仅包含进行中任务时可直接批量删除
  const rOnly = await s.deleteMany([running1.id])
  assert.deepEqual(rOnly.deletedIds, [running1.id])
  assert.equal(rOnly.skipped.length, 0)
  assert.equal(rOnly.deletedSessions, 1)
  assert.equal(world.open.get(running1.run!.thread).size, 0)
  assert.equal(store.tasks.has(running1.id), false)

  // 混合进行中与已完成任务时全部直接删除并清理各自独占会话
  const res = await s.deleteMany([running2.id, done.id])
  assert.deepEqual(res.deletedIds, [running2.id, done.id])
  assert.equal(res.skipped.length, 0)
  assert.equal(res.deletedSessions, 2)
  assert.equal(world.open.get(running2.run!.thread).size, 0)
  assert.deepEqual(deletedOps, [running1.run!.thread!, running2.run!.thread!, done.run!.thread!])
  assert.equal(store.tasks.has(running2.id), false)
  assert.equal(store.tasks.has(done.id), false)
})

test('删除会话失败或未连接会话服务时任务仍正常删除并汇总错误，且不阻断后续清理', async () => {
  const { s, go, store, deletedOps, talkDelete } = await setup()
  const t1 = await go('异常会话任务')
  const t2 = await go('正常会话任务')
  const t3 = await go('无凭据会话任务')
  await until(() => t1.status === 'pending' && t2.status === 'pending' && t3.status === 'pending')

  const thread1 = t1.run!.thread!
  const thread2 = t2.run!.thread!
  const thread3 = t3.run!.thread!
  talkDelete.fn = async (id: string) => {
    deletedOps.push(id)
    if (id === thread1) throw new Error('HTTP 500：boom')
    if (id === thread3) return false
    return true
  }

  const res = await s.deleteMany([t1.id, t2.id, t3.id])
  assert.deepEqual(res.deletedIds, [t1.id, t2.id, t3.id])
  assert.equal(res.deletedSessions, 1)
  assert.equal(res.retainedSessions, 0)
  assert.equal(res.sessionFailures.length, 2)
  assert.equal(res.sessionFailures[0]!.sessionId, thread1)
  assert.match(res.sessionFailures[0]!.message, /HTTP 500：boom/)
  assert.equal(res.sessionFailures[1]!.sessionId, thread3)
  assert.match(res.sessionFailures[1]!.message, /未连接到 Antigravity 会话服务/)
  assert.deepEqual(deletedOps, [thread1, thread2, thread3])
  assert.equal(store.tasks.size, 0)

  // 未注入 talks.delete 时也应降级记录 sessionFailures 而不失败
  const noDelete = await setup({ deleteTalk: null })
  const t4 = await noDelete.go('缺少删除实现')
  await until(() => t4.status === 'pending')
  const res4 = await noDelete.s.delete(t4.id)
  assert.deepEqual(res4.deletedIds, [t4.id])
  assert.equal(res4.deletedSessions, 0)
  assert.equal(res4.sessionFailures.length, 1)
  assert.match(res4.sessionFailures[0]!.message, /未连接到 Antigravity 会话服务/)
})

test('归档任务不删除关联会话', async () => {
  const { s, go, archivedOps, deletedOps } = await setup()
  const t = await go('待归档任务')
  await until(() => t.status === 'pending')
  s.accept(t.id)
  s.archive(t.id)
  await wait()
  assert.deepEqual(archivedOps, [['archive', t.run!.thread!]])
  assert.deepEqual(deletedOps, [])
})

test('新建任务默认设置持久化并在会话建单 tool.create 中生效且允许显式覆盖', async () => {
  const { s, store, kv, dir } = await setup()
  const { Feed, makeApi } = await import('../src/service/api.ts')
  const api = makeApi(s, new Feed())
  s.agy = {
    ready: true,
    auto: true,
    model: 'gemini-4-neon',
    effort: 'medium',
    models: [
      { id: 'gemini-4-neon', name: 'Gemini 4 Neon', efforts: ['low', 'medium', 'high', 'xhigh'], effort: 'medium' },
      { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'], effort: 'medium' }
    ]
  }
  assert.equal(store.settings.taskDefaults, undefined)

  // 保存默认设置并保留已有归档配置
  const saved = await api('settings.save', {
    taskDefaults: { model: 'gemini-4-neon', effort: 'high', access: 'auto', priority: 'high' }
  })
  assert.deepEqual(saved, {
    autoArchiveDays: 7,
    archiveChatWithTask: true,
    taskDefaults: { model: 'gemini-4-neon', effort: 'high', access: 'auto', priority: 'high' }
  })

  // 仅修改归档天数时，默认配置保持不变
  const afterArchive = await api('settings.save', { autoArchiveDays: 30 })
  assert.deepEqual((afterArchive as any).taskDefaults, { model: 'gemini-4-neon', effort: 'high', access: 'auto', priority: 'high' })

  // 重启重新加载后，默认配置仍然保留
  await store.flush()
  const { Store } = await import('../src/service/store.ts')
  const reopened = new Store(kv)
  await reopened.load()
  assert.deepEqual(reopened.settings.taskDefaults, { model: 'gemini-4-neon', effort: 'high', access: 'auto', priority: 'high' })

  // 会话建单未指定项自动使用默认设置
  await api('tool.create', { title: '默认设置建单', project: dir, run: false })
  const t1 = [...store.tasks.values()].find((t) => t.title === '默认设置建单')!
  assert.equal(t1.model, 'gemini-4-neon')
  assert.equal(t1.effort, 'high')
  assert.equal(t1.access, 'auto')
  assert.equal(t1.priority, 'high')

  // 会话建单显式传参仅影响当前任务，不改写默认设置
  await api('tool.create', {
    title: '显式覆盖建单',
    project: dir,
    model: 'gemini-4-carbon',
    effort: 'low',
    access: 'edit',
    priority: 'urgent',
    run: false
  })
  const t2 = [...store.tasks.values()].find((t) => t.title === '显式覆盖建单')!
  assert.equal(t2.model, 'gemini-4-carbon')
  assert.equal(t2.effort, 'low')
  assert.equal(t2.access, 'edit')
  assert.equal(t2.priority, 'urgent')

  // 再次默认建单仍沿用已保存默认设置
  await api('tool.create', { title: '再次默认建单', project: dir, run: false })
  const t3 = [...store.tasks.values()].find((t) => t.title === '再次默认建单')!
  assert.equal(t3.model, 'gemini-4-neon')
  assert.equal(t3.effort, 'high')
  assert.equal(t3.access, 'auto')
  assert.equal(t3.priority, 'high')
})

test('支持按已有 sessionId 绑定建单，不发送新消息且防重复绑定', async () => {
  const { s, dir, store, files, clock, sent } = await setup()
  const { Feed, makeApi } = await import('../src/service/api.ts')
  const api = makeApi(s, new Feed())
  files.set('conv-existing', { at: clock.t, open: true })

  const created = (await api('tool.create', {
    title: '绑定已有 agy 会话',
    project: dir,
    sessionId: 'conversation://conv-existing'
  })) as { status: string; sessionId: string }
  assert.equal(created.status, '进行中')
  assert.equal(created.sessionId, 'conv-existing')
  const task = [...store.tasks.values()].find((t) => t.title === '绑定已有 agy 会话')!
  assert.equal(task.run?.thread, 'conv-existing')
  assert.equal(task.run?.outside, true)
  assert.equal(task.run?.reported, true)
  assert.deepEqual(sent('session/prompt'), [], '绑定已有会话时不得发送新消息')

  await assert.rejects(
    () => api('tool.create', { title: '重复绑定', project: dir, sessionId: 'conv-existing' }),
    /已关联到任务/
  )
})

test('会话归档失败时保留待办，后台重启后继续重试，撤销后以最后一次为准', async () => {
  const a = await setup()
  const t = await a.go('x')
  await until(() => t.status === 'pending')
  const thread = t.run!.thread!
  a.s.accept(t.id)
  a.archiveFail.error = new Error('服务没有启动成功')
  a.s.archive(t.id)
  await until(() => a.archivedOps.length === 1)
  await wait()
  assert.equal(a.task(t.id).run!.archiving?.to, true)
  a.s.retryTalkArchives()
  await wait()
  assert.equal(a.archivedOps.length, 1, '未到重试时间不重复执行')
  a.clock.t += 61e3
  a.s.retryTalkArchives()
  await until(() => a.archivedOps.length === 2)
  await a.s.dispose()

  const b = await setup({ kv: a.kv, dir: a.dir, world: a.world, now: a.clock.t })
  assert.equal(b.task(t.id).run!.archiving?.to, true, '待办随任务保存')
  b.s.retryTalkArchives()
  await until(() => !b.task(t.id).run!.archiving)
  assert.deepEqual(b.archivedOps, [['archive', thread]])

  b.s.restore(t.id)
  await until(() => b.archivedOps.length === 2)
  b.archiveFail.error = new Error('服务没有启动成功')
  const { undo } = b.s.archive(t.id)
  await until(() => b.archivedOps.length === 3)
  b.archiveFail.error = undefined
  b.s.undo(undo)
  await until(() => b.archivedOps.length === 4 && !b.task(t.id).run!.archiving)
  assert.equal(b.archivedOps.at(-1)![0], 'unarchive')
})

test('agy 不支持会话服务或超过七天时放弃归档，共用会话等最后一个任务归档', async () => {
  const { s, go, task, clock, archivedOps, archiveFail } = await setup()
  const [t, u] = [await go('x'), await go('y')]
  await until(() => t.status === 'pending' && u.status === 'pending')
  s.accept(t.id)
  s.accept(u.id)
  archiveFail.error = new NoHub('当前 agy 版本不支持会话归档')
  s.archive(t.id)
  await until(() => archivedOps.length === 1 && !task(t.id).run!.archiving)
  archiveFail.error = new Error('HTTP 500')
  s.restore(t.id)
  await until(() => archivedOps.length === 2)
  await wait()
  clock.t += 8 * DAY
  s.retryTalkArchives()
  await until(() => archivedOps.length === 3 && !task(t.id).run!.archiving)

  archiveFail.error = undefined
  archivedOps.length = 0
  task(u.id).run!.thread = task(t.id).run!.thread
  s.archive(t.id)
  await until(() => !task(t.id).run!.archiving)
  assert.deepEqual(archivedOps, [])
  s.archive(u.id)
  await until(() => archivedOps.length === 1)
})

test('归档暂忙时视图透出待归档状态，支持保活判定与强制立即重试', async () => {
  const { s, go, task, clock, archiveFail } = await setup()
  const t = await go('暂忙任务')
  await until(() => t.status === 'pending')
  s.accept(t.id)
  archiveFail.error = new Error('服务繁忙')

  s.archive(t.id)
  const view = await s.waitArchiveSync(t.id)
  assert.equal(view.run?.archiving?.to, true)
  assert.equal(s.hasPendingSync, true)
  assert.equal(s.hasActiveSync(), true)

  clock.t += 3 * 36e5
  assert.equal(s.hasActiveSync(), false)
  archiveFail.error = undefined
  s.retryTalkArchives(true)
  await until(() => !task(t.id).run?.archiving)
  assert.equal(s.hasPendingSync, false)
})
