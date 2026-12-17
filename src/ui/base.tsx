// 基础组件
import type { ComponentChildren, JSX, RefObject } from 'preact'
import { createPortal } from 'preact/compat'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import ICONS from 'virtual:icons'
import type { FeedKind, Folder, Priority, Project, Reason, Status as S } from '../shared/types.ts'
import { clock, findProjects } from '../shared/util.ts'
import { db, env, otherFolders } from './env.ts'

export const STATUS: Record<S, string> = { todo: '未开始', running: '进行中', pending: '待处理', done: '已完成' }
export const STATUS_IDS = Object.keys(STATUS) as S[]
export const PRIORITY: Record<Priority, string> = { urgent: '紧急', high: '高', normal: '普通', low: '低' }
export const PRIORITIES = Object.entries(PRIORITY) as [Priority, string][]
export const REASON: Record<Reason, string> = {
  question: '等你确认', permission: '等你授权', review: '交付待验收', paused: '未报告完成', failed: '执行失败', stopped: '已停止', lost: '执行已中断'
}
export const FEED_ICON: Record<FeedKind, string> = {
  start: 'play', read: 'eye', edit: 'pencil', run: 'square-terminal', search: 'search', web: 'globe', ask: 'message-square',
  done: 'check', stop: 'square', fail: 'triangle-alert', reply: 'send', other: 'wrench'
}
type Kids = { children?: ComponentChildren }

export const useTick = (on: boolean, ms = 1000) => {
  const [, set] = useState(0)
  useEffect(() => {
    if (!on || env.frozen) return
    const i = setInterval(() => set((n) => n + 1), ms)
    return () => clearInterval(i)
  }, [on, ms])
}

export const Icon = ({ n, s }: { n: string; s?: boolean }) => (
  <svg class={'i' + (s ? ' s' : '')} viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[n] ?? '' }} />
)
/** 看板上的两列任务。和插件的 assets/logo.svg 是同一个图形 */
export const Logo = () => (
  <svg class="logo" viewBox="0 0 24 24" aria-hidden="true">
    <rect x=".5" y=".5" width="23" height="23" rx="7" fill="#d6e7ff" />
    <rect x="4.6" y="5" width="6.6" height="14" rx="2.1" fill="#5a9bf8" />
    <rect x="12.8" y="5" width="6.6" height="8.2" rx="2.1" fill="#ffb469" />
  </svg>
)
/** idle 用于没有任务的分组标题，避免看起来仍在执行 */
export const Status = ({ s, idle }: { s: S; idle?: boolean }) => (
  <svg class={'st ' + s} viewBox="0 0 16 16" fill="none" aria-hidden="true">
    {s === 'todo' && <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.1 2.6" />}
    {s === 'running' && (
      <>
        <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.7" opacity=".25" />
        <path class={idle ? '' : 'spin'} d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
      </>
    )}
    {s === 'pending' && (
      <>
        <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="1.6" />
        <path d="M8 4.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" />
      </>
    )}
    {s === 'done' && (
      <>
        <circle cx="8" cy="8" r="6.8" fill="currentColor" />
        <path d="m5.2 8.2 1.9 1.9 3.7-4" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
      </>
    )}
  </svg>
)
export const Chip = ({ s }: { s: S }) => (
  <span class={'chip ' + s}>
    <Status s={s} />
    {STATUS[s]}
  </span>
)
const BARS: Record<Priority, number> = { urgent: 3, high: 3, normal: 2, low: 1 }
/** 模型图标。看板只提供 Gemini 系列，其他的只会出现在以前的任务里 */
export const ModelMark = ({ name }: { name?: string }) => (/^gemini/i.test(name ?? '') ? <span class="gem" aria-hidden="true" /> : <Icon n="sparkles" s />)
export const Prio = ({ p }: { p: Priority }) => (
  <span class={'prio ' + p} role="img" aria-label={'优先级' + PRIORITY[p]} title={'优先级：' + PRIORITY[p]}>
    {[0, 1, 2].map((i) => (
      <i class={i < BARS[p] ? 'f' : ''} />
    ))}
  </span>
)
/** 卡片上沿的波纹：每个时间段的调用次数决定起伏，没有活动时是一条平线，两端收进圆角 */
export const wave = (v: number[], steps = 96) => {
  const max = Math.max(...v, 1)
  return Array.from({ length: steps + 1 }, (_, i) => {
    const p = (i / steps) * (v.length - 1)
    const k = Math.min(v.length - 2, Math.floor(p))
    const e = (1 - Math.cos((p - k) * Math.PI)) / 2
    const h = (v[k]! * (1 - e) + v[k + 1]! * e) / max
    const ripple = 0.8 + 0.2 * Math.sin(i * 2.4) * Math.cos(i * 0.83)
    const edge = Math.min(1, i / 7, (steps - i) / 7)
    return (1 + h * ripple * 8) * edge * edge * (3 - 2 * edge)
  })
}
export const Wave = ({ v }: { v: number[] }) => {
  const line = wave(v).map((h, i) => `${((i / 96) * 200).toFixed(1)} ${(10 - h).toFixed(2)}`).join('L')
  return (
    <svg class="wave" viewBox="0 0 200 10" preserveAspectRatio="none" aria-hidden="true">
      <path class="f" d={`M0 10L${line}L200 10Z`} />
      <path class="l" d={`M${line}`} />
    </svg>
  )
}

export const Elapsed = ({ from, to }: { from: number; to?: number }) => {
  useTick(!to)
  return <span class="num">{clock((to ?? env.now()) - from)}</span>
}
export const Check = ({ on, onClick, label, children }: { on: boolean; onClick: () => void; label?: string } & Kids) => (
  <button type="button" class="ck" role="checkbox" aria-checked={on} aria-label={label} onClick={onClick}>
    <span class={'cb' + (on ? ' on' : '')}>
      <Icon n="check" />
    </span>
    {children}
  </button>
)
/** 支持未选、半选、全选与禁用态的三态复选框控件 */
export const TriCheck = ({
  state,
  disabled,
  locked,
  cls = '',
  label,
  title,
  onClick,
  children
}: {
  state: 'off' | 'some' | 'on'
  disabled?: boolean
  locked?: boolean
  cls?: string
  label?: string
  title?: string
  onClick?: (e: MouseEvent) => void
} & Kids) => (
  <button
    type="button"
    class={'ck tri' + (locked ? ' locked' : '') + (cls ? ' ' + cls : '')}
    role="checkbox"
    aria-checked={state === 'some' ? 'mixed' : state === 'on'}
    aria-disabled={disabled || locked || undefined}
    aria-label={label}
    title={title}
    disabled={disabled}
    onClick={onClick}
  >
    <span class={'cb pick-cb' + (state !== 'off' ? ' on' : '') + (state === 'some' ? ' half' : '') + (disabled || locked ? ' dis' : '')}>
      <Icon n={state === 'some' ? 'minus' : 'check'} />
    </span>
    {children}
  </button>
)
export const Hit = ({ text, q }: { text: string; q: string }) => {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1
  return i < 0 ? (
    <>{text}</>
  ) : (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}

/* 浮层打开后焦点落在容器上，Esc 和 Tab 始终作用于最上层；仅当触发前为键盘可见焦点时关闭后归还给触发处，避免鼠标点击后按 Esc 残留焦点框 */
const surfaces: { el: HTMLElement; close: { current: () => void } }[] = []
document.addEventListener('keydown', (e) => {
  const top = surfaces.at(-1)
  if (!top || e.isComposing || (e.key !== 'Escape' && e.key !== 'Tab')) return
  if (e.key === 'Escape') return top.close.current()
  const f = [...top.el.querySelectorAll<HTMLElement>('button:not(:disabled),input,textarea,[tabindex="0"]')].filter((x) => x.offsetParent)
  const i = f.indexOf(document.activeElement as HTMLElement)
  if (f.length && i >= 0 && i !== (e.shiftKey ? 0 : f.length - 1)) return
  e.preventDefault()
  f.at(e.shiftKey ? -1 : 0)?.focus()
})
export const surfaceOpen = () => surfaces.length > 0
/** 注册浮层焦点栈并在关闭时按触发方式决定是否归还焦点 */
export function useSurface(ref: RefObject<HTMLElement>, onClose: () => void) {
  const close = useRef(onClose)
  close.current = onClose
  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null
    const restoreBack = !!back && back !== document.body && typeof back.matches === 'function' && back.matches(':focus-visible')
    const me = { el: ref.current!, close }
    surfaces.push(me)
    me.el.focus({ preventScroll: true })
    return () => {
      surfaces.splice(surfaces.indexOf(me), 1)
      const next = restoreBack && back.isConnected ? back : surfaces.at(-1)?.el
      next?.focus({ preventScroll: true })
    }
  }, [])
}

/** 通用模态弹窗，支持 ESC 关闭最上层且禁止点击遮罩或失焦自动关闭 */
export const Modal = ({ title, sub, tools, cls = '', width = 460, onClose, onPaste, foot, children }: { title: string; sub?: string; tools?: ComponentChildren; cls?: string; width?: number; onClose: () => void; onPaste?: (e: ClipboardEvent) => void; foot?: ComponentChildren } & Kids) => {
  const ref = useRef<HTMLDivElement>(null)
  useSurface(ref, onClose)
  // 正在操作的按钮被移除后焦点会丢失，收回到弹窗，键盘和粘贴才能继续使用
  useLayoutEffect(() => {
    if (document.activeElement === document.body && surfaces.at(-1)?.el === ref.current) ref.current!.focus({ preventScroll: true })
  })
  return (
    <div class="layer">
      <div class="scrim" />
      <div class="modal-wrap">
        <div class={'modal' + (cls && ' ' + cls)} ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: width + 'px' }} onPaste={onPaste}>
          <div class="m-h">
            <h2>
              {title}
              {sub && <small class="trunc">{sub}</small>}
            </h2>
            {tools}
            <button class="ib" aria-label="关闭" onClick={onClose}>
              <Icon n="x" />
            </button>
          </div>
          <div class="m-b">{children}</div>
          {foot && <div class="m-f">{foot}</div>}
        </div>
      </div>
    </div>
  )
}

export interface Anchor { left: number; right: number; top: number; bottom: number; width?: number }
export const Pop = ({ anchor, width, align = 'start', onClose, children, label }: { anchor: Anchor; width?: number; align?: 'start' | 'end'; onClose: () => void; label: string } & Kids) => {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<JSX.CSSProperties>({ left: 0, top: 0, opacity: 0 })
  useLayoutEffect(() => {
    const p = ref.current!
    const r = p.closest('.ot')!.getBoundingClientRect()
    const w = p.offsetWidth
    const h = p.offsetHeight
    const x = align === 'end' ? anchor.right - r.left - w : anchor.left - r.left
    let y = anchor.bottom - r.top + 6
    if (y + h > r.height - 8) {
      const up = anchor.top - r.top - h - 6
      y = up >= 8 ? Math.min(up, r.height - h - 8) : Math.max(8, r.height - h - 8)
    }
    setPos({ left: Math.min(Math.max(8, x), r.width - w - 8) + 'px', top: y + 'px', opacity: 1 })
  }, [anchor])
  useSurface(ref, onClose)
  const move = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const f = [...ref.current!.querySelectorAll<HTMLElement>('.mi:not(:disabled)')]
    if (!f.length) return
    e.preventDefault()
    const i = f.indexOf(document.activeElement as HTMLElement)
    const step = e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : -1
    f[(i + step + f.length) % f.length]!.focus()
  }
  const dismiss = (e: Event) => {
    e.preventDefault()
    onClose()
  }
  return (
    <div class="layer" style={{ zIndex: 30 }}>
      <div class="scrim clear" onClick={onClose} onContextMenu={dismiss} />
      <div class="pop" ref={ref} tabIndex={-1} role="menu" aria-label={label} style={{ width: width ? width + 'px' : 'auto', ...pos }} onKeyDown={move}>
        {children}
      </div>
    </div>
  )
}
/** 挂到应用根节点，避免被滚动容器裁切 */
export const Portal = ({ children }: Kids) => createPortal(<>{children}</>, document.querySelector('.ot')!)

interface ItemProps extends Kids {
  icon?: string
  mark?: ComponentChildren
  sub?: ComponentChildren
  /** 名称下面的一行说明 */
  note?: string
  on?: boolean
  danger?: boolean
  disabled?: boolean
  title?: string
  onClick: () => void
}
/** 弹出菜单中的单个操作项 */
export const MI = ({ icon, mark, children, sub, note, on, danger, disabled, title, onClick }: ItemProps) => (
  <button type="button" class={'mi' + (danger ? ' danger' : '') + (note ? ' two' : '')} role="menuitem" disabled={disabled} title={title} onClick={onClick}>
    {mark}
    {icon && <Icon n={icon} />}
    {note ? (
      <span class="grow">
        {children}
        <small>{note}</small>
      </span>
    ) : (
      <span class="trunc">{children}</span>
    )}
    {sub ? <span class="sub num">{sub}</span> : ''}
    {on && (
      <span class="tick">
        <Icon n="check" s />
      </span>
    )}
  </button>
)
export const rectOf = (e: { currentTarget: EventTarget | null }): Anchor => (e.currentTarget as HTMLElement).getBoundingClientRect()

export interface Option<T> { id: T; name: string; icon?: string; mark?: ComponentChildren; sub?: string; note?: string; disabled?: boolean }
/** 表单内的下拉选择 */
export function Picker<T extends string | number>({ value, options, onChange, label, disabled, width = 0, align, hint = '请选择' }: { value: T; options: Option<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean; width?: number; align?: 'end'; hint?: string }) {
  const [a, setA] = useState<Anchor | null>(null)
  const cur = options.find((o) => o.id === value)
  return (
    <>
      <button type="button" class="pick" disabled={disabled} aria-haspopup="menu" aria-expanded={!!a} aria-label={label} onClick={(e) => setA(rectOf(e))}>
        {cur ? (
          <>
            {cur.mark}
            {cur.icon && <Icon n={cur.icon} s />}
            <span class="trunc">{cur.name}</span>
          </>
        ) : (
          <span class="dim">{hint}</span>
        )}
        <Icon n="chevron-down" s />
      </button>
      {a && (
        <Portal>
          <Pop anchor={a} width={Math.max(width, Math.round(a.width ?? 0))} align={align} label={label} onClose={() => setA(null)}>
            {options.map((o) => (
              <MI
                key={o.id}
                icon={o.icon}
                mark={o.mark}
                sub={o.sub}
                note={o.note}
                on={o.id === value}
                disabled={o.disabled}
                onClick={() => {
                  setA(null)
                  onChange(o.id)
                }}
              >
                {o.name}
              </MI>
            ))}
          </Pop>
        </Portal>
      )}
    </>
  )
}
/** 项目超过这个数量时，把最近用过的单独列在前面 */
const LIMIT = 6
const Found = ({ s, k }: { s: string; k: string }) => {
  const i = k ? s.toLowerCase().indexOf(k) : -1
  return i < 0 ? (
    <>{s}</>
  ) : (
    <>
      {s.slice(0, i)}
      <mark>{s.slice(i, i + k.length)}</mark>
      {s.slice(i + k.length)}
    </>
  )
}
interface FolderProps {
  /** 选了一个还没有加到看板的文件夹 */
  onFolder: (f: Folder) => void
  /** 去磁盘上找 */
  onBrowse: () => void
}
function ProjectList({ anchor, value, list, onPick, onFolder, onBrowse, onClose }: FolderProps & { anchor: Anchor; value: string; list: Project[]; onPick: (id: string) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [at, setAt] = useState(-1)
  const [more, setMore] = useState(false)
  const [pos, setPos] = useState<JSX.CSSProperties>({ opacity: 0 })
  const k = q.trim().toLowerCase()
  const recent = list.length > LIMIT && !k ? db.recent.flatMap((id) => list.find((p) => p.id === id) ?? []).slice(0, 3) : []
  const known = [...recent, ...(k ? findProjects(list, k) : list).filter((p) => !recent.includes(p))]
  const others = otherFolders().filter((f) => !k || f.path.toLowerCase().includes(k)).slice(0, k ? 20 : 5)
  const rows: (Project | Folder)[] = [...known, ...others]
  const take = (o: Project | Folder) => ('id' in o ? onPick(o.id) : onFolder(o))
  useSurface(ref, onClose)
  // 始终贴着选择框展开，不遮住它。朝上展开时高度固定，输入时搜索框才不会移动
  useLayoutEffect(() => {
    const r = ref.current!.closest('.ot')!.getBoundingClientRect()
    const w = Math.min(Math.max(anchor.width ?? 0, 360), r.width - 16)
    const h = Math.min(ref.current!.offsetHeight, 368)
    const below = r.bottom - anchor.bottom - 14
    const above = anchor.top - r.top - 14
    const down = below >= Math.min(h, 260) || below >= above
    setPos({
      left: Math.min(Math.max(8, anchor.left - r.left), r.width - w - 8) + 'px',
      width: w + 'px',
      opacity: 1,
      ...(down ? { top: anchor.bottom - r.top + 6 + 'px', maxHeight: Math.min(368, below) + 'px' } : { bottom: r.bottom - anchor.top + 6 + 'px', height: Math.min(h, above) + 'px' })
    })
  }, [])
  const measure = () => {
    // 选中后列表已经移除，滚动事件可能晚一步到
    const b = box.current
    if (b) setMore(b.scrollTop + b.clientHeight < b.scrollHeight - 4)
  }
  useLayoutEffect(measure, [q, pos])
  const search = (s: string) => {
    setQ(s)
    setAt(s.trim() ? 0 : -1)
    box.current!.scrollTop = 0
  }
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || (e.target as HTMLElement).tagName === 'BUTTON') return
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) {
      e.preventDefault()
      if (!rows.length) return
      const i = at < 0 ? (step > 0 ? 0 : rows.length - 1) : (at + step + rows.length) % rows.length
      setAt(i)
      box.current!.querySelectorAll('.mi')[i]!.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (rows[at]) take(rows[at])
    } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) input.current!.focus()
  }
  const row = (p: Project | Folder, i: number) => {
    const on = 'id' in p && p.id === value
    const dir = 'id' in p ? p.dir : p.path
    return (
    <button key={'id' in p ? p.id : 'dir:' + p.path} id={'proj-' + i} type="button" class={'mi' + (i === at ? ' on' : '')} role="option" aria-selected={on} title={p.path} tabIndex={-1} onMouseMove={() => i !== at && setAt(i)} onClick={() => take(p)}>
      <Icon n="folder" />
      <span class="nm">
        <Found s={p.name} k={k} />
      </span>
      <span class="dir trunc">{dir && dir !== p.name && <Found s={dir} k={p.name.toLowerCase().includes(k) ? '' : k} />}</span>
      <span class="tick">{on && <Icon n="check" s />}</span>
    </button>
    )
  }
  const active = at < 0 ? undefined : 'proj-' + at
  return (
    <div class="layer" style={{ zIndex: 30 }}>
      <div class="scrim clear" onClick={onClose} />
      <div class="pop proj" ref={ref} tabIndex={-1} role="dialog" aria-label="选择项目" aria-activedescendant={active} style={pos} onKeyDown={key}>
        <div class="psearch">
          <Icon n="search" />
          <input ref={input} placeholder="搜索项目或文件夹名" aria-label="搜索项目" aria-activedescendant={active} value={q} onInput={(e) => search(e.currentTarget.value)} />
          {q && (
            <>
              <span class="num">{rows.length} 个</span>
              <button
                type="button"
                class="ib sm"
                aria-label="清空"
                onClick={() => {
                  search('')
                  input.current!.focus()
                }}
              >
                <Icon n="x" s />
              </button>
            </>
          )}
        </div>
        <div class={'plist' + (more ? ' more' : '')} ref={box} role="listbox" aria-label="项目" onScroll={measure}>
          {recent.length > 0 && <div class="mh">最近使用</div>}
          {recent.map(row)}
          {recent.length > 0 && <div class="mh">全部项目</div>}
          {known.slice(recent.length).map((p, i) => row(p, i + recent.length))}
          {others.length > 0 && <div class="mh">最近在 agy 里用过</div>}
          {others.map((f, i) => row(f, i + known.length))}
          {!rows.length && (
            <div class="pnone">
              没有找到「{q.trim()}」<span>可以换个关键词，或者选择其他文件夹</span>
            </div>
          )}
        </div>
        <button type="button" class="pfoot" onClick={onBrowse}>
          <Icon n="folder-plus" />
          选择其他文件夹
        </button>
      </div>
    </div>
  )
}
/** 选择项目，可按名称或文件夹名搜索。列表里没有的，直接选它的文件夹 */
export function ProjectPicker({ value, onChange, onFolder, onBrowse, list = db.projects, disabled, bad }: FolderProps & { value: string; onChange: (id: string) => void; list?: Project[]; disabled?: boolean; bad?: boolean }) {
  const [a, setA] = useState<Anchor | null>(null)
  const cur = list.find((p) => p.id === value)
  return (
    <>
      <button type="button" class={'pick' + (bad ? ' bad' : '')} data-k="pick-project" disabled={disabled} aria-haspopup="dialog" aria-expanded={!!a} aria-label="项目" aria-invalid={bad} onClick={(e) => (list.length || otherFolders().length ? setA(rectOf(e)) : onBrowse())}>
        {cur ? (
          <>
            <Icon n="folder" s />
            <span class="trunc">{cur.name}</span>
          </>
        ) : (
          <span class="dim">选择项目文件夹</span>
        )}
        <Icon n="chevron-down" s />
      </button>
      {a && (
        <Portal>
          <ProjectList
            anchor={a}
            value={value}
            list={list}
            onClose={() => setA(null)}
            onPick={(id) => {
              setA(null)
              onChange(id)
            }}
            onFolder={(f) => {
              setA(null)
              onFolder(f)
            }}
            onBrowse={() => {
              setA(null)
              onBrowse()
            }}
          />
        </Portal>
      )}
    </>
  )
}
