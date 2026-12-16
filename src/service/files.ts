// 数据目录、文件键值存储和本地连接地址
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { KV } from './store.ts'

/**
 * 任务、图片和工作树都放在这里，卸载或升级插件时不受影响。
 * 不放在 ~/.gemini 里：那是 agy 的受保护目录，在里面改文件每次都要确认
 */
export const dataDir = () => path.resolve(process.env.AGY_TASKS_HOME || path.join(os.homedir(), '.agy-tasks'))
/** 每个数据目录对应一个后台，用它的路径区分 */
export const socketPath = (dir: string) => {
  const id = createHash('sha256').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 16)
  return process.platform === 'win32' ? `\\\\.\\pipe\\agy-tasks-${id}` : path.join(os.tmpdir(), `agy-tasks-${id}.sock`)
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** 先写临时文件再替换，写到一半断电也不会损坏原来的内容 */
export async function writeAtomic(file: string, text: string, mode?: number) {
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, text, { mode })
  for (let i = 0; ; i++)
    try {
      return await rename(tmp, file)
    } catch (e) {
      // Windows 上文件被杀毒软件等短暂占用时，稍后重试
      if (i >= 8 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) {
        await rm(tmp, { force: true })
        throw e
      }
      await pause(20 << i)
    }
}

/** 一个键一个 JSON 文件。冒号不能出现在 Windows 文件名里，用 ~ 代替 */
export function fileKV(dir: string): KV {
  const file = (key: string) => path.join(dir, key.replace(/:/g, '~') + '.json')
  return {
    async get(key) {
      const text = await readFile(file(key), 'utf8').catch((e) => {
        if (e.code === 'ENOENT') return null
        throw e
      })
      return text === null ? null : JSON.parse(text)
    },
    async set(key, value) {
      await mkdir(dir, { recursive: true })
      await writeAtomic(file(key), JSON.stringify(value))
    },
    delete: (key) => rm(file(key), { force: true }),
    keys: async () => (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5).replace(/~/g, ':'))
  }
}

/** 连接后台时出示的口令，只有本机当前用户能读到 */
export async function secret(dir: string) {
  const file = path.join(dir, 'token')
  const read = () => readFile(file, 'utf8').then((s) => s.trim(), () => '')
  const old = await read()
  if (old) return old
  await mkdir(dir, { recursive: true })
  // 两个进程同时创建时，以先写入的为准
  await writeFile(file, randomBytes(24).toString('hex'), { flag: 'wx', mode: 0o600 }).catch(() => {})
  for (let i = 0; i < 20; i++) {
    const s = await read()
    if (s.length === 48) return s
    await pause(25)
  }
  throw new Error('无法读取任务看板的数据目录')
}
