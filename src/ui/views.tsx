// 看板、等你处理、列表、时间线
import { useState } from 'preact/hooks'
import type { Priority, Status as S, TaskView } from '../shared/types.ts'
import { addDays, ago, code, DAY, dayKey, keyDay, monday, plain, range, spark } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Elapsed, Hit, Icon, Prio, PRIORITY, REASON, rectOf, Status, STATUS, STATUS_IDS, TriCheck, Wave } from './base.tsx'
import { Answer, Rich } from './drawer.tsx'
import { env, placeOf, projectName } from './env.ts'

export interface Filter {
  q: string
  project: string[]
  status: S[]
  priority: Priority[]
  updated: number
}
/** 批量选择上下文，控制看板与列表的勾选与分组全选 */
export interface BatchSelect {
  on: boolean
  selected: Set<string>
  toggle(t: TaskView): void
  toggleGroup(items: TaskView[]): void
}
/** 计算一组可删任务的勾选三态 */
const groupState = (items: TaskView[], selected: Set<string>): 'off' | 'some' | 'on' => {
  const deletable = items.filter((t) => t.status !== 'running')
  if (!deletable.length) return 'off'
  const hit = deletable.filter((t) => selected.has(t.id)).length
  return hit === 0 ? 'off' : hit === deletable.length ? 'on' : 'some'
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

/** 渲染任务卡片底部的核心操作按钮（每张卡片最多 2 个，进行中「打开会话」使用白色次按钮） */
function CardActions({ t, x, compact = false }: { t: TaskView; x: Actions; compact?: boolean }) {
  const busy = x.busy
  const r = t.run
  const req = r?.request
  const clsOf = (kind = '') => (compact ? `btn sm ${kind}`.trim() : `cbtn ${kind}`.trim())
  /** 生成直接打开 agy 独立会话窗口的按钮 */
  const openBtn = (kind: string, text = '打开会话') => (
    <button type="button" class={clsOf(kind)} disabled={busy || !r?.thread} title="在独立新窗口中打开会话" onClick={stop(() => x.thread(t))}>
      <Icon n="message-square" s />
      <span>{text}</span>
      <Icon n="arrow-up-right" s />
    </button>
  )
  /** 生成常规动作按钮 */
  const actBtn = (kind: string, icon: string, text: string, fn: () => void) => (
    <button type="button" class={clsOf(kind)} disabled={busy} onClick={stop(fn)}>
      <Icon n={icon} s />
      <span>{text}</span>
    </button>
  )

  if (t.status === 'todo') return actBtn('primary solo', 'play', '执行任务', () => x.modal({ type: 'run', id: t.id }))
  if (t.status === 'running') {
    return (
      <>
        {!r?.outside && actBtn('danger', 'square', '停止', () => x.modal({ type: 'stop', id: t.id }))}
        {openBtn('')}
      </>
    )
  }
  if (t.status === 'done') {
    return (
      <>
        {r?.thread && openBtn('')}
        {actBtn('primary', 'archive', '移入归档', () => x.modal({ type: 'move', id: t.id }))}
      </>
    )
  }
  // 待处理：带结构化授权请求时直接就地允许/拒绝
  if (req && req.kind !== 'question') {
    return (
      <>
        {actBtn('danger', 'x', '拒绝', () => x.decide(t, req.id, 'deny'))}
        {actBtn('primary', 'check', '允许一次', () => x.decide(t, req.id, 'allow'))}
      </>
    )
  }
  if (req && req.kind === 'question') {
    return r?.thread ? openBtn('solo', '在终端里打开') : null
  }
  if (t.reason === 'question' && r?.thread) {
    return (
      <>
        {openBtn('')}
        {actBtn('primary', 'check', '确认方案', () => x.confirm(t))}
      </>
    )
  }
  if (t.reason === 'review' && r?.thread) {
    return (
      <>
        {openBtn('')}
        {actBtn('primary', 'check', '验收通过', () => x.accept(t))}
      </>
    )
  }
  if (t.reason === 'paused' && r?.thread) {
    return (
      <>
        {openBtn('')}
        {actBtn('primary', 'play', '继续执行', () => x.resume(t))}
      </>
    )
  }
  if (t.reason === 'permission') {
    return (
      <>
        {!r?.outside && actBtn('danger', 'square', '停止', () => x.modal({ type: 'stop', id: t.id }))}
        {openBtn('primary', '去处理授权')}
      </>
    )
  }
  if (r?.thread) {
    return (
      <>
        {openBtn('')}
        {actBtn('primary', 'play', '继续会话', () => x.resume(t))}
      </>
    )
  }
  return (
    <>
      {actBtn('', 'check', '标记完成', () => x.accept(t))}
      {actBtn('primary', 'rotate-ccw', '重新执行', () => x.modal({ type: 'run', id: t.id }))}
    </>
  )
}

/** 不打开详情就能完成的处理：用于等你处理（Inbox）卡片底部 */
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
      t.run?.thread ? b('打开会话', () => x.thread(t), 'primary') : null
    ) : (
      <>
        {b('允许', () => x.decide(t, r.id, 'allow'), 'primary')}
        {b('拒绝', () => x.decide(t, r.id, 'deny'))}
      </>
    )
  const openBtn = t.run?.thread && b('打开会话', () => x.thread(t))
  const back = (text: string) => b(text, () => x.modal({ type: 'reject', id: t.id }))
  if (t.run?.thread && t.reason === 'review') return <>{openBtn}{back('退回')}{b('验收通过', () => x.accept(t), 'primary')}</>
  if (t.run?.thread && t.reason === 'question') return <>{openBtn}{back('提意见')}{b('确认方案', () => x.confirm(t), 'primary')}</>
  if (t.run?.thread) return <>{openBtn}{b('继续执行', () => x.resume(t), 'primary')}</>
  return b('重新执行', () => x.modal({ type: 'run', id: t.id }), 'primary')
}

/** 只标出需要优先看的两档 */
const Rank = ({ t }: { t: TaskView }) => (t.priority === 'urgent' || t.priority === 'high' ? <Prio p={t.priority} /> : null)

/* ---------- 看板 ---------- */
/** 渲染单个任务卡片，核心按钮前置到卡片底部，批量模式下支持点击勾选并禁用拖拽与底栏操作 */
function Card({ t, q, one, x, batch }: { t: TaskView; q: string; one: boolean; x: Actions; batch?: BatchSelect }) {
  const r = t.run
  const what = t.reason === 'permission' && r?.request?.what
  const pickMode = !!batch?.on
  const locked = pickMode && t.status === 'running'
  const picked = pickMode && !locked && batch.selected.has(t.id)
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
      class={`card ${t.status}${t.reason === 'failed' ? ' bad' : ''}${pickMode ? ' pickable' : ''}${picked ? ' picked' : ''}${locked ? ' pick-locked' : ''}`}
      aria-label={`${code(t)} ${t.title}，${STATUS[t.status]}`}
      draggable={!pickMode}
      data-id={t.id}
      onClick={pickMode ? () => batch.toggle(t) : undefined}
      onContextMenu={ctx}
      onDragStart={pickMode ? undefined : dragStart}
      onDragEnd={pickMode ? undefined : dragEnd}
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
        {pickMode ? (
          <TriCheck
            cls="card-pick"
            state={picked ? 'on' : 'off'}
            locked={locked}
            label={locked ? '进行中的任务无法删除' : picked ? `取消选择 ${code(t)}` : `选择 ${code(t)}`}
            title={locked ? '进行中的任务无法删除，请先停止' : undefined}
            onClick={stop(() => batch.toggle(t))}
          />
        ) : (
          <button class="ib sm" aria-label="更多操作" aria-haspopup="menu" onClick={stop((e) => x.menu(t.id, rectOf(e)))}>
            <Icon n="ellipsis" />
          </button>
        )}
      </div>
      <div class="card-b">
        <h3>
          <Hit text={t.title} q={q} />
        </h3>
        {t.status === 'pending' && r?.request?.kind === 'question' ? (
          <Answer key={r.request.id} t={t} r={r.request} x={x} />
        ) : (
          t.status === 'pending' && (
            <>
              <div class="why">
                <b>{REASON[t.reason ?? 'review']}</b>
                <span class="grow" />
                <Rank t={t} />
                <span class="num">{since(t.updatedAt)}</span>
              </div>
              <p class={what ? 'say mono' : 'say'}>{what || plain(r?.ask ?? '')}</p>
            </>
          )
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
            <span class="num">{since(t.updatedAt)}</span>
          </div>
        )}
        {t.status === 'done' && <div class="fin num">{since(t.doneAt)} 完成</div>}
        <div class={'card-acts' + (pickMode ? ' pick-dim' : '')}>
          <CardActions t={t} x={x} />
        </div>
      </div>
    </article>
  )
}
const EMPTY_TEXT: Record<S, string> = { todo: '还没有待启动的任务', running: '没有正在执行的任务', pending: '没有需要你处理的事', done: '完成的任务会出现在这里' }

/** 看板视图，批量选择模式下在可删列头展示全选复选框 */
export function Board({ list, f, x, dragging, batch }: { list: TaskView[]; f: Filter; x: Actions; dragging: TaskView | null; batch?: BatchSelect }) {
  const [over, setOver] = useState<S | null>(null)
  const pickMode = !!batch?.on
  return (
    <div class="board">
      {STATUS_IDS.map((s) => {
        const items = list.filter((t) => t.status === s).sort(ORDER[s])
        const can = !pickMode && !!dragging && x.canDrop(dragging, s)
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
              {pickMode && s !== 'running' && items.length > 0 && (
                <TriCheck
                  cls="col-pick"
                  state={groupState(items, batch.selected)}
                  label={`全选${STATUS[s]}列`}
                  title={`全选「${STATUS[s]}」列`}
                  onClick={() => batch.toggleGroup(items)}
                >
                  <span>全选本列</span>
                </TriCheck>
              )}
              {pickMode && s === 'running' && items.length > 0 && <span class="pick-tip">进行中不可删除</span>}
              {s === 'todo' && (
                <button class="ib sm" aria-label="快速新建" title="快速新建" onClick={(e) => x.pop({ type: 'quick', anchor: rectOf(e) })}>
                  <Icon n="plus" />
                </button>
              )}
            </header>
            <div class="col-b">
              {items.map((t) => (
                <Card key={t.id} t={t} q={f.q.trim()} one={f.project.length === 1} x={x} batch={batch} />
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
              {t.run?.thread && (
                <button class="btn ghost sm" disabled={x.busy} onClick={() => x.thread(t)}>
                  打开会话
                  <Icon n="arrow-up-right" s />
                </button>
              )}
              <button class="ib sm" aria-label="更多操作" aria-haspopup="menu" onClick={(e) => x.menu(t.id, rectOf(e))}>
                <Icon n="ellipsis" />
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
/** 列表视图，批量选择模式下在分组头提供全选并在每行左侧展示复选框 */
export function List({ list, f, x, batch }: { list: TaskView[]; f: Filter; x: Actions; batch?: BatchSelect }) {
  const q = f.q.trim()
  const pickMode = !!batch?.on
  const row = (t: TaskView) => {
    const locked = pickMode && t.status === 'running'
    const picked = pickMode && !locked && batch.selected.has(t.id)
    return (
      <div
        class={'tr' + (pickMode ? ' pickable' : '') + (picked ? ' picked' : '') + (locked ? ' pick-locked' : '')}
        role="row"
        key={t.id}
        onClick={pickMode ? () => batch.toggle(t) : undefined}
        onContextMenu={(e) => {
          e.preventDefault()
          x.menu(t.id, { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY })
        }}
      >
        <div>
          {pickMode && (
            <TriCheck
              cls="row-pick"
              state={picked ? 'on' : 'off'}
              locked={locked}
              label={locked ? '进行中的任务无法删除' : picked ? `取消选择 ${code(t)}` : `选择 ${code(t)}`}
              title={locked ? '进行中的任务无法删除，请先停止' : undefined}
              onClick={stop(() => batch.toggle(t))}
            />
          )}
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
        <div class={'end' + (pickMode ? ' pick-dim' : '')}>
          {t.status === 'running' && t.run && (
            <span class="num" style={{ color: 'var(--run)' }}>
              <Elapsed from={t.run.startedAt} />
            </span>
          )}
          <CardActions t={t} x={x} compact />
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
                {pickMode && <span class="grow" />}
                {pickMode && s !== 'running' && (
                  <TriCheck
                    cls="gh-pick"
                    state={groupState(items, batch.selected)}
                    label={`全选${STATUS[s]}分组`}
                    title={`全选「${STATUS[s]}」分组`}
                    onClick={() => batch.toggleGroup(items)}
                  >
                    <span>全选本组</span>
                  </TriCheck>
                )}
                {pickMode && s === 'running' && <span class="pick-tip">进行中不可删除</span>}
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
          const openDirect = () => (t.run?.thread ? x.thread(t) : x.modal({ type: 'edit', id: t.id }))
          return (
            <div class="row" key={t.id} onClick={openDirect}>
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
