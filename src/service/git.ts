// Git 查询和工作树。直接执行 git，不经过命令解释器，也不弹出窗口
import { execFile } from 'node:child_process'
import { mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import type { FileChange } from '../shared/types.ts'

const run = (cwd: string, args: string[], timeout = 1e4) =>
  new Promise<string>((ok, no) =>
    execFile('git', ['-c', 'core.quotepath=off', '-c', 'core.longpaths=true', ...args], { cwd, windowsHide: true, timeout, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (e, out, err) =>
      e ? no(new Error(err.trim() || e.message)) : ok(out)
    )
  )
const git = (cwd: string, ...args: string[]) => run(cwd, ['--no-optional-locks', ...args])
const MAX = 200

async function lineCount(file: string) {
  try {
    const s = await stat(file)
    if (!s.isFile() || s.size > 1 << 20) return 0
    const t = await readFile(file)
    if (t.includes(0)) return 0
    let n = 0
    for (const b of t) if (b === 10) n++
    return t.length && t.at(-1) !== 10 ? n + 1 : n
  } catch {
    return 0
  }
}

/** 仓库根目录。不是 Git 目录时为空 */
export const top = (dir: string) => git(dir, 'rev-parse', '--show-toplevel').then((s) => s.trim(), () => undefined)
/** 相对 base 的全部改动，含未跟踪文件。不是 Git 目录时返回 null */
export async function changes(root: string, base?: string): Promise<FileChange[] | null> {
  try {
    // 统一从仓库根目录统计，子目录也能得到完整路径
    const dir = await top(root)
    if (!dir) return null
    const [num, extra] = await Promise.all([
      base ? git(dir, 'diff', '--numstat', '-z', '--no-renames', base, '--') : Promise.resolve(''),
      git(dir, 'ls-files', '--others', '--exclude-standard', '-z')
    ])
    const out: FileChange[] = []
    for (const rec of num.split('\0').filter(Boolean)) {
      const [add, del, ...rest] = rec.split('\t')
      const p = rest.join('\t')
      if (p) out.push({ path: p, add: Number(add) || 0, del: Number(del) || 0 })
    }
    for (const p of extra.split('\0').filter(Boolean).slice(0, MAX)) out.push({ path: p, add: await lineCount(path.join(dir, p)), del: 0 })
    return out
  } catch {
    return null
  }
}
export const head = (root: string) => git(root, 'rev-parse', '--verify', 'HEAD').then((s) => s.trim(), () => undefined)
const sig = (f: FileChange) => `${f.add}/${f.del}`
export const baselineOf = (list: FileChange[]) => Object.fromEntries(list.slice(0, MAX).map((f) => [f.path, sig(f)]))
/** 去掉启动前就存在且没有继续变化的改动 */
export const sinceBaseline = (list: FileChange[], baseline: Record<string, string> = {}) => list.filter((f) => baseline[f.path] !== sig(f)).slice(0, MAX)

export interface Tree { path: string; branch: string }
/** 仓库的全部工作树，第一个是主目录。不是 Git 目录时返回 null */
export async function trees(root: string): Promise<Tree[] | null> {
  const out = await git(root, 'worktree', 'list', '--porcelain').catch(() => null)
  if (out === null) return null
  return out
    .split(/\r?\n\r?\n/)
    .filter((b) => b.startsWith('worktree ') && !/^(bare|prunable)/m.test(b))
    .map((b) => ({
      path: path.normalize(/^worktree (.+)$/m.exec(b)![1]!),
      branch: /^branch refs\/heads\/(.+)$/m.exec(b)?.[1] ?? /^HEAD (\w{7})/m.exec(b)?.[1] ?? ''
    }))
}
/** 新建工作树和同名分支。分支或目录已经被占用时在后面加序号 */
export async function addTree(root: string, dir: string, branch: string): Promise<Tree> {
  if (!(await head(root))) throw new Error('仓库还没有任何提交，不能新建工作树')
  await mkdir(path.dirname(dir), { recursive: true })
  const taken = async (n: string, p: string) =>
    (await stat(p).then(() => true, () => false)) || (await git(root, 'show-ref', '--verify', '--quiet', 'refs/heads/' + n).then(() => true, () => false))
  for (let i = 1; i < 50; i++) {
    const end = i > 1 ? '-' + i : ''
    if (await taken(branch + end, dir + end)) continue
    await run(root, ['worktree', 'add', '-b', branch + end, dir + end], 3e5)
    return { path: dir + end, branch: branch + end }
  }
  throw new Error(`分支 ${branch} 已经存在`)
}
/** 删除工作树目录，分支保留。有未提交的改动时 Git 会拒绝 */
export async function removeTree(dir: string) {
  const list = await trees(dir)
  if (!list) throw new Error('工作树已经不存在')
  await run(list[0]!.path, ['worktree', 'remove', dir], 6e4)
}
