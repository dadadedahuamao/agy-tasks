// 任务表单与对话框
import type { ComponentChildren } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Access, Check as Criterion, Folder, Msg, Priority, TaskDefaults, TaskInput, TaskView } from '../shared/types.ts'
import { addDays, code, dayKey, md, monday, pad, range } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { type Anchor, Icon, Modal, ModelMark, Picker, Pop, Portal, Prio, PRIORITIES, ProjectPicker, rectOf, Status, STATUS, type Option } from './base.tsx'
import { Answer, type DetailState, Talk } from './drawer.tsx'
import { FolderPicker } from './folders.tsx'
import { PIC_MAX, PicButton, Pics, pasted, upload } from './images.tsx'
import { ACCESS, accessIds, type Api, db, defaultAccess, defaultModel, defaultPriority, defaultProject, defaultWorks, effortName, env, initialTaskDefaults, modelLabel, modelOf, placeOf, projectName, wsIn, wsLabel, wsOf } from './env.ts'

/** 表单内容，line 是还没有按回车确认的验收标准 */
export type Draft = TaskInput & { line?: Criterion }
/** 编辑中的验收标准，k 只用来区分各行 */
type Line = Criterion & { k: number }

/* ---------- 日历 ---------- */
function Calendar({ start, due, onChange, onClear }: { start?: string | null; due?: string | null; onChange: (a: string, b: string) => void; onClear: () => void }) {
  const [m, setM] = useState((start ?? dayKey(env.now())).slice(0, 7))
  const [half, setHalf] = useState<string | null>(null)
  const first = monday(m + '-01')
  const a = half ?? start
  const z = half ?? due ?? start
  const shift = (n: number) => {
    const [y, k] = m.split('-').map(Number) as [number, number]
    const d = new Date(y, k - 1 + n, 1)
    setM(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`)
  }
  const pick = (d: string) => {
    if (!half) return setHalf(d)
    setHalf(null)
    onChange(half <= d ? half : d, half <= d ? d : half)
  }
  const cls = (d: string) => [d.slice(0, 7) !== m && 'out', a && z && d > a && d < z && 'in', d === a && 'a', d === z && 'z'].filter(Boolean).join(' ')
  return (
    <div class="cal">
      <div class="cal-h">
        <span class="grow num">
          {+m.slice(0, 4)} 年 {+m.slice(5)} 月
        </span>
        <button type="button" class="ib sm" aria-label="上个月" onClick={() => shift(-1)}>
          <Icon n="chevron-left" />
        </button>
        <button type="button" class="ib sm" aria-label="下个月" onClick={() => shift(1)}>
          <Icon n="chevron-right" />
        </button>
      </div>
      <div class="cal-g">
        {[...'一二三四五六日'].map((c) => (
          <span>{c}</span>
        ))}
        {Array.from({ length: 42 }, (_, i) => addDays(first, i)).map((d) => (
          <button type="button" class={cls(d)} aria-label={md(d)} onClick={() => pick(d)}>
            {+d.slice(8)}
          </button>
        ))}
      </div>
      <div class="cal-f">
        <span class="grow">{half ? '再选截止日期' : start ? range(start, due ?? start) : '先选开始日期'}</span>
        <button type="button" class="btn ghost sm" onClick={onClear}>
          清除
        </button>
      </div>
    </div>
  )
}

/* ---------- 新建与编辑 ---------- */
const grow = (el: HTMLElement) => {
  el.style.height = 'auto'
  el.style.height = el.scrollHeight + 'px'
}
/** 按当前默认设置生成新建任务空白表单数据 */
export const blank = (): Draft => {
  const projectId = defaultProject()
  return { title: '', desc: '', accept: [], projectId, workspaceId: wsIn(projectId), ...defaultModel(), access: defaultAccess(), priority: defaultPriority(), worktree: !db.client && !!db.prefer.worktree }
}
export const inputOf = (t: TaskView): Draft => ({
  id: t.id, title: t.title, desc: t.desc, images: t.images, accept: t.accept, projectId: t.projectId, workspaceId: t.workspaceId, model: t.model, effort: t.effort, access: t.access, priority: t.priority, worktree: t.worktree, start: t.start, due: t.due
})

let lastKey = 0
const line = (c: Criterion = { text: '', done: false }): Line => ({ ...c, k: ++lastKey })
interface RowProps {
  c: Line
  busy?: number
  last: boolean
  onText: (v: string) => void
  onFiles: (l: File[]) => void
  onDrop: (id: string) => void
  onEnter: (e: { currentTarget: HTMLElement }) => void
  onRemove: () => void
}
/** 一条验收标准，文字可以直接修改，图片跟在文字下面。最后一行用来添加 */
const AcceptRow = ({ c, busy, last, onText, onFiles, onDrop, onEnter, onRemove }: RowProps) => (
  <li
    onPaste={(e) => {
      const files = pasted(e)
      if (files.length) onFiles(files)
    }}
  >
    <Icon n={last ? 'plus' : 'circle-check'} s />
    <div class="grow">
      <textarea
        class="bare"
        rows={1}
        maxLength={300}
        placeholder={last ? '添加一条，按回车确认' : '验收内容'}
        aria-label={last ? '添加验收标准' : '验收标准'}
        value={c.text}
        onInput={(e) => onText(e.currentTarget.value.replace(/\n/g, ' '))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.isComposing) return
          e.preventDefault()
          onEnter(e)
        }}
      />
      <Pics list={c.images} cls="sm" busy={busy} onRemove={onDrop} />
    </div>
    <PicButton cls="ib sm" label="添加图片" onFiles={onFiles} />
    {!last && (
      <button type="button" class="ib sm" aria-label={'删除：' + c.text} title="删除" onClick={onRemove}>
        <Icon n="x" />
      </button>
    )}
  </li>
)

export function TaskForm({ api, t, init, schedule, browse = false, x }: { api: Api; t?: TaskView; init?: Partial<Draft>; schedule?: boolean; browse?: boolean; x: Actions }) {
  const edit = !!t
  const [v, set] = useState(() => {
    const d: Draft = { ...(t ? inputOf(t) : blank()), ...init }
    // 暂存期间项目可能已经从看板移除
    if (!t && !db.projects.some((p) => p.id === d.projectId)) d.projectId = d.workspaceId = ''
    return { ...d, accept: d.accept.map(line), line: line(d.line) }
  })
  /** 各处正在处理的图片张数 */
  const [busy, setBusy] = useState<Record<string, number>>({})
  const [bad, setBad] = useState(false)
  const [lost, setLost] = useState(false)
  const [browsing, setBrowsing] = useState(browse)
  const [cal, setCal] = useState<Anchor | null>(null)
  const title = useRef<HTMLInputElement>(null)
  const desc = useRef<HTMLTextAreaElement>(null)
  const place0 = useRef<HTMLDivElement>(null)
  const calBtn = useRef<HTMLButtonElement>(null)
  const up = (p: Partial<typeof v>) => set((o) => ({ ...o, ...p }))
  /** 修改一条验收标准。图片处理期间这一条可能已经从输入行移进列表，所以按编号找 */
  const row = (k: number, fn: (c: Line) => Partial<Line>) => {
    const edit = (c: Line) => (c.k === k ? { ...c, ...fn(c) } : c)
    set((o) => ({ ...o, line: edit(o.line), accept: o.accept.map(edit) }))
  }
  const pics = (k: number | 'desc', fn: (l: string[]) => string[]) =>
    k === 'desc' ? set((o) => ({ ...o, images: fn(o.images ?? []) })) : row(k, (c) => ({ images: fn(c.images ?? []) }))
  const attach = async (k: number | 'desc', files: File[], list: string[] = []) => {
    const max = k === 'desc' ? PIC_MAX.desc : PIC_MAX.check
    const room = Math.max(0, max - list.length - (busy[k] ?? 0))
    if (files.length > room) x.warn(k === 'desc' ? `任务描述最多放 ${max} 张图片` : `每条验收标准最多放 ${max} 张图片`)
    const count = (n: number) => setBusy((o) => ({ ...o, [k]: (o[k] ?? 0) + n }))
    count(Math.min(files.length, room))
    for (const f of files.slice(0, room)) {
      try {
        const id = await upload(f)
        pics(k, (l) => [...l, id])
      } catch {
        x.warn('这张图片没有添加成功，请重试或换一张')
      }
      count(-1)
    }
  }
  useLayoutEffect(() => grow(desc.current!), [])
  useEffect(() => {
    if (schedule) setCal(calBtn.current!.getBoundingClientRect())
  }, [])
  // 离开看板时页面会被销毁，表单内容随时交给后台暂存
  useEffect(() => x.draft(v), [v])
  const choose = (id: string) => {
    setLost(false)
    up({ projectId: id, workspaceId: wsIn(id) })
  }
  const take = async (f: Folder) => {
    const id = await x.addFolder(f)
    if (!id) return
    choose(id)
    setBrowsing(false)
  }
  const locked = edit && t.status !== 'todo'
  const git = db.projects.find((p) => p.id === v.projectId)?.git ?? true
  const waiting = x.busy || Object.values(busy).some(Boolean)
  const withLine = () => (v.line.text.trim() || v.line.images?.length ? [...v.accept, v.line] : v.accept)
  const descPics = (v.images?.length ?? 0) + (busy.desc ?? 0)
  const submit = (run: boolean) => {
    const unnamed = !v.title.trim()
    setBad(unnamed)
    setLost(!v.projectId)
    if (unnamed) return title.current!.focus()
    if (!v.projectId) return place0.current!.querySelector('button')!.focus()
    const { line: _, ...rest } = v
    x.save({ ...rest, title: v.title.trim(), accept: withLine().map(({ k: _, ...c }) => c), worktree: v.worktree && git && !db.client, run })
  }
  const foot = edit ? (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={waiting} onClick={() => submit(false)}>
        保存修改
      </button>
    </>
  ) : (
    <>
      <span class="grow" />
      <button class="btn" disabled={waiting} onClick={() => submit(false)}>
        仅创建
      </button>
      <button class="btn primary" disabled={waiting} onClick={() => submit(true)}>
        <Icon n="play" s />
        {x.busy ? '正在启动' : '创建并执行'}
      </button>
    </>
  )
  // 已开始的任务不能改执行位置，原目录被移除后仍要能看到名称
  const projects = t && !db.projects.some((p) => p.id === t.projectId) ? [...db.projects, { id: t.projectId, name: t.projectName, git: false }] : db.projects
  const spaces = db.workspaces.filter((w) => w.projectId === v.projectId)
  const places: Option<string>[] = spaces.map((w) => ({ id: 'here:' + w.id, name: wsLabel(w), icon: w.branch ? 'git-branch' : 'folder' }))
  if (git && !db.client)
    places.push(...spaces.slice(0, 1).map((w) => ({ id: 'new:' + w.id, name: '新建工作树', sub: w.branch && `基于 ${w.branch}`, icon: 'git-fork' })))
  const place = `${v.worktree && git && !db.client ? 'new' : 'here'}:${v.workspaceId}`
  if (t && !places.some((o) => o.id === place)) places.push({ id: place, name: placeOf(t), icon: 'git-branch' })
  const model = modelOf(v.model ?? db.agy.model)
  const models: Option<string>[] = [
    { id: '', name: '默认模型', mark: <ModelMark name={defaultWorks() ? (modelOf(db.agy.model)?.name ?? 'gemini') : ''} />, sub: defaultWorks() ? (modelOf(db.agy.model)?.name ?? db.agy.model) : '不可用', disabled: !defaultWorks() },
    ...db.agy.models.map((m) => ({ id: m.id, name: m.name, mark: <ModelMark name={m.name} /> }))
  ]
  if (v.model && !modelOf(v.model)) models.push({ id: v.model, name: v.model, mark: <ModelMark />, sub: '不可用' })
  const efforts: Option<string>[] = [{ id: '', name: '跟随模型默认', sub: model && effortName(model.effort) }, ...(model?.efforts ?? ['low', 'medium', 'high']).map((id) => ({ id, name: effortName(id) }))]
  return (
    <>
    <Modal
      title={edit ? '编辑任务' : '新建任务'}
      width={600}
      onClose={x.closeModal}
      foot={foot}
      onPaste={(e) => {
        // 不在验收标准里粘贴的图片都归到描述
        const files = e.defaultPrevented ? [] : pasted(e)
        if (files.length) void attach('desc', files, v.images)
      }}
    >
      <label class="fld">
        <span class="lb">任务名称</span>
        <input
          class={'inp' + (bad ? ' bad' : '')}
          ref={title}
          placeholder="用一句话写清要完成什么"
          maxLength={120}
          value={v.title}
          onInput={(e) => {
            setBad(false)
            up({ title: e.currentTarget.value })
          }}
        />
      </label>
      {bad && (
        <p class="err" role="alert">
          请填写任务名称
        </p>
      )}
      <div class="fld">
        <label class="lb" for="ot-desc">
          任务描述
        </label>
        <div class="inp box">
          <textarea
            id="ot-desc"
            class="bare"
            ref={desc}
            rows={3}
            placeholder="补充背景、范围和限制，这些内容会一起发给 agy"
            value={v.desc}
            onInput={(e) => {
              grow(e.currentTarget)
              up({ desc: e.currentTarget.value })
            }}
          />
          <Pics list={v.images} busy={busy.desc} onRemove={(id) => pics('desc', (l) => l.filter((o) => o !== id))}>
            {descPics ? (
              descPics < PIC_MAX.desc && <PicButton cls="pic add" label="添加图片" onFiles={(l) => void attach('desc', l, v.images)} />
            ) : (
              <PicButton cls="btn ghost sm" label="添加图片" onFiles={(l) => void attach('desc', l, v.images)}>
                添加图片
              </PicButton>
            )}
          </Pics>
        </div>
      </div>
      <div class="g2">
        <div class="fld" ref={place0}>
          <span class="lb">项目</span>
          <ProjectPicker disabled={locked || x.busy} bad={lost} value={v.projectId} onChange={choose} onFolder={(f) => void take(f)} onBrowse={() => setBrowsing(true)} list={projects} />
          {lost && (
            <p class="err" role="alert">
              请选择项目
            </p>
          )}
        </div>
        <div class="fld">
          <span class="lb">执行位置</span>
          <Picker
            label="执行位置"
            disabled={locked || !v.projectId}
            hint={v.projectId ? undefined : '选好项目后可以设置'}
            value={place}
            onChange={(id) => up({ worktree: id.startsWith('new:'), workspaceId: id.slice(id.indexOf(':') + 1) })}
            options={places}
          />
        </div>
      </div>
      <div class="g4">
        <div class="fld">
          <span class="lb">模型</span>
          <Picker
            label="模型"
            width={240}
            value={v.model ?? ''}
            onChange={(id) => up({ model: id || undefined, effort: modelOf(id || db.agy.model)?.efforts.includes(v.effort ?? '') ? v.effort : undefined })}
            options={models}
          />
        </div>
        <div class="fld">
          <span class="lb">推理强度</span>
          <Picker label="推理强度" width={180} value={v.effort ?? ''} onChange={(id) => up({ effort: id || undefined })} options={efforts} />
        </div>
        <div class="fld">
          <span class="lb">权限</span>
          <Picker label="权限" width={340} value={v.access} onChange={(access) => up({ access })} options={accessIds(v.access).map((id) => ({ id, ...ACCESS[id] }))} />
        </div>
        <div class="fld">
          <span class="lb">优先级</span>
          <Picker label="优先级" width={140} align="end" value={v.priority} onChange={(id) => up({ priority: id })} options={PRIORITIES.map(([id, name]) => ({ id, name, mark: <Prio p={id} /> }))} />
        </div>
      </div>
      {v.access === 'full' && (
        <div class="warn" role="status">
          <Icon n="shield-alert" s />
          <span>完全放行时，agy 运行任何命令、改动任何文件都不会询问。只在你信任任务内容时使用。</span>
        </div>
      )}
      <div class="acc">
        <div class="sec-h">
          <span class="grow">验收标准</span>
          <button type="button" class="btn ghost sm" ref={calBtn} onClick={(e) => setCal(rectOf(e))}>
            <Icon n="calendar" />
            {v.start ? range(v.start, v.due ?? v.start) : '设置排期'}
          </button>
        </div>
        <ul class="inp">
          {[...v.accept, v.line].map((c) => {
            const last = c === v.line
            return (
              <AcceptRow
                key={last ? 'line' : c.k}
                c={c}
                last={last}
                busy={busy[c.k]}
                onText={(text) => row(c.k, () => ({ text }))}
                onFiles={(l) => void attach(c.k, l, c.images)}
                onDrop={(id) => pics(c.k, (l) => l.filter((o) => o !== id))}
                onRemove={() => up({ accept: v.accept.filter((o) => o !== c) })}
                onEnter={(e) => {
                  const list = withLine()
                  if (!last) e.currentTarget.closest('ul')!.lastElementChild!.querySelector('textarea')!.focus()
                  else if (list !== v.accept) up({ accept: list, line: line() })
                }}
              />
            )
          })}
        </ul>
      </div>
      {cal && (
        <Portal>
          <Pop anchor={cal} align="end" label="设置排期" onClose={() => setCal(null)}>
            <Calendar
              start={v.start}
              due={v.due}
              onChange={(start, due) => up({ start, due })}
              onClear={() => {
                up({ start: null, due: null })
                setCal(null)
              }}
            />
          </Pop>
        </Portal>
      )}
    </Modal>
    {browsing && <FolderPicker api={api} x={x} onPick={(f) => void take(f)} onClose={() => setBrowsing(false)} />}
    </>
  )
}

/* ---------- 执行确认 ---------- */
const KV = ({ name, children }: { name: string; children: ComponentChildren }) => (
  <div class="kv">
    <span>{name}</span>
    <div>{children}</div>
  </div>
)
export function RunModal({ t, all, x }: { t: TaskView; all: TaskView[]; x: Actions }) {
  const w = wsOf(t)
  const git = db.projects.find((p) => p.id === t.projectId)?.git ?? false
  // 客户端会话的工作目录由客户端项目决定，暂时不能换成新建的工作树
  const trees = git && !db.client
  const [mode, setMode] = useState<'here' | 'new'>(t.worktree && trees ? 'new' : 'here')
  const here = mode === 'here'
  const busy = here && w ? all.filter((o) => o.id !== t.id && !o.run?.worktree && (o.status === 'running' || o.run?.request) && o.path === w.path).length : 0
  const problem = db.client === 'off' ? 'Antigravity 客户端没有打开，请先打开客户端再执行任务。' : db.client ? undefined : db.agy.problem
  const badModel = !problem && !db.client && (t.model ? db.agy.models.length > 0 && !modelOf(t.model) : !defaultWorks())
  const warn = !w
    ? '原来的项目目录已经不存在。请把任务移回「未开始」，再编辑任务重新选择。'
    : problem
      ? problem
      : badModel
        ? `${t.model ? '选择的' : 'agy 里设置的默认'}模型 ${t.model ?? db.agy.model} 不能在看板里使用，换一个 Gemini 模型后再执行。`
        : busy
          ? `这个目录里已有 ${busy} 个任务在执行，同时修改容易互相覆盖，建议${trees ? '新建工作树' : '等它完成后再执行'}。`
          : t.run?.thread
            ? '重新执行会从头开始一次新的会话，原来的会话仍然保留。'
            : ''
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      {badModel && w ? (
        <button class="btn primary" onClick={() => x.modal({ type: 'edit', id: t.id })}>
          换一个模型
        </button>
      ) : (
        <button class="btn primary" disabled={x.busy || !w || !!problem} onClick={() => x.run(t, mode)}>
          <Icon n="play" s />
          {x.busy ? '正在启动' : '开始执行'}
        </button>
      )}
    </>
  )
  return (
    <Modal title="执行任务" width={480} onClose={x.closeModal} foot={foot}>
      <p style={{ color: 'var(--ink)', fontWeight: 600 }}>{t.title}</p>
      <div class="target">
        <KV name="项目">
          <Icon n="folder" s />
          <span class="trunc">{projectName(t)}</span>
        </KV>
        <KV name={here ? '分支' : '基于分支'}>
          <Icon n="git-branch" s />
          <span class="trunc">{w ? w.branch || '不是 Git 仓库' : '目录已移除'}</span>
        </KV>
        <KV name="模型">
          <ModelMark name={modelLabel(t)} />
          <span class="trunc">{modelLabel(t)}</span>
        </KV>
        <KV name="权限">
          <Icon n={db.client ? 'shield-check' : ACCESS[t.access].icon} s />
          <span class="trunc">
            {db.client ? '跟随客户端设置' : ACCESS[t.access].name}
            <span class="dim">，{db.client ? '需要授权时在会话里处理' : ACCESS[t.access].note}</span>
          </span>
        </KV>
      </div>
      <div class="radio" role="radiogroup" aria-label="执行位置">
        <button role="radio" aria-checked={here} onClick={() => setMode('here')}>
          <b>项目目录</b>
          <span>直接在现有代码上修改</span>
        </button>
        <button role="radio" aria-checked={!here} disabled={!trees} onClick={() => setMode('new')}>
          <b>新建工作树</b>
          <span>{db.client ? '在客户端会话里执行时暂不支持' : git ? '使用单独的分支，互不影响' : '这个项目不是 Git 仓库'}</span>
        </button>
      </div>
      {warn && (
        <div class={'warn' + (problem || badModel ? ' bad' : '')} role="status">
          <Icon n="circle-alert" s />
          <span>{warn}</span>
        </div>
      )}
    </Modal>
  )
}

/* ---------- 其他对话框 ---------- */
export type ConfirmType = 'stop' | 'move' | 'restore' | 'delete' | 'tidy'
export const CONFIRM: Record<ConfirmType, { title: string; text: string; ok: string; cls: string }> = {
  stop: { title: '停止执行', text: 'agy 会停下当前工作，会话仍然保留。已经写入的文件改动不会撤回，任务移到「待处理」等你检查。', ok: '停止执行', cls: 'danger-fill' },
  move: { title: '移入归档', text: '任务会从看板隐藏，执行记录和会话关联都会保留，随时可以恢复。', ok: '移入归档', cls: 'primary' },
  restore: { title: '恢复任务', text: '任务会重新显示在「已完成」列，保留原来的执行记录。', ok: '恢复到看板', cls: 'primary' },
  delete: { title: '删除任务', text: '任务和它的执行记录会被永久删除，无法恢复。项目文件、工作树和 agy 里的会话不受影响。', ok: '删除任务', cls: 'danger-fill' },
  tidy: { title: '删除工作树', text: '会删除看板为这个任务新建的工作树目录，分支和已经提交的内容仍然保留。如果里面还有没提交的改动，会保留目录并提示你。', ok: '删除工作树', cls: 'danger-fill' }
}
/** 单个与批量删除共用的确认弹窗，实时汇总待清理任务与独占或共享关联会话 */
export function DeleteConfirm({ targets, all, x }: { targets: TaskView[]; all: TaskView[]; x: Actions }) {
  const targetIds = new Set(targets.map((t) => t.id))
  const remainingThreads = new Set<string>()
  for (const item of all) {
    if (!targetIds.has(item.id) && item.run?.thread) remainingThreads.add(item.run.thread)
  }
  const ownedThreads = new Set<string>()
  const sharedThreads = new Set<string>()
  for (const item of targets) {
    const thread = item.run?.thread
    if (!thread) continue
    if (remainingThreads.has(thread)) sharedThreads.add(thread)
    else ownedThreads.add(thread)
  }
  const count = targets.length
  const single = count === 1
  const foot = (
    <>
      <span class="grow" />
      <button type="button" class="btn" disabled={x.busy} onClick={x.closeModal}>
        取消
      </button>
      <button type="button" class="btn danger-fill" disabled={x.busy || !count} onClick={() => x.remove(targets.map((o) => o.id), !single)}>
        <Icon n="trash-2" s />
        {x.busy ? '正在删除' : single ? '确认删除' : `确认删除 ${count} 个任务`}
      </button>
    </>
  )
  return (
    <Modal title={single ? '删除任务' : '批量删除任务'} cls="del-modal" width={480} onClose={x.closeModal} foot={foot}>
      <div class="del-head">
        <span class="del-badge" aria-hidden="true">
          <Icon n="trash-2" />
        </span>
        <div class="grow">
          <h3>{single ? '确认删除这 1 个任务？' : `确认删除这 ${count} 个任务？`}</h3>
          <p class="dim">以下内容将被永久清理：</p>
        </div>
      </div>
      <ul class="del-scope">
        <li>
          <Icon n="file-text" s />
          <span>
            <b class="num">{count}</b> 个任务及其执行记录
          </span>
        </li>
        {ownedThreads.size > 0 && (
          <li>
            <Icon n="message-square" s />
            <span>
              <b class="num">{ownedThreads.size}</b> 个关联会话及其聊天记录
            </span>
          </li>
        )}
        {sharedThreads.size > 0 && (
          <li class="keep">
            <Icon n="info" s />
            <span>
              <b class="num">{sharedThreads.size}</b> 个共享会话仍被其他任务关联，将保留并仅解除关联
            </span>
          </li>
        )}
      </ul>
      <div class="del-list" role="list" aria-label="待删除任务列表">
        {targets.map((item) => (
          <div class="del-item" role="listitem" key={item.id}>
            <span class="del-code num">{code(item)}</span>
            <span class="del-title trunc" title={item.title}>
              {item.title}
            </span>
            <span class={'del-st ' + item.status}>
              <Status s={item.status} idle={item.status === 'running'} />
              {STATUS[item.status]}
            </span>
          </div>
        ))}
      </div>
      <div class="warn bad" role="status">
        <Icon n="triangle-alert" s />
        <span>删除后无法恢复，请谨慎操作。项目源代码及工作目录不受影响。</span>
      </div>
    </Modal>
  )
}
/** 通用操作确认弹窗，移入归档与恢复任务时按同步归档会话配置动态提示 */
export function Confirm({ type, t, x }: { type: ConfirmType; t: TaskView; x: Actions }) {
  const c = CONFIRM[type]
  const syncChat = db.settings.archiveChatWithTask !== false
  const bodyText =
    type === 'move'
      ? syncChat
        ? '任务会从看板隐藏，并同步归档对应会话。执行记录和会话关联都会保留，随时可以恢复。'
        : '任务会从看板隐藏，对应会话保持原状。执行记录和会话关联都会保留，随时可以恢复。'
      : type === 'restore'
        ? syncChat
          ? '任务会重新显示在「已完成」列，并同步取消归档对应会话，保留原来的执行记录。'
          : '任务会重新显示在「已完成」列，对应会话保持原状，保留原来的执行记录。'
        : c.text
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class={'btn ' + c.cls} disabled={x.busy} onClick={() => x.sure(type, t)}>
        {c.ok}
      </button>
    </>
  )
  return (
    <Modal title={c.title} width={420} onClose={x.closeModal} foot={foot}>
      <p style={{ color: 'var(--ink)', fontWeight: 600, marginBottom: '4px' }}>{t.title}</p>
      <p>
        {type === 'delete' && (t.status === 'running' || t.run?.request) && !t.run?.outside ? '正在进行的执行会先停下。' : ''}
        {bodyText}
      </p>
    </Modal>
  )
}
/** 内嵌会话弹窗：直接在看板内阅读完整对话、处理授权/提问并继续回复，同时保留在终端打开入口 */
export function ChatModal({ t, state, x }: { t: TaskView; state: DetailState; x: Actions }) {
  const [v, set] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  const live = t.status === 'running'
  const request = t.run?.request
  const d = state.detail
  const items: Msg[] = d?.messages?.length ? d.messages : !live && (d?.result || t.run?.ask) ? [{ role: 'agent', text: (d?.result || t.run?.ask)! }] : []
  /** 发送输入内容并保持会话弹窗开启，便于持续查看回复 */
  const send = async () => {
    const text = v.trim()
    if (!text || x.busy || !(await x.send(t, text))) return
    set('')
    if (ref.current) ref.current.style.height = 'auto'
  }
  const foot = t.archivedAt ? undefined : request ? (
    <Answer key={request.id} t={t} r={request} x={x} />
  ) : t.run?.outside ? (
    <div class="warn strip chat-outside" role="status">
      <Icon n="square-terminal" s />
      <span class="grow">该会话正在终端窗口中打开，关闭终端后即可在此继续回复</span>
    </div>
  ) : (
    <div class="composer">
      <textarea
        ref={ref}
        class="bare"
        rows={1}
        aria-label="发送给 agy"
        placeholder={live ? '补充要求，agy 会立即看到' : t.status === 'done' ? '继续对话，任务会回到「进行中」' : '回复 agy，按 Shift + Enter 换行'}
        value={v}
        onInput={(e) => {
          grow(e.currentTarget)
          set(e.currentTarget.value)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
          e.preventDefault()
          void send()
        }}
      />
      <button type="button" class="btn primary" aria-label="发送" title="发送" disabled={x.busy || !v.trim()} onClick={send}>
        <Icon n="arrow-up" s />
      </button>
    </div>
  )
  const tools = t.run?.thread && (
    <button type="button" class="btn ghost sm" disabled={x.busy} title="在独立终端窗口中打开此会话" onClick={() => x.thread(t)}>
      <Icon n="square-terminal" s />
      在终端里打开
    </button>
  )
  return (
    <Modal cls={'chat' + (request ? ' asking' : '')} title={t.title} sub={`${code(t)}，${projectName(t)}`} tools={tools} width={760} onClose={x.closeModal} foot={foot}>
      <Talk items={items} live={live} loading={state.loading} error={state.error} />
    </Modal>
  )
}
export function Reject({ t, text = '', x }: { t: TaskView; text?: string; x: Actions }) {
  const [v, set] = useState(text)
  const [bad, setBad] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => x.draft(v), [v])
  const go = () => {
    if (v.trim()) return x.reply(t, v.trim())
    setBad(true)
    ref.current!.focus()
  }
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy} onClick={go}>
        <Icon n="send" s />
        {x.busy ? '正在发送' : '发送给 agy'}
      </button>
    </>
  )
  return (
    <Modal title="退回修改" width={480} onClose={x.closeModal} foot={foot}>
      <p style={{ marginBottom: '12px' }}>意见会发送到原来的会话，agy 收到后继续处理。</p>
      <textarea
        ref={ref}
        class={'inp' + (bad ? ' bad' : '')}
        rows={5}
        aria-label="修改意见"
        placeholder="说明哪里需要调整"
        value={v}
        onInput={(e) => {
          setBad(false)
          set(e.currentTarget.value)
        }}
      />
      {bad && (
        <p class="err" role="alert">
          请填写修改意见
        </p>
      )}
    </Modal>
  )
}
const DAYS = [
  { id: 3, name: '完成 3 天后' },
  { id: 7, name: '完成 7 天后' },
  { id: 30, name: '完成 30 天后' },
  { id: 0, name: '从不自动归档' }
]
/** 归档设置弹窗，统一配置自动归档周期与同步归档会话开关 */
export function Policy({ x }: { x: Actions }) {
  const [v, set] = useState(db.settings.autoArchiveDays)
  const [syncChat, setSyncChat] = useState(db.settings.archiveChatWithTask !== false)
  const foot = (
    <>
      <span class="grow" />
      <button class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button class="btn primary" disabled={x.busy} onClick={() => x.policy({ autoArchiveDays: v, archiveChatWithTask: syncChat })}>
        保存设置
      </button>
    </>
  )
  return (
    <Modal title="归档设置" width={420} onClose={x.closeModal} foot={foot}>
      <div class="fld">
        <span class="lb">自动归档已完成的任务</span>
        <Picker label="自动归档" value={v} onChange={set} options={DAYS} />
      </div>
      <div class="modal-switch">
        <div class="grow">
          <div class="note-title">同步归档会话</div>
          <span class="note-sub">开启后，归档或恢复任务时对应会话自动跟随</span>
        </div>
        <button
          type="button"
          class="sw"
          role="switch"
          aria-checked={syncChat}
          aria-label="同步归档会话"
          disabled={x.busy}
          onClick={() => setSyncChat((o) => !o)}
        >
          <span class="sw-knob" />
        </button>
      </div>
      <p style={{ marginTop: '12px' }}>归档后从看板隐藏，任务详情和会话关联都会保留，随时可以恢复。</p>
    </Modal>
  )
}

/** 新建任务默认设置弹窗，配置 Agy 看板默认模型、推理强度、执行权限与优先级 */
export function DefaultsModal({ x }: { x: Actions }) {
  const [v, setV] = useState<{ model?: string; effort?: string; access: Access; priority: Priority }>(() => ({
    ...defaultModel(),
    access: defaultAccess(),
    priority: defaultPriority()
  }))

  const curModel = modelOf(v.model ?? db.agy.model)
  const models: Option<string>[] = [
    {
      id: '',
      name: '默认模型',
      mark: <ModelMark name={defaultWorks() ? (modelOf(db.agy.model)?.name ?? 'gemini') : ''} />,
      sub: defaultWorks() ? (modelOf(db.agy.model)?.name ?? db.agy.model) : '不可用',
      disabled: !defaultWorks()
    },
    ...db.agy.models.map((m) => ({ id: m.id, name: m.name, mark: <ModelMark name={m.name} /> }))
  ]
  if (v.model && !modelOf(v.model)) models.push({ id: v.model, name: v.model, mark: <ModelMark />, sub: '不可用' })
  const efforts: Option<string>[] = [
    { id: '', name: '跟随模型默认', sub: curModel && effortName(curModel.effort) },
    ...(curModel?.efforts ?? ['low', 'medium', 'high']).map((id) => ({ id, name: effortName(id) }))
  ]

  /** 切换默认模型时校验已选推理强度是否仍受支持 */
  const pickModel = (id: string) => {
    const model = id || undefined
    const target = modelOf(model ?? db.agy.model)
    const effort = v.effort && (!target?.efforts.length || target.efforts.includes(v.effort)) ? v.effort : undefined
    setV((o) => ({ ...o, model, effort }))
  }

  /** 恢复弹窗内表单为插件初始配置，保存前不改写已存设置 */
  const resetInitial = () => {
    const init = initialTaskDefaults()
    const fallbackModel = defaultWorks() ? undefined : db.agy.models[0]?.id
    setV({ model: fallbackModel, effort: undefined, access: init.access, priority: init.priority })
  }

  /** 提交当前默认设置并持久化到后台 */
  const save = () => {
    const payload: TaskDefaults = {
      ...(v.model ? { model: v.model } : {}),
      ...(v.effort ? { effort: v.effort } : {}),
      access: v.access,
      priority: v.priority
    }
    x.saveDefaults(payload)
  }

  const danger = v.access === 'full'
  const noteText = danger
    ? '完全放行时，agy 运行任何命令、改动任何文件都不会询问。只在你信任任务内容时使用。'
    : ACCESS[v.access].note

  const foot = (
    <>
      <button type="button" class="btn ghost sm defaults-reset" disabled={x.busy} onClick={resetInitial}>
        <Icon n="rotate-ccw" s />
        <span>恢复初始值</span>
      </button>
      <span class="grow" />
      <button type="button" class="btn" onClick={x.closeModal}>
        取消
      </button>
      <button type="button" class="btn primary" disabled={x.busy} onClick={save}>
        保存设置
      </button>
    </>
  )

  return (
    <Modal title="新建任务默认设置" width={484} onClose={x.closeModal} foot={foot}>
      <p class="defaults-lead">适用于 Agy 看板以后新建的任务，已有任务保持不变。</p>
      <div class="defaults-list">
        <div class="defaults-row">
          <span class="defaults-lb">
            <Icon n="blocks" s />
            <span>模型</span>
          </span>
          <div class="defaults-ctrl">
            <Picker label="默认模型" width={268} value={v.model ?? ''} onChange={pickModel} options={models} />
          </div>
        </div>
        <div class="defaults-row">
          <span class="defaults-lb">
            <Icon n="activity" s />
            <span>推理强度</span>
          </span>
          <div class="defaults-ctrl">
            <Picker label="默认推理强度" width={268} value={v.effort ?? ''} onChange={(id) => setV((o) => ({ ...o, effort: id || undefined }))} options={efforts} />
          </div>
        </div>
        <div class="defaults-row">
          <span class="defaults-lb">
            <Icon n="hand" s />
            <span>权限</span>
          </span>
          <div class="defaults-ctrl">
            <Picker
              label="默认权限"
              width={320}
              value={v.access}
              onChange={(access) => setV((o) => ({ ...o, access }))}
              options={accessIds(v.access).map((id) => ({ id, ...ACCESS[id] }))}
            />
          </div>
        </div>
        <div class="defaults-row">
          <span class="defaults-lb">
            <Icon n="flag" s />
            <span>优先级</span>
          </span>
          <div class="defaults-ctrl">
            <Picker
              label="默认优先级"
              width={268}
              value={v.priority}
              onChange={(priority) => setV((o) => ({ ...o, priority }))}
              options={PRIORITIES.map(([id, name]) => ({ id, name, mark: <Prio p={id} /> }))}
            />
          </div>
        </div>
      </div>
      <div class={'defaults-note' + (danger ? ' warn' : '')} role={danger ? 'status' : 'note'}>
        <Icon n={danger ? 'triangle-alert' : 'info'} s />
        <span>{noteText}</span>
      </div>
    </Modal>
  )
}

/** 构建时从 package.json 写入 */
declare const APP_VERSION: string
export const VERSION = APP_VERSION
