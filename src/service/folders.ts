// 本机文件夹：浏览、判断是不是 Git 仓库、读取客户端里已有的项目，以及定位文件
import { execFile, spawn } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Folder, FolderList } from '../shared/types.ts'
import { geminiDir } from './talks.ts'

export const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p))
export const isDir = (p: string) => stat(p).then((s) => s.isDirectory(), () => false)
/** 工作树里的 .git 是文件，所以只看存不存在 */
export const isRepo = (p: string) => stat(path.join(p, '.git')).then(() => true, () => false)
const HIDDEN = /^(\.|\$)|^(node_modules|System Volume Information|Recovery|Config\.Msi)$/i
const byName = (a: Folder, b: Folder) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' })

const drives = async () => {
  const all = Array.from('CDEFGHIJKLMNOPQRSTUVWXYZAB', (c) => c + ':\\')
  const ok = await Promise.all(all.map((d) => Promise.race([isDir(d), new Promise<boolean>((r) => setTimeout(() => r(false), 1500))])))
  return all.filter((_, i) => ok[i]).map((d) => ({ name: d.slice(0, 2), path: d, git: false }))
}
/** path 为空时列出盘符（Windows）或用户目录 */
export async function browse(given: string | undefined, added: (p: string) => boolean): Promise<FolderList> {
  const win = process.platform === 'win32'
  const text = given?.trim().replace(/^["']|["']$/g, '')
  if (!text && win) return { path: '', list: await drives() }
  const home = text?.replace(/^~(?=$|[\\/])/, os.homedir()) ?? os.homedir()
  // 单独的盘符表示该盘的当前目录，这里当作根目录
  const dir = path.resolve(/^[a-z]:$/i.test(home) ? home + '\\' : home)
  if (!path.isAbsolute(/^[a-z]:$/i.test(home) ? home + '\\' : home)) throw Object.assign(new Error('请填写完整的文件夹路径'), { code: 'invalid_params' })
  const list = await readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    throw Object.assign(new Error(e.code === 'ENOENT' ? '没有这个文件夹' : e.code === 'ENOTDIR' ? '这是一个文件，不是文件夹' : '没有权限打开这个文件夹'), { code: 'invalid_params' })
  })
  const names = list.filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !HIDDEN.test(d.name)).slice(0, 500)
  const rows = await Promise.all(
    names.map(async (d): Promise<Folder | null> => {
      const p = path.join(dir, d.name)
      if (d.isSymbolicLink() && !(await isDir(p))) return null
      return { name: d.name, path: p, git: await isRepo(p), added: added(p) || undefined }
    })
  )
  const up = path.dirname(dir)
  return { path: dir, parent: up === dir ? (win ? '' : undefined) : up, git: await isRepo(dir), added: added(dir) || undefined, list: rows.filter((r) => !!r).sort(byName) }
}

/** Antigravity 客户端里的项目，以及它们的本机文件夹。只读取，不修改 */
export async function clientProjects(): Promise<{ id: string; name: string; roots: string[] }[]> {
  const dir = path.join(geminiDir(), 'config', 'projects')
  const files = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.endsWith('.json'))
  const out = await Promise.all(
    files.map(async (f) => {
      try {
        const p = JSON.parse(await readFile(path.join(dir, f), 'utf8'))
        if (p.archived) return null
        const roots: string[] = []
        // 普通文件夹和 Git 文件夹的结构不同，但位置都在 folderUri 里
        const walk = (v: unknown): void => {
          if (!v || typeof v !== 'object') return
          for (const [k, x] of Object.entries(v)) {
            if (k === 'folderUri' && typeof x === 'string' && x.startsWith('file:')) {
              const local = toPath(x)
              if (local && !roots.includes(local)) roots.push(local)
            } else walk(x)
          }
        }
        walk(p.projectResources)
        return roots.length ? { id: String(p.id || f.slice(0, -5)), name: String(p.name || path.basename(roots[0]!)), roots } : null
      } catch {
        return null
      }
    })
  )
  return out.filter((x) => !!x)
}
export const toPath = (uri: string) => {
  try {
    return path.resolve(fileURLToPath(uri))
  } catch {
    return undefined
  }
}
/** 在文件管理器里选中文件。不直接打开，避免把脚本当程序运行 */
export const reveal = (file: string) =>
  new Promise<void>((ok, no) => {
    if (process.platform === 'win32') {
      // 资源管理器正常打开也会返回 1，所以不看结果
      spawn('explorer.exe', [`/select,"${file}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).on('error', no).on('spawn', ok).unref()
      return
    }
    const [cmd, ...args] = process.platform === 'darwin' ? ['open', '-R', file] : ['xdg-open', path.dirname(file)]
    execFile(cmd!, args, (e) => (e ? no(new Error('打不开文件所在的文件夹')) : ok()))
  })
/** 用默认浏览器打开看板网页 */
export const launch = (url: string) =>
  new Promise<void>((ok, no) => {
    const [cmd, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] : process.platform === 'darwin' ? ['open', url] : ['xdg-open', url]
    execFile(cmd!, args, { windowsHide: true }, (e) => (e ? no(new Error('没有打开浏览器')) : ok()))
  })
