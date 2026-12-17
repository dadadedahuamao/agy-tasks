// 任务详情与归档抽屉
import { useEffect, useRef, useState } from 'preact/hooks'
import type { FeedItem, FileChange, Msg, Request, TaskDetail, TaskView } from '../shared/types.ts'
import { ago, code, dayKey, hm, md, range, span, spark } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Check, Chip, Elapsed, FEED_ICON, Icon, Prio, PRIORITY, REASON, rectOf, useSurface, Wave } from './base.tsx'
import { ACCESS, type Api, db, env, modelLabel, placeOf, projectName } from './env.ts'
import { Pics } from './images.tsx'
import { has } from './views.tsx'

export type Tab = 'activity' | 'desc' | 'files'
/** 动态列表默认展示条数，超出部分折叠 */
const FEED_PREVIEW = 5

/** 渲染任务执行动态时间轴，默认展示最新前 5 条并支持展开与再次收起 */
function Feed({ items, live }: { items: FeedItem[]; live: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const secRef = useRef<HTMLDivElement>(null)
  const canFold = items.length > FEED_PREVIEW
  const visible = !canFold || expanded ? items : items.slice(0, FEED_PREVIEW)
  const hidden = items.length - visible.length
  /** 收起多余动态并将视口平滑对齐到动态区 */
  const collapse = () => {
    setExpanded(false)
    secRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }
  return (
    <div class="sec" ref={secRef}>
      <div class="sec-h">
        <span>动态</span>
        <span class="num dim">{items.length}</span>
        <span class="grow" />
        {canFold && expanded && (
          <button type="button" class="btn ghost sm feed-top-collapse" onClick={collapse}>
            <Icon n="chevron-down" s />
            收起
          </button>
        )}
      </div>
      <ul class={'feed' + (canFold && !expanded ? ' folded' : '')}>
        {visible.map((e, i) => (
          <li class={live && i === 0 ? 'cur' : ''}>
            <span class="ic">
              <Icon n={FEED_ICON[e.kind] ?? 'wrench'} />
            </span>
            <div class="tx">
              {e.text}
              {e.detail && <span class="mono">{e.detail}</span>}
            </div>
            <time class="num">{hm(e.at)}</time>
          </li>
        ))}
      </ul>
      {canFold && (
        <button type="button" class="feed-toggle" aria-expanded={expanded} onClick={() => (expanded ? collapse() : setExpanded(true))}>
          <Icon n="chevron-down" s />
          <span>{expanded ? `收起动态（仅显示前 ${FEED_PREVIEW} 条）` : `展开其余 ${hidden} 条动态`}</span>
        </button>
      )}
    </div>
  )
}
/** 会话内容里的常用 Markdown：代码、加粗、标题和列表 */
const inline = (s: string) =>
  s.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]*\))/).map((p) => {
    if (/^`.+`$/.test(p)) return <code>{p.slice(1, -1)}</code>
    if (/^\*\*.+\*\*$/.test(p)) return <strong>{p.slice(2, -2)}</strong>
    const link = /^\[([^\]]+)\]\(/.exec(p)
    return link ? link[1] : p
  })
export const Rich = ({ text }: { text: string }) => (
  <>
    {text.split(/```[\w-]*\n([\s\S]*?)(?:\n```|$)/).map((p, i) => {
      if (i % 2) return <pre>{p}</pre>
      if (!p.trim()) return null
      return p
        .trim()
        .split('\n')
        .map((l, k) => {
          const h = /^#+\s+(.*)/.exec(l)
          return (
            <>
              {k ? '\n' : ''}
              {h ? <strong>{inline(h[1]!)}</strong> : inline(l.replace(/^(\s*)[-*]\s+/, '$1• '))}
            </>
          )
        })
    })}
  </>
)
export const Talk = ({ items, live }: { items: Msg[]; live: boolean }) => {
  const ref = useRef<HTMLDivElement>(null)
  // 用户没有往上翻时，跟随最新内容
  const stick = useRef(true)
  useEffect(() => {
    if (!env.frozen && stick.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [items])
  return (
    <div
      class="talk rich"
      tabIndex={0}
      aria-label="会话内容"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
      }}
    >
      {items.map((m) =>
        m.role === 'tool' ? (
          <div class="tool">
            <Icon n={FEED_ICON[m.kind ?? 'other']} />
            {m.text}
          </div>
        ) : (
          <div class={m.role === 'user' ? 'me' : m.role === 'error' ? 'bad' : ''}>
            <Rich text={m.text} />
          </div>
        )
      )}
      {live && (
        <div class="tool">
          <span class="pulse" />
          正在处理
        </div>
      )}
    </div>
  )
}
/** 上方已经展示的结论不再重复 */
const talkOf = (d: TaskDetail | null, said?: string) => {
  const l = d?.messages ?? []
  return l.at(-1)?.text === said ? l.slice(0, -1) : l
}
const Files = ({ files, open }: { files: FileChange[]; open?: (path: string) => void }) =>
  files.length ? (
    <ul class="files">
      {files.map((f) => (
        <li>
          <Icon n="file-code" />
          {open ? (
            <button class="trunc grow" title={`打开 ${f.path}`} onClick={() => open(f.path)}>
              {f.path}
            </button>
          ) : (
            <span class="trunc grow" title={f.path}>
              {f.path}
            </span>
          )}
          {f.add >= 0 && (
            <>
              <span class="mono add">+{f.add}</span>
              <span class="mono del">−{f.del}</span>
            </>
          )}
        </li>
      ))}
    </ul>
  ) : (
    <p class="dim">还没有文件变更。</p>
  )

const ASKS: Record<Request['kind'], string> = { command: '想运行这条命令', file: '想修改文件', access: '想要更多权限', question: '有问题要问你', other: '在等你确认' }
/** agy 停下来等待的请求：看清内容后直接在这里答复 */
export function Answer({ t, r, x }: { t: TaskView; r: Request; x: Actions }) {
  const [picked, pick] = useState<Record<string, string>>({})
  const [bad, setBad] = useState(false)
  const ask = r.kind === 'question'
  const submit = () => {
    if (r.questions!.every((q) => picked[q.id]?.trim())) return x.answer(t, r.id, picked)
    setBad(true)
  }
  return (
    <div class="askbox">
      <b>
        <Icon n={ask ? 'message-square' : 'hand'} s />
        agy {ASKS[r.kind]}
      </b>
      {r.why && <p class="why">{r.why}</p>}
      {r.what && <pre>{r.what}</pre>}
      {r.cwd && r.kind === 'command' && <p class="cwd trunc">在 {r.cwd}</p>}
      {r.questions?.map((q) => (
        <fieldset key={q.id}>
          <legend>{q.text}</legend>
          {q.options.map((o) => (
            <button type="button" class="choice" role="radio" aria-checked={picked[q.id] === o.name} onClick={() => pick({ ...picked, [q.id]: o.name })}>
              {o.name}
              {o.note && <span>{o.note}</span>}
            </button>
          ))}
          <input
            class="inp"
            placeholder={q.options.length ? '或者写下别的答复' : '写下你的答复'}
            aria-label={q.text}
            value={q.options.some((o) => o.name === picked[q.id]) ? '' : (picked[q.id] ?? '')}
            onInput={(e) => pick({ ...picked, [q.id]: e.currentTarget.value })}
          />
        </fieldset>
      ))}
      {bad && (
        <p class="err" role="alert">
          还有问题没有回答
        </p>
      )}
      <div class="acts">
        {ask ? (
          <button class="btn primary sm" disabled={x.busy} onClick={submit}>
            提交答复
          </button>
        ) : (
          <>
            <button class="btn primary sm" disabled={x.busy} onClick={() => x.decide(t, r.id, 'allow')}>
              允许一次
            </button>
            {r.always && (
              <button class="btn sm" title={r.always} disabled={x.busy} onClick={() => x.decide(t, r.id, 'always')}>
                以后都允许
              </button>
            )}
            <button class="btn ghost sm" disabled={x.busy} onClick={() => x.decide(t, r.id, 'deny')}>
              拒绝
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function Activity({ t, d, x }: { t: TaskView; d: TaskDetail | null; x: Actions }) {
  const r = t.run!
  const st = t.status
  const talk = talkOf(d, st === 'pending' ? r.ask : d?.result)
  return (
    <>
      {st === 'running' && (
        <div class="nowbox">
          <Wave v={spark(r.calls, env.now())} />
          <div class="r">
            <span class="pulse" />
            <span class="trunc grow">{r.now}</span>
            <span class="clock num">
              <Elapsed from={r.startedAt} />
            </span>
          </div>
        </div>
      )}
      {st === 'pending' && r.request && <Answer key={r.request.id} t={t} r={r.request} x={x} />}
      {st === 'pending' && !r.request && (
        <div class={'askbox' + (t.reason === 'failed' ? ' bad' : '')}>
          <b>
            <Icon n={t.reason === 'failed' ? 'triangle-alert' : t.reason === 'stopped' ? 'square' : 'message-square'} s />
            {REASON[t.reason ?? 'review']}
          </b>
          <p class="rich">
            <Rich text={r.ask ?? ''} />
          </p>
        </div>
      )}
      {st === 'done' && (
        <div class="okbox">
          <b>
            <Icon n="circle-check" s />
            {ago(t.doneAt ?? t.updatedAt, env.now())} 完成
            {r.thread ? `，用时 ${span((r.endedAt ?? r.startedAt) - r.startedAt)}` : ''}
          </b>
          {d?.result && (
            <p class="rich">
              <Rich text={d.result} />
            </p>
          )}
        </div>
      )}
      {talk.length > 0 && (
        <div class="sec">
          <div class="sec-h">
            <span class="grow">会话</span>
            {r.thread && (
              <button class="btn ghost sm" disabled={x.busy} title="在独立新窗口中打开此会话" onClick={() => x.thread(t)}>
                新窗口打开
                <Icon n="arrow-up-right" s />
              </button>
            )}
          </div>
          <Talk items={talk} live={st === 'running'} />
        </div>
      )}
      {d && d.feed.length > 0 && <Feed items={d.feed} live={st === 'running'} />}
    </>
  )
}
function Description({ t, x }: { t: TaskView; x: Actions }) {
  const flip = (i: number) => x.patch(t, { accept: t.accept.map((v, k) => (k === i ? { ...v, done: !v.done } : v)) })
  return (
    <>
      <div class="sec">
        <div class="sec-h">任务描述</div>
        {(t.desc || !t.images?.length) && <p class="prose">{t.desc || '没有填写描述。'}</p>}
        <Pics list={t.images} />
      </div>
      <div class="sec">
        <div class="sec-h">
          验收标准
          {t.accept.length ? (
            <span class="num dim">
              {t.accept.filter((c) => c.done).length} / {t.accept.length}
            </span>
          ) : (
            ''
          )}
        </div>
        {t.accept.length ? (
          <ul class="checks">
            {t.accept.map((c, i) => (
              <li>
                <Check on={c.done} label={c.text} onClick={() => flip(i)} />
                <div class="grow">
                  {c.text}
                  <Pics list={c.images} cls="sm" />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p class="dim">没有填写验收标准。</p>
        )}
      </div>
    </>
  )
}

/** 底部操作由状态和待处理原因决定，主操作始终在最右 */
function DrawerFoot({ t, x }: { t: TaskView; x: Actions }) {
  const busy = x.busy
  const r = t.run
  /** 渲染打开会话按钮，在独立新窗口打开 agy 会话 */
  const term = (cls: string) => (
    <button class={'btn ' + cls} disabled={busy || !r?.thread} title="在独立新窗口中打开会话" onClick={() => x.thread(t)}>
      <Icon n="message-square" s />
      打开会话
      <Icon n="arrow-up-right" s />
    </button>
  )
  const run = (icon: string, text: string) => (
    <button class="btn primary" onClick={() => x.modal({ type: 'run', id: t.id })}>
      <Icon n={icon} s />
      {text}
    </button>
  )
  const halt = (
    <button class="btn danger" onClick={() => x.modal({ type: 'stop', id: t.id })}>
      <Icon n="square" s />
      停止执行
    </button>
  )
  const back = (
    <button class="btn" disabled={busy} onClick={() => x.modal({ type: 'reject', id: t.id })}>
      退回修改
    </button>
  )
  const pass = (text: string, fn: () => void) => (
    <button class="btn primary" disabled={busy} onClick={fn}>
      <Icon n="check" s />
      {text}
    </button>
  )
  if (t.status === 'todo') return run('play', '执行任务')
  if (t.status === 'running' || r?.request)
    return (
      <>
        {!r?.outside && halt}
        {term(r?.request ? '' : 'primary')}
      </>
    )
  if (t.archivedAt)
    return (
      <button class="btn primary" onClick={() => x.modal({ type: 'restore', id: t.id })}>
        <Icon n="archive-restore" s />
        恢复到看板
      </button>
    )
  if (t.status === 'done')
    return (
      <>
        {r?.thread && term('')}
        <button class="btn" onClick={() => x.modal({ type: 'move', id: t.id })}>
          <Icon n="archive" s />
          移入归档
        </button>
      </>
    )
  if (t.reason === 'question' && r?.thread) return <>{term('ghost')}{back}{pass('确认方案', () => x.confirm(t))}</>
  if (t.reason === 'review' && r?.thread) return <>{term('ghost')}{back}{pass('验收通过', () => x.accept(t))}</>
  if (t.reason === 'paused' && r?.thread)
    return (
      <>
        {term('ghost')}
        <button class="btn" disabled={busy} onClick={() => x.accept(t)}>
          标记完成
        </button>
        <button class="btn primary" disabled={busy} onClick={() => x.resume(t)}>
          <Icon n="play" s />
          继续执行
        </button>
      </>
    )
  if (r?.thread)
    return (
      <>
        <button class="btn ghost" disabled={busy} onClick={() => x.accept(t)}>
          标记完成
        </button>
        <button class="btn" onClick={() => x.modal({ type: 'run', id: t.id })}>
          重新执行
        </button>
        <button class="btn primary" disabled={busy} onClick={() => x.resume(t)}>
          <Icon n="play" s />
          继续会话
        </button>
      </>
    )
  return (
    <>
      <button class="btn" disabled={busy} onClick={() => x.accept(t)}>
        标记完成
      </button>
      {run('rotate-ccw', '重新执行')}
    </>
  )
}

/** 读取任务详情，任务更新时重新读取 */
export function useDetail(api: Api, t: TaskView | null): TaskDetail | null {
  const [d, set] = useState<TaskDetail | null>(null)
  useEffect(() => {
    if (!t?.run) return
    let live = true
    api.request('detail', { id: t.id }).then((v) => live && set(v), () => {})
    return () => {
      live = false
    }
  }, [t])
  return t && d?.id === t.id ? d : null
}

export function Drawer({ t, d, tab, setTab, x }: { t: TaskView; d: TaskDetail | null; tab: Tab; setTab: (t: Tab) => void; x: Actions }) {
  const ref = useRef<HTMLElement>(null)
  useSurface(ref, x.close)
  const cur = t.run ? tab : 'desc'
  const tabs: [Tab, string][] = [['activity', '执行动态'], ['desc', '任务说明'], ['files', '文件变更']]
  const files = d?.files ?? []
  return (
    <div class="layer">
      <div class="scrim clear" onClick={x.close} />
      <aside class="drawer" ref={ref} tabIndex={-1} role="dialog" aria-label={`${code(t)} ${t.title}`}>
        <div class="d-h">
          <Chip s={t.status} />
          <span class="id num">{code(t)}</span>
          <span class="grow" />
          <button class="ib" aria-label="编辑" title="编辑" onClick={() => x.modal({ type: 'edit', id: t.id })}>
            <Icon n="pencil" />
          </button>
          <button class="ib" aria-label="更多操作" onClick={(e) => x.menu(t.id, rectOf(e), true)}>
            <Icon n="ellipsis" />
          </button>
          <button class="ib" aria-label="关闭" onClick={x.close}>
            <Icon n="x" />
          </button>
        </div>
        <div class="d-b">
          <h2>{t.title}</h2>
          <div class="meta">
            <div>
              <span>项目</span>
              <div>
                <Icon n="folder" s />
                <span class="trunc">{projectName(t)}</span>
              </div>
            </div>
            <div>
              <span>{t.run?.worktree ? '独立工作树' : '分支'}</span>
              <div>
                <Icon n={t.run?.worktree ? 'git-fork' : 'git-branch'} s />
                <span class="trunc" title={t.path}>
                  {placeOf(t)}
                </span>
              </div>
            </div>
            <div>
              <span>模型与权限</span>
              <div>
                <Icon n={ACCESS[t.access].icon} s />
                <span class="trunc" title={`${modelLabel(t)}，${ACCESS[t.access].name}`}>
                  {modelLabel(t)}，{ACCESS[t.access].name}
                </span>
              </div>
            </div>
            <div>
              <span>优先级与排期</span>
              <div>
                <Prio p={t.priority} />
                <span class="trunc">
                  {PRIORITY[t.priority]}
                  {t.start ? `，${range(t.start, t.due ?? t.start)}` : ''}
                </span>
              </div>
            </div>
          </div>
          {t.run && (
            <div class="tabs" role="tablist">
              {tabs.map(([k, n]) => (
                <button role="tab" aria-selected={cur === k} onClick={() => setTab(k)}>
                  {n}
                  {k === 'files' && files.length ? (
                    <>
                      {' '}
                      <span class="num dim">{files.length}</span>
                    </>
                  ) : (
                    ''
                  )}
                </button>
              ))}
            </div>
          )}
          {cur === 'activity' && <Activity t={t} d={d} x={x} />}
          {cur === 'desc' && <Description t={t} x={x} />}
          {cur === 'files' && (
            <div class="sec">
              <Files files={files} open={(path) => x.file(t, path)} />
            </div>
          )}
        </div>
        <div class="d-f">
          <span class="grow" />
          <DrawerFoot t={t} x={x} />
        </div>
      </aside>
    </div>
  )
}

/** 任务归档抽屉，展示归档策略、同步归档会话开关及已归档任务列表 */
export function Archive({ list, x }: { list: TaskView[]; x: Actions }) {
  const ref = useRef<HTMLElement>(null)
  useSurface(ref, x.close)
  const [q, setQ] = useState('')
  const days = db.settings.autoArchiveDays
  const syncChat = db.settings.archiveChatWithTask !== false
  const doneAt = (t: TaskView) => t.doneAt ?? t.updatedAt
  const items = list.filter((t) => has(t, q)).sort((a, b) => dayKey(doneAt(b)).localeCompare(dayKey(doneAt(a))) || doneAt(b) - doneAt(a))
  const groups = [...new Set(items.map((t) => dayKey(doneAt(t))))]
  /** 切换同步归档会话开关并即时保存 */
  const toggleSyncChat = () => {
    const next = !syncChat
    x.policy({ archiveChatWithTask: next }, { close: false, toast: next ? '已开启「同步归档会话」' : '已关闭「同步归档会话」' })
  }
  return (
    <div class="layer">
      <div class="scrim clear" onClick={x.close} />
      <aside class="drawer" ref={ref} tabIndex={-1} role="dialog" aria-label="任务归档">
        <div class="d-h">
          <h2 class="grow" style={{ fontSize: '15px', fontWeight: 600 }}>
            任务归档
          </h2>
          <button class="ib" aria-label="关闭" onClick={x.close}>
            <Icon n="x" />
          </button>
        </div>
        <div class="d-b">
          <div class="search" style={{ width: '100%' }}>
            <Icon n="search" />
            <input placeholder="搜索归档任务" aria-label="搜索归档任务" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
          </div>
          <div class="note-card">
            <div class="note-row">
              <div class="grow">
                <div class="note-title">自动归档</div>
                <span class="note-sub">{days ? `完成 ${days} 天后移入归档` : '已关闭'}</span>
              </div>
              <button class="btn sm" onClick={() => x.modal({ type: 'policy' })}>
                设置
              </button>
            </div>
            <div class="note-row">
              <div class="grow">
                <div class="note-title">同步归档会话</div>
                <span class="note-sub">{syncChat ? '归档或恢复任务时，对应会话同步跟随' : '仅归档或恢复任务，对应会话保持原状'}</span>
              </div>
              <button
                type="button"
                class="sw"
                role="switch"
                aria-checked={syncChat}
                aria-label="同步归档会话"
                disabled={x.busy}
                onClick={toggleSyncChat}
              >
                <span class="sw-knob" />
              </button>
            </div>
          </div>
          {groups.map((g) => (
            <div class="sec" key={g}>
              <div class="sec-h">{md(g)}完成</div>
              {items
                .filter((t) => dayKey(doneAt(t)) === g)
                .map((t) => (
                  <div class="arow" key={t.id}>
                    <button class="grow" onClick={() => x.open(t.id)}>
                      <b class="trunc">{t.title}</b>
                      <span class="dim num">
                        {code(t)}，{projectName(t)}
                      </span>
                    </button>
                    <button class="btn sm" onClick={() => x.modal({ type: 'restore', id: t.id })}>
                      <Icon n="archive-restore" />
                      恢复
                    </button>
                  </div>
                ))}
            </div>
          ))}
          {!items.length && (
            <div class="empty" style={{ marginTop: '16px' }}>
              {q ? '没有匹配的归档任务' : '还没有归档任务'}
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
