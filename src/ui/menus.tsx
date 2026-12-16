// 筛选、快速新建与任务操作菜单
import { useRef, useState } from 'preact/hooks'
import type { TaskView } from '../shared/types.ts'
import type { Actions, PopState, Theme } from './app.tsx'
import { Icon, MI, Pop, Prio, PRIORITIES, ProjectPicker, STATUS_IDS, STATUS } from './base.tsx'
import { db, wsIn } from './env.ts'
import { blank, type ConfirmType, inputOf } from './forms.tsx'
import type { Filter } from './views.tsx'

interface FilterProps {
  f: Filter
  setF: (p: Partial<Filter>) => void
  p: PopState
  x: Actions
}
export function ProjectPop({ f, setF, p, all, x }: FilterProps & { all: TaskView[] }) {
  const [q, setQ] = useState('')
  const set = (project: string[]) => {
    setF({ project })
    x.closePop()
  }
  const items = db.projects.filter((o) => o.name.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <Pop anchor={p.anchor} width={248} label="项目筛选" onClose={x.closePop}>
      <div class="msearch">
        <Icon n="search" s />
        <input placeholder="搜索项目" aria-label="搜索项目" value={q} onInput={(e) => setQ(e.currentTarget.value)} />
      </div>
      {!q && (
        <MI icon="layers" on={!f.project.length} onClick={() => set([])}>
          全部项目
        </MI>
      )}
      {items.map((o) => (
        <MI key={o.id} icon="folder" sub={f.project.includes(o.id) ? 0 : all.filter((t) => t.projectId === o.id).length} on={f.project.includes(o.id)} onClick={() => set([o.id])}>
          {o.name}
        </MI>
      ))}
      {!items.length && <div class="mh">没有匹配的项目</div>}
      <div class="sep" />
      <MI icon="folder-plus" onClick={() => x.modal({ type: 'folder' })}>
        添加项目
      </MI>
    </Pop>
  )
}
function Group<T extends string>({ name, value, opts, onChange }: { name: string; value: T[]; opts: [T, string][]; onChange: (v: T[]) => void }) {
  return (
    <div class="fgroup">
      <p>{name}</p>
      <div class="opts">
        {opts.map(([id, n]) => (
          <button class="opt" aria-pressed={value.includes(id)} onClick={() => onChange(value.includes(id) ? value.filter((o) => o !== id) : [...value, id])}>
            {n}
          </button>
        ))}
      </div>
    </div>
  )
}
const UPDATED: [number, string][] = [[0, '不限'], [1, '今天'], [7, '最近 7 天'], [30, '最近 30 天']]
export function FilterPop({ f, setF, p, x }: FilterProps) {
  return (
    <Pop anchor={p.anchor} align="end" width={332} label="更多筛选" onClose={x.closePop}>
      <Group name="状态" value={f.status} opts={STATUS_IDS.map((s) => [s, STATUS[s]])} onChange={(status) => setF({ status })} />
      <Group name="优先级" value={f.priority} opts={PRIORITIES} onChange={(priority) => setF({ priority })} />
      <div class="fgroup">
        <p>更新时间</p>
        <div class="opts">
          {UPDATED.map(([n, l]) => (
            <button class="opt" aria-pressed={f.updated === n} onClick={() => setF({ updated: n })}>
              {l}
            </button>
          ))}
        </div>
      </div>
      <div class="sep" />
      <div style={{ display: 'flex', padding: '3px 4px' }}>
        <button class="btn ghost sm" onClick={() => setF({ status: [], priority: [], updated: 0 })}>
          清除筛选
        </button>
        <span class="grow" />
        <button class="btn sm" onClick={x.closePop}>
          完成
        </button>
      </div>
    </Pop>
  )
}
export function QuickPop({ p, x }: { p: PopState; x: Actions }) {
  const [v, set] = useState(blank)
  const [bad, setBad] = useState(false)
  const [lost, setLost] = useState(false)
  const ref = useRef<HTMLInputElement>(null)
  const choose = (id: string) => {
    setLost(false)
    set((o) => ({ ...o, projectId: id, workspaceId: wsIn(id) }))
  }
  const go = () => {
    if (v.title.trim() && !v.projectId) return setLost(true)
    if (v.title.trim()) return x.save({ ...v, title: v.title.trim() })
    setBad(true)
    ref.current!.focus()
  }
  return (
    <Pop anchor={p.anchor} width={308} align="end" label="快速新建" onClose={x.closePop}>
      <div style={{ padding: '9px 9px 6px' }}>
        <input
          ref={ref}
          class={'inp' + (bad ? ' bad' : '')}
          placeholder="任务名称"
          aria-label="任务名称"
          maxLength={120}
          value={v.title}
          onInput={(e) => {
            setBad(false)
            set({ ...v, title: e.currentTarget.value })
          }}
          onKeyDown={(e) => e.key === 'Enter' && !e.isComposing && go()}
        />
        <div style={{ margin: '8px 0 12px' }}>
          <ProjectPicker
            value={v.projectId}
            bad={lost}
            onChange={choose}
            onFolder={async (f) => {
              const id = await x.addFolder(f)
              if (id) choose(id)
            }}
            onBrowse={() => x.modal({ type: 'new', init: v, browse: true })}
          />
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button class="btn ghost" style={{ padding: '0 8px' }} onClick={() => x.modal({ type: 'new', init: v })}>
            完整表单
          </button>
          <span class="grow" />
          <button class="btn primary" disabled={x.busy} onClick={go}>
            创建任务
          </button>
        </div>
      </div>
    </Pop>
  )
}
export const PrioPop = ({ t, p, x }: { t: TaskView; p: PopState; x: Actions }) => (
  <Pop anchor={p.anchor} width={168} align="end" label="设置优先级" onClose={x.closePop}>
    <div class="mh">设置优先级</div>
    {PRIORITIES.map(([id, n]) => (
      <MI
        key={id}
        mark={<Prio p={id} />}
        on={t.priority === id}
        onClick={() => {
          x.patch(t, { priority: id })
          x.closePop()
        }}
      >
        {n}
      </MI>
    ))}
  </Pop>
)
export function TaskMenu({ t, p, x }: { t: TaskView; p: PopState; x: Actions }) {
  const s = t.status
  const ask = (type: 'edit' | 'run' | ConfirmType) => () => x.modal({ type, id: t.id })
  const copy = () => {
    const { id: _, start: _s, due: _d, ...rest } = inputOf(t)
    // 原工作区已经移除时改用默认位置
    const place = db.workspaces.some((w) => w.id === t.workspaceId) ? {} : { projectId: blank().projectId, workspaceId: blank().workspaceId }
    x.modal({ type: 'new', init: { ...rest, ...place, accept: t.accept.map((c) => ({ ...c, done: false })) } })
  }
  return (
    <Pop anchor={p.anchor} width={196} align="end" label="任务操作" onClose={x.closePop}>
      {!p.inDrawer && (
        <MI icon="panel-right" onClick={() => x.open(t.id)}>
          查看详情
        </MI>
      )}
      <MI icon="pencil" onClick={ask('edit')}>
        编辑任务
      </MI>
      <MI icon="copy" onClick={copy}>
        复制任务
      </MI>
      <MI icon="sliders-horizontal" onClick={() => x.pop({ type: 'priority', id: t.id, anchor: p.anchor })}>
        设置优先级
      </MI>
      <div class="sep" />
      {s === 'todo' && (
        <MI icon="play" onClick={ask('run')}>
          执行任务
        </MI>
      )}
      {(s === 'running' || t.run?.request) && !t.run?.outside && (
        <MI icon="square" onClick={ask('stop')}>
          停止执行
        </MI>
      )}
      {s === 'pending' && !t.run?.request && (
        <MI icon="check" onClick={() => x.accept(t)}>
          标记完成
        </MI>
      )}
      {s === 'done' && !t.archivedAt && (
        <>
          <MI icon="rotate-ccw" onClick={() => x.reopen(t)}>
            重新打开
          </MI>
          <MI icon="archive" onClick={ask('move')}>
            移入归档
          </MI>
        </>
      )}
      {t.archivedAt && (
        <MI icon="archive-restore" onClick={ask('restore')}>
          恢复到看板
        </MI>
      )}
      {t.run?.thread && (
        <MI icon="square-terminal" onClick={() => x.thread(t)}>
          在终端里打开
        </MI>
      )}
      {t.run?.worktree && s !== 'running' && !t.run.request && (
        <MI icon="git-fork" onClick={ask('tidy')}>
          删除工作树
        </MI>
      )}
      <div class="sep" />
      <MI icon="trash-2" danger onClick={ask('delete')}>
        删除任务
      </MI>
    </Pop>
  )
}
const THEMES: [Theme, string, string][] = [['auto', 'monitor', '跟随系统'], ['light', 'sun', '浅色'], ['dark', 'moon', '深色']]
export const MorePop = ({ p, theme, only, all, onArchive, x }: { p: PopState; theme?: Theme; only?: string; all: TaskView[]; onArchive: () => void; x: Actions }) => (
  <Pop anchor={p.anchor} width={232} align="end" label="更多" onClose={x.closePop}>
    {theme && (
      <>
        <div class="themes" role="radiogroup" aria-label="外观">
          {THEMES.map(([id, icon, name]) => (
            <button role="radio" aria-checked={theme === id} title={name} aria-label={name} onClick={() => x.theme(id)}>
              <Icon n={icon} />
            </button>
          ))}
        </div>
        <div class="sep" />
      </>
    )}
    <MI icon="archive" onClick={onArchive}>
      任务归档
    </MI>
    <MI icon="settings-2" onClick={() => x.modal({ type: 'policy' })}>
      归档设置
    </MI>
    <MI icon="info" onClick={() => x.modal({ type: 'about' })}>
      关于任务看板
    </MI>
    {only && <DropProject id={only} all={all} x={x} />}
  </Pop>
)
/** 看板只显示一个项目时，可以把它移出看板 */
function DropProject({ id, all, x }: { id: string; all: TaskView[]; x: Actions }) {
  const o = db.projects.find((q) => q.id === id)
  if (!o) return null
  const busy = all.some((t) => t.projectId === id && (t.status === 'running' || t.run?.request))
  return (
    <>
      <div class="sep" />
      <MI icon="x" disabled={busy} note={busy ? '还有没结束的任务，暂时不能移除' : '文件和任务都会保留'} onClick={() => x.dropProject(id)}>
        从看板移除「{o.name}」
      </MI>
    </>
  )
}
