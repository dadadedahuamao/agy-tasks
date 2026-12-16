import { useRef, useState } from 'preact/hooks'
import type { Actions, ModalState, PopState, Theme } from './app.tsx'
import { Icon, Modal, Pop } from './base.tsx'
import { categories, issueDraft, newIssue, repository } from './feedback.ts'

declare const APP_LOGO: string
declare const APP_VERSION: string

const waves = (
  <svg class="help-waves" viewBox="0 0 430 186" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="flow" x2="1" y2=".16">
        <stop stop-color="#8b9fff" />
        <stop offset=".46" stop-color="#a898f4" />
        <stop offset="1" stop-color="#709df8" />
        </linearGradient>
    </defs>
    <g fill="none" stroke="url(#flow)" stroke-width=".7">
      {Array.from({ length: 66 }, (_, i) => {
        const t = i / 65
        return <path key={i} opacity={.25 + .3 * t} d={`M-10 ${26+t*93} C105 ${212-125*t} 131 ${8+155*t} 231 95 S360 ${159-153*t} 445 ${26+120*t}`} />
      })}
    </g>
  </svg>
)

const GitHub = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path stroke="none" fill="currentColor" d="M12 .7a11.5 11.5 0 0 0-3.64 22.4c.58.1.79-.26.79-.56v-2.15c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.19 1.76 1.19 1.02 1.76 2.69 1.25 3.35.96.1-.75.4-1.25.73-1.54-2.56-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.18-3.09-.12-.29-.51-1.46.12-3.05 0 0 .97-.31 3.16 1.18a11 11 0 0 1 5.76 0c2.19-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.8 1.18 1.83 1.18 3.09 0 4.42-2.69 5.39-5.25 5.68.41.35.78 1.05.78 2.13v3.17c0 .3.21.66.79.55A11.5 11.5 0 0 0 12 .7Z"/>
  </svg>
)

const Plane = () => (
  <svg class="help-plane" viewBox="0 0 105 75" aria-hidden="true">
    <defs>
      <linearGradient id="fold" x2=".7" y2="1">
        <stop stop-color="#b5caff" />
        <stop offset="1" stop-color="#5269db" />
      </linearGradient>
    </defs>
    <path d="M1 54C12 70 43 66 34 53S11 72 55 45" fill="none" stroke="#92a2df" stroke-dasharray="3 3"/>
    <path fill="url(#fold)" d="M31 27L93 7 72 61 60 43 46 51 47 36Z"/>
    <path fill="#4356b3" d="M47 36L93 7 56 40 46 51Z"/>
    <path fill="#c3cfff" d="M46 51L56 40 64 43Z"/>
    <path fill="url(#fold)" d="M93 7L54 39 72 61Z"/>
    <path fill="#fff" opacity=".64" d="M47 36L93 7 49 35Z"/>
  </svg>
)

const THEMES: [Theme, string, string][] = [['auto', 'monitor', '跟随系统'], ['light', 'sun', '浅色'], ['dark', 'moon', '深色']]

interface HelpProps {
  openLink?: (url:string) => Promise<boolean>
  x: Actions
  modal: ModalState | null
  pop: PopState | null
  say: (message: string) => void
  theme?: Theme
}

// 仅在当前看板内存中保留草稿，切换页面、关闭弹窗时不丢失。
export function Help({ openLink, x, modal, pop, say, theme }: HelpProps) {
  const [category, choose] = useState<typeof categories[number]>(categories[0])
  const [subject, setSubject] = useState('')
  const [detail, setDetail] = useState('')
  const [includeVersion, setVersion] = useState(true)
  const [preview, setPreview] = useState(false)
  const titleRef = useRef<HTMLInputElement>(null)
  const detailRef = useRef<HTMLTextAreaElement>(null)
  const show = (type: 'about' | 'feedback') => {
    setPreview(false)
    x.modal({ type })
  }
  const open = async (url: string) => {
    if (!openLink) {
      window.open(url, '_blank', 'noopener,noreferrer')
      return
    }
    if (!await openLink(url)) {
      try {
        await navigator.clipboard.writeText(url)
        say('无法打开 GitHub，已复制链接，请在浏览器中打开')
      } catch {
        say('无法打开 GitHub，请访问 github.com/dadadedahuamao/agy-tasks')
      }
    }
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      say('已复制')
    } catch {
      say('无法访问剪贴板，请选中文字手动复制')
    }
  }
  if (pop?.type === 'help') return (
    <Pop anchor={pop.anchor} width={288} label="看板选项" onClose={x.closePop}>
      <div class="help-menu">
        <button role="menuitem" class="mi" onClick={() => show('about')}>
          <i><img src={APP_LOGO} alt="" /></i><span>关于任务看板<small>查看版本与插件信息</small></span><Icon n="chevron-right" />
        </button>
        <button role="menuitem" class="mi" onClick={() => show('feedback')}>
          <i><Plane /></i><span>问题与建议<small>报告问题或提出功能建议</small></span><Icon n="chevron-right" />
        </button>
        <button role="menuitem" class="mi" onClick={() => { x.closePop(); void open(repository) }}>
          <i><GitHub /></i><span>GitHub 仓库<small>dadadedahuamao/agy-tasks</small></span><Icon n="arrow-up-right" />
        </button>
      </div>
      {theme && (
        <>
          <div class="sep" />
          <div class="themes" role="radiogroup" aria-label="外观">
            {THEMES.map(([id, icon, name]) => (
              <button role="radio" aria-checked={theme === id} title={name} aria-label={name} onClick={() => x.theme(id)}>
                <Icon n={icon} />
              </button>
            ))}
          </div>
        </>
      )}
    </Pop>
  )
  if (modal?.type !== 'about' && modal?.type !== 'feedback') return null
  const about = modal.type === 'about'
  const draft = issueDraft(category, subject, detail, includeVersion ? APP_VERSION : undefined)
  const submit = () => {
    if (!subject.trim() || !detail.trim()) {
      setPreview(false)
      say('请填写标题和详细描述')
      requestAnimationFrame(() => (!subject.trim() ? titleRef : detailRef).current?.focus())
      return
    }
    if (!draft.url && !preview) {
      setPreview(true)
      return
    }
    void open(draft.url ?? newIssue)
  }
  const tabs = (
    <div class="help-tabs">
      <button aria-pressed={about} onClick={() => show('about')}>关于</button>
      <button aria-pressed={!about} onClick={() => show('feedback')}>问题与建议</button>
    </div>
  )
  return (
    <Modal title={about ? '关于任务看板' : '问题与建议'} cls="help" width={484} tools={tabs} onClose={x.closeModal}>
      {about ? (
        <div class="help-about">
          <div class="help-hero">
            {waves}
            <img src={APP_LOGO} alt="" />
            <h2>任务看板</h2>
            <button title="复制版本号" onClick={() => copy('v' + APP_VERSION)}>v{APP_VERSION}<Icon n="copy" s /></button>
            <p>把多个项目的任务交给 Agent，<br />在一处跟进进度、回复提问、验收结果。</p>
          </div>
          <dl>
            <dt><Icon n="pen-tool" />开发者</dt><dd>程小虎</dd>
            <dt><Icon n="monitor" />运行环境</dt><dd>Antigravity</dd>
            <dt><Icon n="folder" />任务数据</dt><dd>保存在本机</dd>
          </dl>
          <footer>
            <button class="btn" onClick={() => open(repository)}><GitHub />GitHub 仓库<Icon n="arrow-up-right" /></button>
            <button class="btn primary" onClick={() => show('feedback')}><Icon n="message-square" />问题与建议</button>
          </footer>
          <small>© 2026 程小虎</small>
        </div>
      ) : (
        <div class="help-form">
          <div class="help-intro">
            <Plane />
            <h2>写下你的反馈</h2>
            <p>标题和描述会自动填入 GitHub Issue。</p>
          </div>
          {preview ? (
            <div class="help-preview">
              {!draft.url && <p>内容过长，无法自动预填。请先复制内容，再粘贴到 GitHub。</p>}
              <pre>{draft.markdown}</pre>
              <button class="btn ghost" onClick={() => copy(draft.markdown)}><Icon n="copy" />复制内容</button>
            </div>
          ) : (
            <>
              <div class="help-categories">
                {categories.map(c => (
                  <button key={c.name} aria-pressed={category === c} onClick={() => choose(c)}>
                    <Icon n={c.icon} />{c.name}
                  </button>
                ))}
              </div>
              <div class="help-sheet">
                <input ref={titleRef} aria-label="标题" placeholder={category.title} maxLength={100} value={subject} onInput={e => setSubject(e.currentTarget.value)} />
                <textarea ref={detailRef} aria-label="详细描述" placeholder={category.hint} value={detail} onInput={e => setDetail(e.currentTarget.value)} />
                <small><Icon n="file-text" />支持 Markdown<span>{[...detail].length} 字</span></small>
              </div>
              <label>附上插件版本 <span>v{APP_VERSION}</span>
                <input type="checkbox" role="switch" checked={includeVersion} onChange={e => setVersion(e.currentTarget.checked)} />
              </label>
            </>
          )}
          <footer>
            <button class="btn" onClick={() => setPreview(!preview)}><Icon n={preview ? 'pencil' : 'eye'} />{preview ? '返回编辑' : '预览内容'}</button>
            <button class="btn primary" onClick={submit}><GitHub />{!draft.url && !preview ? '查看长文提交方式' : '前往 GitHub 提交'}<Icon n="arrow-up-right" /></button>
          </footer>
          <small>在 GitHub 确认后才会公开，请勿填写敏感信息。</small>
        </div>
      )}
    </Modal>
  )
}
