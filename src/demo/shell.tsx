// 原型用的外壳：浏览器窗口、Antigravity 应用和终端。插件产物不包含它
import type { ComponentChildren } from 'preact'
import { Icon, Logo } from '../ui/base.tsx'

/** Antigravity 客户端。尺寸和颜色按 Windows 中文版的实际界面量取 */
const Mark = () => (
  <svg class="ag" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M2.2 20.2c2.6-1.4 4.3-5 5.7-9.300C9 7.3 10 4 12 4s3 3.3 4.1 6.900c1.4 4.3 3.1 7.9 5.7 9.3-2.7.5-5.3-4.7-9.8-4.700s-7.1 5.2-9.8 4.700z" fill="currentColor" />
  </svg>
)
const PROJECTS = ['商城前端', '订单服务', '数据报表', '移动端', '组件库', '文档站点', '搜索服务', '支付网关']
export const Client = ({ side, children }: { side?: boolean; children: ComponentChildren }) => (
  <div class="ac">
    <div class="ac-bar" aria-hidden="true">
      <Mark />
      <Icon n="chevron-down" s />
      <Icon n="panel-left" />
      <Icon n="arrow-left" />
      <Icon n="arrow-right" />
      <Icon n="search" />
      <span class="where">
        {side ? <><span>商城前端</span> / 重构缓存模块</> : <><span>插件</span> / 任务看板</>}
      </span>
      <i />
      <Icon n="refresh-cw" s />
      <Icon n="ellipsis-vertical" />
      {side && <Icon n="panel-right" />}
      <span class="sys">
        <svg viewBox="0 0 12 12"><path d="M1 6h10" /></svg>
        <svg viewBox="0 0 12 12"><path d="M1.5 3.500h7v7h-7zM3.5 3.500v-2h7v7h-2" /></svg>
        <svg viewBox="0 0 12 12"><path d="m1.5 1.5 9 9m0-9-9 9" /></svg>
      </span>
    </div>
    <div class="ac-body">
      <aside aria-hidden="true">
        <p class={side ? '' : 'plain'}><Icon n="plus" />新建会话</p>
        <p><Icon n="clock" />自动化</p>
        <p><Icon n="layout-grid" />插件</p>
        <p class={'sub' + (side ? '' : ' on')}><Logo />任务看板</p>
        <p><Icon n="sliders-horizontal" />Powertools</p>
        <small>项目<Icon n="sliders-horizontal" s /></small>
        {PROJECTS.map((n, i) => (
          <>
            <p class="prj"><Icon n="folder" />{n}</p>
            {side && !i && <p class="conv on">重构缓存模块</p>}
          </>
        ))}
        <p class="set"><Icon n="settings" />设置</p>
      </aside>
      {side ? (
        <>
          <section class="ac-sheet ac-chat">
            <div class="me">打开任务看板，看看还有哪些事在等我</div>
            <div class="step"><Icon n="columns-3" s />已打开任务看板</div>
            <p>看板已经在右边打开。现在有 3 项任务在等你处理：「调整登录页适配」可以验收，「重构缓存模块」要运行一条命令，「确认数据迁移方案」需要你确认。</p>
            <div class="cmp">
              <div><Icon n="monitor" s />此电脑<Icon n="folder" s />商城前端<Icon n="git-branch" s />main</div>
              <section>
                <span>输入任何问题，输入 @ 提及，输入 / 执行操作</span>
                <footer><Icon n="plus" s />Gemini 4 Neon <em>Medium</em><i /><Icon n="mic" s /><b /></footer>
              </section>
            </div>
          </section>
          <section class="ac-sheet ac-side">
            <nav><span class="on"><Logo />任务看板<Icon n="x" s /></span><span>审阅</span><span>终端</span><Icon n="plus" s /></nav>
            <div class="ac-app">{children}</div>
          </section>
        </>
      ) : (
        <section class="ac-sheet ac-app">{children}</section>
      )}
    </div>
  </div>
)
/** 只用命令行时，看板在浏览器里打开 */
export const Browser = ({ waits, children }: { waits: number; children: ComponentChildren }) => (
  <div class="bw">
    <div class="bw-tabs" aria-hidden="true">
      <div class="bw-tab">
        <Logo />({waits}) 任务看板
        <Icon n="x" s />
      </div>
      <Icon n="plus" s />
    </div>
    <div class="bw-url" aria-hidden="true">
      <Icon n="arrow-left" />
      <Icon n="arrow-right" />
      <Icon n="refresh-cw" s />
      <span>
        <Icon n="info" s />
        127.0.0.1:4173
      </span>
    </div>
    <div class="bw-app">{children}</div>
  </div>
)
/** 从终端打开看板 */
export const Terminal = () => (
  <div class="tw">
    <div class="tw-bar">
      <span>
        <Icon n="square-terminal" s />
        PowerShell
      </span>
    </div>
    <pre>
      <i>PS D:\work\shop-web&gt;</i> agy{'\n\n'}
      <b>Antigravity CLI</b> 1.5.31{'\n'}
      <i>D:\work\shop-web</i>
      {'\n\n'}
      <u>&gt; /agy-tasks</u>
      {'\n\n'}
      <em>●</em> agy-tasks_board · open{'\n'}
      {'  '}看板已在浏览器中打开：http://127.0.0.1:4173{'\n'}
      {'  '}当前项目「商城前端」已加入看板。{'\n\n'}
      <em>●</em> 任务看板已经打开。2 项任务正在执行，3 项在等你处理。{'\n\n'}
      <i>────────────────────────────────────────────────────────────────────────</i>
      {'\n'}&gt; <s />
    </pre>
  </div>
)

/** 场景切换条 */
export function Bar({ scenes, scene, dark, small }: { scenes: [string, string][]; scene: string; dark: boolean; small: boolean }) {
  const go = (p: Record<string, string | null>) => {
    const q = new URLSearchParams(location.search)
    for (const [k, v] of Object.entries(p)) v ? q.set(k, v) : q.delete(k)
    location.search = q.toString()
  }
  const i = Math.max(0, scenes.findIndex(([id]) => id === scene))
  const step = (n: number) => go({ s: scenes[(i + scenes.length + n) % scenes.length]![0] })
  return (
    <div class="pt-bar">
      <b>任务看板 for agy</b>
      <span>原型，界面上的操作都可以点</span>
      <i />
      <button aria-label="上一个场景" onClick={() => step(-1)}>
        <Icon n="chevron-left" />
      </button>
      <select aria-label="场景" value={scenes[i]![0]} onChange={(e) => go({ s: e.currentTarget.value })}>
        {scenes.map(([id, name]) => (
          <option value={id}>{`${id} ${name}`}</option>
        ))}
      </select>
      <button aria-label="下一个场景" onClick={() => step(1)}>
        <Icon n="chevron-right" />
      </button>
      <button onClick={() => go({ theme: dark ? null : 'dark' })}>{dark ? '浅色' : '深色'}</button>
      <button onClick={() => go({ size: small ? null : 'small' })}>{small ? '宽窗口' : '窄窗口'}</button>
    </div>
  )
}
