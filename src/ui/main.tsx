// 插件页面入口
import { render } from 'preact'
import { App } from './app.tsx'
import { open } from './bridge.ts'
import { VERSION } from './forms.tsx'

const root = document.getElementById('app')!
open(VERSION).then(
  (api) => render(<App api={api} />, root),
  () => render(<p class="alone">没有连接上 Antigravity，请关闭后重新打开任务看板。</p>, root)
)
