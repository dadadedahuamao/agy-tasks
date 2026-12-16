import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ago, clock, findProjects, range, recentProjects, spark } from '../src/shared/util.ts'
import type { Decision, Run } from '../src/shared/types.ts'
import { addActivity, askText, describe, explain, replay, Talk, toRequest } from '../src/service/items.ts'
import { asksQuestion, splitMark } from '../src/service/text.ts'

const call = (name: string, kind: string, rawInput: object, ...files: string[]) => ({ name, kind, title: 'Run ' + name, rawInput, locations: files.map((path) => ({ path })) })

test('操作翻译与合并', () => {
  const now = (c: object, root = 'C:\\w') => describe(c, root)?.now
  assert.equal(now(call('read_file', 'read', { Path: 'C:\\w\\a.ts' }, '/C:/w/a.ts')), '读取 a.ts')
  assert.equal(now(call('run_command', 'execute', { CommandLine: 'npm  test' })), '运行 npm test')
  assert.equal(now(call('grep_search', 'search', { Query: 'x', SearchPath: 'C:\\w\\src' })), '搜索 x')
  assert.equal(now(call('list_dir', 'read', { DirectoryPath: 'C:\\w\\src' }, 'C:\\w\\src')), '搜索 src')
  assert.equal(now(call('edit_file', 'edit', {}, '/c:/w/a.ts', '/C:/w/b.ts')), '修改 a.ts 等 2 个文件')
  assert.equal(now(call('write_file', 'edit', {}, 'C:\\Users\\a\\.gemini\\antigravity-cli\\brain\\x\\scratch\\n.md')), '修改 n.md')
  assert.equal(now(call('search_web', 'fetch', { query: 'lru' })), '查阅 lru')
  assert.equal(now({ ...call('mcp_db_query', 'other', {}), title: 'Run mcp_db_query' }), '使用 db_query')
  assert.equal(now(call('ask_question', 'other', {})), undefined)
  const run = { calls: [], feed: [] } as unknown as Run
  for (const f of ['a.ts', 'b.ts', 'a.ts']) addActivity(run, describe(call('read_file', 'read', {}, 'C:/w/' + f), 'C:\\w')!, 6e4)
  assert.deepEqual([run.feed.length, run.feed[0]!.text, run.calls[0]![1]], [1, '读取 2 个文件', 3])
})

test('整理重放出来的会话', () => {
  const user = (text: string) => ({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } })
  const agent = (text: string, messageId: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId })
  const cmd = { sessionUpdate: 'tool_call', ...call('run_command', 'execute', { CommandLine: 'x' }) }
  const r = replay([user('任务说明'), cmd, cmd, agent('好', '1'), agent('了\n\n任务已完成', '1'), user('继续'), agent('见 [a.ts](file:///C:/w/a.ts)', '2')], 'C:\\w')
  assert.deepEqual(r.messages.map((m) => [m.role, m.text]), [['tool', '运行 2 条命令'], ['agent', '好了'], ['user', '继续'], ['agent', '见 `a.ts`']])
  assert.deepEqual(r.users, ['任务说明', '继续'])
  const talk = new Talk([])
  talk.hear('任务', '1')
  talk.hear('已完成', '1')
  assert.equal(splitMark(talk.text).done, true)
  for (let i = 0; i < 99; i++) talk.hear('y'.repeat(900), 'n' + i)
  assert.ok(talk.list.length <= 34)
})

test('请求翻译成界面内容和答复', () => {
  const ask = (m: string, p: object) => toRequest(m, p, 'r', 'C:\\w')!
  const options = [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }, { optionId: 'b', name: "Always allow 'npm'", kind: 'allow_always' }, { optionId: 'c', name: 'Deny', kind: 'reject_once' }]
  const perm = (c: object, o = options) => ask('session/request_permission', { toolCall: c, options: o })
  const cmd = perm(call('run_command', 'execute', { CommandLine: 'npm i' }))
  assert.deepEqual([cmd.request.kind, cmd.request.what, cmd.request.always, askText(cmd.request)], ['command', 'npm i', "Always allow 'npm'", '想运行 npm i'])
  assert.deepEqual(['allow', 'always', 'deny'].map((d) => (cmd.decide!(d as Decision) as any).outcome.optionId), ['a', 'b', 'c'])
  assert.deepEqual(cmd.cancel, { outcome: { outcome: 'cancelled' } })
  assert.equal(perm(call('run_command', 'execute', { CommandLine: 'x' }), options.filter((o) => o.kind !== 'allow_always')).request.always, undefined)
  assert.equal(askText(perm(call('write_file', 'edit', {}, 'C:\\w\\.env')).request), '想修改 .env')
  assert.equal(askText(perm(call('read_url', 'fetch', { Url: 'https://a.cn' })).request), '想查阅 https://a.cn')
  assert.equal(askText(perm({ ...call('mcp_db_query', 'other', {}) }).request), '想使用 db_query')
  const form = (properties: object, message = 'The agent has a question.') => ask('elicitation/create', { mode: 'form', message, requestedSchema: { type: 'object', properties } })
  const q = form({ q1: { type: 'string', title: '选哪个？', oneOf: [{ const: '1', title: '(Recommended) 甲' }, { const: '2', title: '乙' }] }, q1_other: { type: 'string', title: 'Other' }, q2: { type: 'array', title: '哪些？', items: { anyOf: [{ const: '1', title: '丙' }] } } })
  assert.deepEqual(q.request.questions!.map((x) => [x.id, x.options]), [['q1', [{ name: '甲', note: '推荐' }, { name: '乙', note: undefined }]], ['q2', [{ name: '丙', note: undefined }]]])
  assert.equal(q.request.why, undefined)
  assert.deepEqual(q.answer!({ q1: '甲', q2: '丙' }), { action: 'accept', content: { q1: '1', q2: ['1'] } })
  assert.deepEqual(q.answer!({ q1: '都不要' }), { action: 'accept', content: { q1_other: '都不要' } })
  assert.deepEqual(form({ n: { type: 'integer' }, ok: { type: 'boolean' } }).answer!({ n: '3', ok: '是' }), { action: 'accept', content: { n: 3, ok: true } })
  const plain = form({}, '允许吗')
  assert.deepEqual([plain.request.kind, plain.request.what, (plain.decide!('deny') as any).action], ['other', '允许吗', 'decline'])
  assert.equal(toRequest('fs/read_text_file', {}, 'r', ''), undefined)
})

test('错误说明', () => {
  assert.match(explain({ message: 'dial tcp: connection refused' }), /^连接不上服务.*\ndial/)
  assert.match(explain({ message: 'Please sign in', code: -32000 }), /重新登录/)
  assert.match(explain({ message: '429 Too Many Requests' }), /过于频繁/)
  assert.equal(explain({}), 'agy 没有说明失败原因。')
})

test('判断是否在等答复、是否报告完成', () => {
  assert.ok(asksQuestion('继续吗？') && asksQuestion('请确认效果，拍板后我开始开发。') && !asksQuestion('好了。') && !asksQuestion('已修复 `a?.b`。'))
  assert.deepEqual(splitMark('改好了。\n\n**任务已完成**'), { text: '改好了。', done: true })
  assert.equal(splitMark('任务已完成\n还有三件事\n一\n二\n三').done, false)
})

test('日期、用时和项目查找', () => {
  assert.equal(range('2026-01-13', '2026-01-16'), '1 月 13 日至 16 日')
  assert.equal(clock(3723e3), '1:02:03')
  const n = new Date(2026, 0, 14, 10).getTime()
  assert.equal(ago(n - 3e5, n), '5 分钟前')
  assert.equal(spark([[Math.floor(n / 6e4), 4]], n).at(-1), 4)
  assert.deepEqual(findProjects([{ name: '后台', dir: 'shop' }, { name: 'Shop' }], 'shop').map((p) => p.name), ['Shop', '后台'])
  assert.deepEqual(recentProjects([{ projectId: 'a', createdAt: 1 }, { projectId: 'b', createdAt: 2 }, { projectId: 'a', createdAt: 3 }]), ['a', 'b'])
})
