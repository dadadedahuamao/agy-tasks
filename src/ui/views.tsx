// 看板、等你处理、列表、时间线
import { useState } from 'preact/hooks'
import type { Priority, Status as S, TaskView } from '../shared/types.ts'
import { addDays, ago, code, DAY, dayKey, keyDay, monday, plain, range, spark } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Elapsed, Hit, Icon, Prio, PRIORITY, REASON, rectOf, Status, STATUS, STATUS_IDS, Wave } from './base.tsx'
import { Answer, Rich } from './drawer.tsx'
import { env, placeOf, projectName } from './env.ts'

export interface Filter {
  q: string
  project: string[]
  status: S[]
  priority: Priority[]
  updated: number
}
export const EMPTY: Filter = { q: '', project: [], status: [], priority: [], updated: 0 }
export const has = (t: TaskView, q: string) => (code(t) + t.title + projectName(t)).toLowerCase().includes(q.trim().toLowerCase())
export const matches = (t: TaskView, f: Filter) =>
  has(t, f.q) &&
  (!f.project.length || f.project.includes(t.projectId)) &&
  (!f.status.length || f.status.includes(t.status)) &&
  (!f.priority.length || f.priority.includes(t.priority)) &&
  (!f.updated || t.updatedAt >= keyDay(dayKey(env.now())) - (f.updated - 1) * DAY)

const RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 }
const byRank = (a: TaskView, b: TaskView) => RANK[a.priority] - RANK[b.priority] || a.no - b.no
const ORDER: Record<S, (a: TaskView, b: TaskView) => number> = {
  todo: byRank,
  running: byRank,
  pending: (a, b) => RANK[a.priority] - RANK[b.priority] || b.updatedAt - a.updatedAt,
  done: (a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0)
}
const stop =
  <E extends Event>(fn: (e: E) => void) =>
  (e: E) => {
    e.stopPropagation()
    fn(e)
  }
const since = (ms = 0) => ago(ms, env.now())

/** 任务所在的分支或目录，单独的工作树换一个图标 */
const Place = ({ t }: { t: TaskView }) => {
  const own = t.run ? !!t.run.worktree : t.worktree
  return (
    <span class="place trunc" title={own ? `独立工作树：${placeOf(t)}` : placeOf(t)}>
      <Icon n={own ? 'git-fork' : 'git-branch'} />
      <span class="trunc">{own && !t.run ? '新建工作树' : placeOf(t)}</span>
    </span>
  )
}

/** 不打开详情就能完成的处理：授权、确认、验收、继续 */
const Quick = ({ t, x, big }: { t: TaskView; x: Actions; big?: boolean }) => {
  const cls = big ? 'btn' : 'btn sm'
  const b = (text: string, fn: () => void, kind = '') => (
    <button class={`${cls} ${kind}`} disabled={x.busy} onClick={stop(fn)}>
      {text}
    </button>
  )
  const r = t.run?.request
  if (r)
    return r.kind === 'question' ? (
      b('去回答', () => x.open(t.id), 'primary')
    ) : (
      <>
        {b('允许', () => x.decide(t, r.id, 'allow'), 'primary')}
        {b('拒绝', () => x.decide(t, r.id, 'deny'))}
      </>
    )
  const back = (text: string) => b(text, () => x.modal({ type: 'reject', id: t.id }))
  if (t.run?.thread && t.reason === 'review') return <>{b('验收通过', () => x.accept(t), 'primary')}{back('退回')}</>
  if (t.run?.thread && t.reason === 'question') return <>{b('确认方案', () => x.confirm(t), 'primary')}{back('提意见')}</>
  if (t.run?.thread) return b('继续执行', () => x.resume(t), 'primary')
  return b('重新执行', () => x.modal({ type: 'run', id: t.id }), 'primary')
}

/** 只标出需要优先看的两档 */
const Rank = ({ t }: { t: TaskView }) => (t.priority === 'urgent' || t.priority === 'high' ? <Prio p={t.priority} /> : null)

/* ---------- 看板 ---------- */
function Card({ t, q, sel, one, x }: { t: TaskView; q: string; sel: boolean; one: boolean; x: Actions }) {
  const r = t.run
  const what = t.reason === 'permission' && r?.request?.what
  const key = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
    e.preventDefault()
    x.open(t.id)
  }
  const ctx = (e: MouseEvent) => {
    e.preventDefault()
    x.menu(t.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
  }
  const dragStart = (e: DragEvent) => {
    const el = e.currentTarget as HTMLElement
    e.dataTransfer!.setData('text/plain', code(t))
    e.dataTransfer!.effectAllowed = 'move'
    requestAnimationFrame(() => {
      el.classList.add('drag')
      x.drag(t)
    })
  }
  const dragEnd = (e: DragEvent) => {
    ;(e.currentTarget as HTMLElement).classList.remove('drag')
    x.drag(null)
  }
  return (
    <article
      class={`card ${t.status}${t.reason === 'failed' ? ' bad' : ''}${sel ? ' sel' : ''}`}
      tabIndex={0}
      role="button"
      aria-label={`${code(t)} ${t.title}，${STATUS[t.status]}`}
      draggable
      data-id={t.id}
      onClick={() => x.open(t.id)}
      onKeyDown={key}
      onContextMenu={ctx}
      onDragStart={dragStart}
      onDragEnd={dragEnd}
    >
      {t.status === 'running' && r && <Wave v={spark(r.calls, env.now())} />}
      <div class="card-t">
        {one ? (
          <span class="num">
            <Hit text={code(t)} q={q} />
          </span>
        ) : (
          <span class="proj trunc">
            <Icon n="folder" />
            <span class="trunc">
              <Hit text={projectName(t)} q={q} />
            </span>
          </span>
        )}
        <Place t={t} />
        <span class="grow" />
        <button class="ib sm" aria-label="更多操作" aria-haspopup="menu" onClick={stop((e) => x.menu(t.id, rectOf(e)))}>
          <Icon n="ellipsis" />
        </button>
      </div>
      <div class="card-b">
        <h3>
          <Hit text={t.title} q={q} />
        </h3>
        {t.status === 'pending' && (
          <>
            <div class="why">
              <b>{REASON[t.reason ?? 'review']}</b>
              <span class="grow" />
              <Rank t={t} />
              <span class="num">{since(t.updatedAt)}</span>
            </div>
            <p class={what ? 'say mono' : 'say'}>{what || plain(r?.ask ?? '')}</p>
            <div class="card-f">
              <Quick t={t} x={x} />
            </div>
          </>
        )}
        {t.status === 'running' && r && (
          <div class="live">
            <span class="trunc grow">{r.now}</span>
            <Rank t={t} />
            <Elapsed from={r.startedAt} />
          </div>
        )}
        {t.status === 'todo' && (
          <div class="card-f">
            <Prio p={t.priority} />
            <span>{PRIORITY[t.priority]}</span>
            <span class="grow" />
            <button class="btn sm" onClick={stop(() => x.modal({ type: 'run', id: t.id }))}>
              <Icon n="play" />
              执行
            </button>
          </div>
        )}
        {t.status === 'done' && <div class="fin num">{since(t.doneAt)} 完成</div>}
      </div>
    </article>
  )
}
const EMPTY_TEXT: Record<S, string> = { todo: '还没有待启动的任务', running: '没有正在执行的任务', pending: '没有需要你处理的事', done: '完成的任务会出现在这里' }

export function Board({ list, f, sel, x, dragging }: { list: TaskView[]; f: Filter; sel: string | null; x: Actions; dragging: TaskView | null }) {
  const [over, setOver] = useState<S | null>(null)
  return (
    <div class="board">
      {STATUS_IDS.map((s) => {
        const items = list.filter((t) => t.status === s).sort(ORDER[s])
        const can = !!dragging && x.canDrop(dragging, s)
        const cls = `col ${s}` + (can && over === s ? ' over' : '') + (dragging && !can && dragging.status !== s ? ' no' : '')
        return (
          <section
            class={cls}
            aria-label={STATUS[s]}
            key={s}
            onDragOver={(e) => {
              if (!can) return
              e.preventDefault()
              if (over !== s) setOver(s)
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(null)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(null)
              if (can && dragging) x.drop(dragging, s)
            }}
          >
            <header class="col-h">
              <Status s={s} idle={!items.length} />
              <h2>{STATUS[s]}</h2>
              <span class="num">{items.length}</span>
              <span class="grow" />
              {s === 'todo' && (
                <button class="ib sm" aria-label="快速新建" title="快速新建" onClick={(e) => x.pop({ type: 'quick', anchor: rectOf(e) })}>
                  <Icon n="plus" />
                </button>
              )}
            </header>
            <div class="col-b">
              {items.map((t) => (
                <Card key={t.id} t={t} q={f.q.trim()} sel={sel === t.id} one={f.project.length === 1} x={x} />
              ))}
              {!items.length && <div class="empty">{x.filtered ? '没有符合条件的任务' : EMPTY_TEXT[s]}</div>}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/* ---------- 等你处理 ---------- */
/** 把需要决定的事排成一列，从上往下逐个处理 */
export function Inbox({ list, x }: { list: TaskView[]; x: Actions }) {
  const items = list.filter((t) => t.status === 'pending').sort(ORDER.pending)
  const running = list.filter((t) => t.status === 'running').length
  return (
    <div class="scroll inbox">
      {items.map((t) => {
        const r = t.run?.request
        return (
          <article class={'mail' + (t.reason === 'failed' ? ' bad' : '')} key={t.id} aria-label={`${code(t)} ${t.title}`}>
            <header>
              <span class="proj">
                <Icon n="folder" />
                {projectName(t)}
              </span>
              <Place t={t} />
              <span class="num">{since(t.updatedAt)}</span>
              <span class="grow" />
              <button class="btn ghost sm" onClick={() => x.open(t.id)}>
                查看详情
              </button>
            </header>
            <div class="card-b">
            <h3>
              {t.title}
              <Rank t={t} />
            </h3>
            {r ? (
              <Answer key={r.id} t={t} r={r} x={x} />
            ) : (
              <div class={'askbox' + (t.reason === 'failed' ? ' bad' : '')}>
                <b>{REASON[t.reason ?? 'review']}</b>
                <p class="rich">
                  <Rich text={t.run?.ask ?? ''} />
                </p>
                <div class="acts">
                  <Quick t={t} x={x} big />
                </div>
              </div>
            )}
            </div>
          </article>
        )
      })}
      {!items.length && (
        <div class="clear">
          <Icon n="check" />
          <h2>{x.filtered ? '没有符合条件的任务' : '都处理完了'}</h2>
          <p>{running ? `还有 ${running} 项任务在执行，需要你决定时会出现在这里。` : '现在没有需要你决定的事。'}</p>
        </div>
      )}
    </div>
  )
}
/* ---------- 列表 ---------- */
export function List({ list, f, x }: { list: TaskView[]; f: Filter; x: Actions }) {
  const q = f.q.trim()
  const row = (t: TaskView) => {
    return (
      <div class="tr" role="row" tabIndex={0} key={t.id} onClick={() => x.open(t.id)} onKeyDown={(e) => e.target === e.currentTarget && e.key === 'Enter' && x.open(t.id)}>
        <div>
          <span class="id num">
            <Hit text={code(t)} q={q} />
          </span>
          <span class="ttl trunc">
            <Hit text={t.title} q={q} />
          </span>
        </div>
        <div class="dim">
          <span class="trunc">
            <Hit text={projectName(t)} q={q} />
          </span>
        </div>
        <div>
          <Place t={t} />
        </div>
        <div>
          <Prio p={t.priority} />
          {PRIORITY[t.priority]}
        </div>
        <div class="dim num">{since(t.updatedAt)}</div>
        <div class="end">
          {t.status === 'running' && t.run && (
            <span class="num" style={{ color: 'var(--run)' }}>
              <Elapsed from={t.run.startedAt} />
            </span>
          )}
          {t.status === 'todo' && (
            <button class="btn sm" onClick={stop(() => x.modal({ type: 'run', id: t.id }))}>
              <Icon n="play" />
              执行
            </button>
          )}
          {t.status === 'pending' && (
            <button class="btn sm" onClick={stop(() => x.open(t.id))}>
              处理
            </button>
          )}
          <button class="ib sm" aria-label="更多操作" onClick={stop((e) => x.menu(t.id, rectOf(e)))}>
            <Icon n="ellipsis" />
          </button>
        </div>
      </div>
    )
  }
  return (
    <div class="scroll">
      <div class="tbl" role="table">
        <div class="tr th" role="row">
          <div>任务</div>
          <div>项目</div>
          <div>分支</div>
          <div>优先级</div>
          <div>更新时间</div>
          <div />
        </div>
        {(['pending', 'running', 'todo', 'done'] as const).map((s) => {
          const items = list.filter((t) => t.status === s).sort(ORDER[s])
          return items.length ? (
            <>
              <div class="gh">
                <Status s={s} />
                {STATUS[s]}
                <span class="num">{items.length}</span>
              </div>
              {items.map(row)}
            </>
          ) : null
        })}
        {!list.length && (
          <div class="empty" style={{ marginTop: '20px' }}>
            没有符合条件的任务
          </div>
        )}
      </div>
    </div>
  )
}

/* ---------- 时间线 ---------- */
const rangeOf = (t: TaskView): [string, string] => {
  const a = t.start ?? dayKey(t.run ? t.run.startedAt : t.createdAt)
  const b = t.due ?? dayKey(t.doneAt ?? env.now())
  return a <= b ? [a, b] : [b, a]
}
export function Timeline({ list, week, setWeek, x }: { list: TaskView[]; week: string; setWeek: (d: string) => void; x: Actions }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i))
  const [from, to] = [days[0]!, days[6]!]
  const today = dayKey(env.now())
  const ti = days.indexOf(today)
  const pos = (env.now() - keyDay(today)) / DAY
  const rows = list
    .map((t) => ({ t, r: rangeOf(t) }))
    .filter(({ r }) => r[1] >= from && r[0] <= to)
    .sort((p, q) => p.r[0].localeCompare(q.r[0]) || p.t.no - q.t.no)
  return (
    <div class="scroll">
      <div class="tl">
        <div class="hd l">
          <button class="ib sm" aria-label="上一周" onClick={() => setWeek(addDays(week, -7))}>
            <Icon n="chevron-left" />
          </button>
          <button class="btn ghost sm num" title="回到本周" onClick={() => setWeek(monday(today))}>
            {range(from, to)}
          </button>
          <button class="ib sm" aria-label="下一周" onClick={() => setWeek(addDays(week, 7))}>
            <Icon n="chevron-right" />
          </button>
        </div>
        {days.map((d, i) => (
          <div class={'hd' + (d === today ? ' today' : '')}>
            <span>周{'一二三四五六日'[i]}</span>
            <b class="num">{+d.slice(8)}</b>
          </div>
        ))}
        {rows.map(({ t, r: [a, b] }) => {
          const i = a < from ? 0 : days.indexOf(a)
          const j = b > to ? 6 : days.indexOf(b)
          const text = t.status === 'pending' ? REASON[t.reason ?? 'review'] : t.status === 'running' ? t.run?.now : STATUS[t.status]
          return (
            <div class="row" key={t.id} onClick={() => x.open(t.id)}>
              <div class="nm">
                <Status s={t.status} />
                <span class="trunc">
                  {t.title}
                </span>
              </div>
              <div class="track">
                {ti >= 0 && <span class="nowline" style={{ left: `${((ti + pos) / 7) * 100}%` }} />}
                <button
                  class={`brick ${t.status}${a < from ? ' cutl' : ''}${b > to ? ' cutr' : ''}`}
                  title={`${t.title}：${range(a, b)}`}
                  style={{ left: `calc(${(i / 7) * 100}% + 4px)`, width: `calc(${((j - i + 1) / 7) * 100}% - 8px)` }}
                >
                  <span class="trunc">{text}</span>
                </button>
              </div>
            </div>
          )
        })}
      </div>
      {!rows.length && (
        <div class="empty" style={{ marginTop: '20px' }}>
          这一周没有任务
        </div>
      )}
    </div>
  )
}
