// 安装、升级或卸载插件
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const from = path.join(root, 'plugins', 'agy-tasks')
const at = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'agy-tasks')
const own = process.platform === 'win32' && path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const exe = own && existsSync(own) ? own : 'agy'
const agy = (...args) => {
  const r = spawnSync(exe, ['plugin', ...args], { encoding: 'utf8', windowsHide: true })
  if (r.error) {
    console.error('没有找到 agy 命令行。看板通过它执行任务，请先安装：https://antigravity.google/docs/cli')
    process.exit(1)
  }
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}`.trim() }
}
const end = (ok, text) => {
  console.log(text)
  process.exit(ok ? 0 : 1)
}
/** Windows 上客户端开着时会占用插件目录，agy 不能整个替换，这里逐个更新文件 */
const files = (dir, base = '') => readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(dir, path.join(base, f.name)) : [path.join(base, f.name)]))
const refresh = () => {
  const keep = new Set(files(from))
  for (const f of files(at)) if (!keep.has(f)) rmSync(path.join(at, f), { force: true })
  // 客户端发现这个文件变化后会重新加载插件，所以最后写
  for (const f of [...keep].sort((a, b) => Number(a === 'mcp_config.json') - Number(b === 'mcp_config.json'))) cpSync(path.join(from, f), path.join(at, f), { force: true })
}

if (process.argv.includes('--remove')) {
  const { ok, out } = agy('uninstall', 'agy-tasks')
  if (ok) end(true, '已卸载。任务数据还保留在用户目录的 .agy-tasks 文件夹里。')
  end(false, `${out}\n\n卸载没有完成。如果 Antigravity 客户端或 agy 正在运行，请先关闭再试。`)
}
const { ok, out } = agy('install', from)
if (!ok) {
  if (!existsSync(path.join(at, 'plugin.json'))) end(false, `${out}\n\n安装没有完成，请查看上面的提示。`)
  try {
    refresh()
  } catch (e) {
    end(false, `${e.message}\n\n升级没有完成，请关闭 Antigravity 客户端和 agy 后再试。`)
  }
}
end(true, '安装完成。\n客户端：侧栏里打开「任务看板」，没有出现时在「插件」页查看是否启用。\n命令行：在 agy 里输入 /agy-tasks。')
