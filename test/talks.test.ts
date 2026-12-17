import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { deleteConversation } from '../src/service/talks.ts'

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
