import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Service } from '../src/service/service.ts'
import type { Client } from '../src/service/client.ts'
import type { Talks } from '../src/service/talks.ts'
import { type KV, Store } from '../src/service/store.ts'
import type { TaskInput } from '../src/shared/types.ts'
// @ts-expect-error 测试用的脚本没有类型声明
import { connectTo, World } from './agy.mjs'

export const wait = (ms = 15) => new Promise((r) => setTimeout(r, ms))
export async function until(fn: () => unknown, ms = 3000) {
  const end = Date.now() + ms
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('等待超时：' + fn)
    await wait(3)
  }
}
export const temp = () => mkdtempSync(path.join(os.tmpdir(), 'at-'))
export const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
export function repo(dir = temp()) {
  mkdirSync(path.join(dir, 'src'), { recursive: true })
  git(dir, 'init', '-qb', 'main')
  writeFileSync(path.join(dir, 'src/a.ts'), 'a\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'x')
  return dir
}
export function memory(data = new Map<string, unknown>()): KV & { data: Map<string, unknown>; fail: boolean } {
  return {
    data,
    fail: false,
    get: async (k) => structuredClone(data.get(k) ?? null),
    async set(k, v) {
      if (this.fail) throw new Error('disk full')
      data.set(k, JSON.parse(JSON.stringify(v)))
    },
    delete: async (k) => data.delete(k),
    keys: async () => [...data.keys()]
  }
}
/** 每个测试使用独立的数据目录和仓库 */
export async function setup(o: { kv?: ReturnType<typeof memory>; world?: any; dir?: string; now?: number; resume?: boolean; outer?: { name: string; roots: string[] }[]; bare?: boolean; deleteTalk?: ((id: string) => Promise<boolean>) | null; client?: Client } = {}) {
  const kv = o.kv ?? memory()
  const dir = o.dir ?? temp()
  const world = o.world ?? new World(repo())
  const clock = { t: o.now ?? new Date(2026, 0, 14, 10).getTime() }
  const posts: [string, any][] = []
  const links: string[] = []
  /** 会话文件的写入时间，以及是否在终端里打开着 */
  const files = new Map<string, { at: number; open: boolean }>()
  /** 会话归档与取消归档记录 */
  const archivedOps: [string, string][] = []
  /** 设置后会话归档与取消归档都会失败 */
  const archiveFail: { error?: Error } = {}
  /** 会话删除调用记录 */
  const deletedOps: string[] = []
  const talkDelete = {
    fn:
      o.deleteTalk === undefined
        ? async (id: string) => {
            deletedOps.push(id)
            return true
          }
        : o.deleteTalk
  }
  const talks: Talks = {
    stamp: async (id) => files.get(id) ?? { at: 1, open: false },
    busy: async (id) => !!files.get(id)?.open,
    show: async (id, cwd) => void links.push(`${id} ${cwd}`),
    archive: async (id) => {
      archivedOps.push(['archive', id])
      if (archiveFail.error) throw archiveFail.error
      return true
    },
    unarchive: async (id) => {
      archivedOps.push(['unarchive', id])
      if (archiveFail.error) throw archiveFail.error
      return true
    },
    ...(o.deleteTalk === null
      ? {}
      : {
          delete: async (id: string) => {
            if (!talkDelete.fn) return false
            return talkDelete.fn(id)
          }
        })
  }
  const store = new Store(kv)
  const s = new Service({ store, dir, connect: connectTo(world), pace: 0.02, now: () => clock.t, post: (e, p) => posts.push([e, p]), talks, client: o.client, outer: async () => o.outer ?? [], reveal: async (f) => void links.push(f) })
  await s.init(o.resume)
  if (!o.bare) await s.addProject(world.root)
  await s.refresh(true)
  const input = (v: Partial<TaskInput> = {}): TaskInput => ({
    title: '修复分页', desc: '第二页重复', accept: [{ text: '翻页不重复', done: false }], projectId: world.root, workspaceId: world.root, access: 'ask', priority: 'normal', worktree: false, ...v
  })
  const task = (id: string) => store.tasks.get(id)!
  /** 创建并执行 */
  const go = async (desc: string, v: Partial<TaskInput> = {}) => {
    const r = await s.save(input({ desc, ...v, run: true }))
    if (r.error) throw new Error(r.error)
    return task(r.task.id)
  }
  const sent = (m: string) => world.log.filter((x: any[]) => x[0] === m).map((x: any[]) => x[1])
  return { s, store, kv, dir, world, clock, posts, links, files, archivedOps, archiveFail, deletedOps, talkDelete, input, task, go, sent }
}
