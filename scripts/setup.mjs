// 安装、升级或卸载插件
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const own = process.platform === 'win32' && path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
const exe = own && existsSync(own) ? own : 'agy'
const run = (...args) => {
  const r = spawnSync(exe, ['plugin', ...args], { stdio: ['ignore', 'inherit', 'inherit'] })
  if (r.error) {
    console.error('没有找到 agy 命令行。看板通过它执行任务，请先安装：https://antigravity.google/docs/cli')
    process.exit(1)
  }
  return r.status === 0
}
if (process.argv.includes('--remove')) {
  const ok = run('uninstall', 'agy-tasks')
  console.log(ok ? '\n已卸载。任务数据还保留在用户目录的 .agy-tasks 文件夹里。' : '\n卸载没有完成。')
  process.exit(ok ? 0 : 1)
}
const ok = run('install', path.join(root, 'plugins', 'agy-tasks'))
console.log(ok ? '\n安装完成。客户端：侧栏「插件」里打开「任务看板」。命令行：在 agy 里输入 /agy-tasks。' : '\n安装没有完成，请查看上面的提示。')
process.exit(ok ? 0 : 1)
