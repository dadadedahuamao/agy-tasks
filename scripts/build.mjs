// 构建插件产物到 plugins/agy-tasks/dist。--prototype 生成单文件原型
import { build } from 'esbuild'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => path.join(root, ...p)
const { version } = JSON.parse(await readFile(at('package.json'), 'utf8'))
const logo = await readFile(at('plugins/agy-tasks/assets/logo.svg'))
const define = { APP_LOGO: JSON.stringify('data:image/svg+xml;base64,' + logo.toString('base64')), APP_VERSION: JSON.stringify(version) }
const icons = { name: 'icons', setup: (b) => b.onResolve({ filter: /^virtual:icons$/ }, () => ({ path: at('src/ui/icons.json') })) }

/** 打成一个不依赖外部资源的页面：嵌在应用里时不能再加载其他文件 */
const page = async (entry, css) => {
  const js = await build({
    entryPoints: [at(entry)], write: false, bundle: true, format: 'iife', target: 'chrome120', minify: true, charset: 'utf8',
    jsx: 'automatic', jsxImportSource: 'preact', plugins: [icons], define, legalComments: 'none', logLevel: 'warning'
  })
  const style = (await Promise.all(css.map((f) => readFile(at(f), 'utf8')))).join('\n')
  const font = await readFile(at('src/ui/geist.woff2'))
  const min = await build({ stdin: { contents: style.replace('__GEIST_FONT__', 'data:font/woff2;base64,' + font.toString('base64')), loader: 'css' }, write: false, minify: true, charset: 'utf8', target: 'chrome120', logLevel: 'warning' })
  const safe = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>任务看板</title>
<style>${min.outputFiles[0].text}</style>
</head>
<body>
<div id="app"></div>
<script>${safe}</script>
</body>
</html>
`
}

if (process.argv.includes('--prototype')) {
  await mkdir(at('docs/prototype'), { recursive: true })
  await writeFile(at('docs/prototype/Agy-Tasks.html'), await page('src/demo/main.tsx', ['src/ui/tasks.css', 'src/ui/prompt.css', 'src/demo/shell.css']))
} else {
  const out = at('plugins/agy-tasks/dist')
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  await writeFile(path.join(out, 'board.html'), await page('src/ui/main.tsx', ['src/ui/tasks.css', 'src/ui/prompt.css', 'src/ui/page.css']))
  await build({
    entryPoints: [at('src/service/server.ts'), at('src/service/daemon.ts'), at('src/service/page.ts')], outdir: out, outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm',
    target: 'node20', charset: 'utf8', define, legalComments: 'none', logLevel: 'warning'
  })
  const licenses = [['Geist (OFL)', 'src/ui/LICENSE-geist.txt'], ['Preact (MIT)', 'node_modules/preact/LICENSE'], ['Lucide (ISC)', 'src/ui/LICENSE-lucide.txt']]
  const texts = await Promise.all(licenses.map(async ([name, file]) => `${name}\n\n${(await readFile(at(file), 'utf8')).trim()}\n`))
  await writeFile(path.join(out, 'LICENSES.txt'), texts.join('\n---\n\n'))
}
