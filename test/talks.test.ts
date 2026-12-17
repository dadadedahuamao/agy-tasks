import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { NoHub } from '../src/service/hub.ts'
import { deleteConversation, talks } from '../src/service/talks.ts'

/** 创建用于模拟 agy conversations clean 行为的临时 Node 脚本并返回路径 */
async function createFakeAgy(dir: string, logFile: string, mode: 'ok' | 'not-found' | 'fail') {
  const script = path.join(dir, 'fake-agy.mjs')
  const code = `
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + '\\n')
if (${JSON.stringify(mode)} === 'not-found') {
  console.error('Error: conversation "' + (args.at(-1) ?? '') + '" not found')
  process.exit(1)
}
if (${JSON.stringify(mode)} === 'fail') {
  console.error('Error: database is locked')
  process.exit(1)
}
console.log('Deleted 1 conversation')
`
  await writeFile(script, code, 'utf8')
  return script
}

/** 临时覆盖环境变量执行异步断言并在结束时恢复原值 */
async function withEnv(patch: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try {
    await fn()
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

test('无 LS 凭据时通过 agy conversations clean --yes 同步删除本地会话', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-tasks-talks-'))
  try {
    const logFile = path.join(dir, 'calls.log')
    const fake = await createFakeAgy(dir, logFile, 'ok')
    await withEnv(
      {
        AGY_TASKS_AGY: fake,
        ANTIGRAVITY_LS_ADDRESS: undefined,
        ANTIGRAVITY_CSRF_TOKEN: undefined
      },
      async () => {
        const ok = await deleteConversation('conv-demo-001')
        assert.equal(ok, true)
      }
    )
    const calls = (await readFile(logFile, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(calls, [['conversations', 'clean', '--yes', 'conv-demo-001']])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('agy conversations clean 返回 not found 时幂等视为已清理', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-tasks-talks-'))
  try {
    const logFile = path.join(dir, 'calls.log')
    const fake = await createFakeAgy(dir, logFile, 'not-found')
    await withEnv(
      {
        AGY_TASKS_AGY: fake,
        ANTIGRAVITY_LS_ADDRESS: undefined,
        ANTIGRAVITY_CSRF_TOKEN: undefined
      },
      async () => {
        const ok = await deleteConversation('conv-missing-002')
        assert.equal(ok, true)
      }
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('agy conversations clean 出现非不存在错误且无 LS 凭据时向上抛错', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-tasks-talks-'))
  try {
    const logFile = path.join(dir, 'calls.log')
    const fake = await createFakeAgy(dir, logFile, 'fail')
    await withEnv(
      {
        AGY_TASKS_AGY: fake,
        ANTIGRAVITY_LS_ADDRESS: undefined,
        ANTIGRAVITY_CSRF_TOKEN: undefined
      },
      async () => {
        await assert.rejects(() => deleteConversation('conv-locked-003'), /database is locked/)
      }
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('命令行会话由看板启动的服务归档，连续归档只启动一次，关闭后清理地址文件', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-tasks-hub-'))
  try {
    const root = path.join(dir, 'antigravity-cli')
    await mkdir(path.join(root, 'conversations'), { recursive: true })
    await mkdir(path.join(root, 'daemon'))
    for (const id of ['c1', 'c2', 'gone']) await writeFile(path.join(root, 'conversations', id + '.db'), '')
    const log = path.join(dir, 'calls.log')
    const fake = path.join(dir, 'fake-agy.mjs')
    await writeFile(
      fake,
      `
import { appendFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
const args = process.argv.slice(2)
const log = (o) => appendFileSync(${JSON.stringify(log)}, JSON.stringify(o) + '\\n')
log(args[0])
const port = Number(args[2])
createServer((q, s) => {
  let b = ''
  q.on('data', (d) => (b += d)).on('end', () => {
    if (q.headers['x-antigravity-csrf-token'] !== 'secret') return s.writeHead(401).end()
    const o = JSON.parse(b)
    if (o.conversationId === 'gone') return s.writeHead(404).end()
    log([q.url, o])
    s.end('{}')
  })
}).listen(port, '127.0.0.1', () => writeFileSync(${JSON.stringify(path.join(root, 'daemon'))} + '/hub_' + port + '.json', JSON.stringify({ httpPort: port, csrfToken: 'secret' })))
`,
      'utf8'
    )
    await withEnv({ AGY_TASKS_AGY: fake, AGY_TASKS_GEMINI: dir, ANTIGRAVITY_LS_ADDRESS: undefined, ANTIGRAVITY_CSRF_TOKEN: undefined }, async () => {
      assert.equal(await talks.archive!('c1'), true)
      assert.equal(await talks.unarchive!('c2'), true)
      assert.equal(await talks.archive!('gone'), false)
      assert.equal(await talks.archive!('not-cli'), false, '不是命令行会话且没有客户端凭据时跳过')
      await talks.close!()
    })
    const url = '/product.v1.ConversationService/UpdateConversation'
    const calls = (await readFile(log, 'utf8')).trim().split('\n').map((line) => JSON.parse(line))
    assert.deepEqual(calls, ['--hub', [url, { conversationId: 'c1', annotations: { archived: true } }], [url, { conversationId: 'c2', annotations: { archived: false } }]])
    assert.deepEqual(await readdir(path.join(root, 'daemon')), [])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('agy 版本过旧不支持会话服务时给出明确原因', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-tasks-hub-'))
  try {
    await mkdir(path.join(dir, 'antigravity-cli', 'conversations'), { recursive: true })
    await writeFile(path.join(dir, 'antigravity-cli', 'conversations', 'c1.db'), '')
    const fake = path.join(dir, 'old-agy.mjs')
    await writeFile(fake, `console.error('flag provided but not defined: -hub'); process.exit(2)`, 'utf8')
    await withEnv({ AGY_TASKS_AGY: fake, AGY_TASKS_GEMINI: dir }, async () => {
      await assert.rejects(talks.archive!('c1'), NoHub)
    })
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
