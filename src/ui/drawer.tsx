// 富文本片段、结构化问答卡片与任务归档抽屉
import { useRef, useState } from 'preact/hooks'
import type { Request, TaskView } from '../shared/types.ts'
import { code, dayKey, md } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Icon, useSurface } from './base.tsx'
import { db, projectName } from './env.ts'
import { has } from './views.tsx'

/** 渲染行内常用 Markdown：代码、加粗与链接文本 */
const inline = (s: string) =>
  s.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]*\))/).map((p) => {
    if (/^`.+`$/.test(p)) return <code>{p.slice(1, -1)}</code>
    if (/^\*\*.+\*\*$/.test(p)) return <strong>{p.slice(2, -2)}</strong>
    const link = /^\[([^\]]+)\]\(/.exec(p)
    return link ? link[1] : p
  })

/** 渲染包含代码块、标题与列表的简易富文本 */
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

const ASKS: Record<Request['kind'], string> = { command: '想运行这条命令', file: '想修改文件', access: '想要更多权限', question: '有问题要问你', other: '在等你确认' }

/** agy 停下来等待的结构化请求，直接在卡片内完成答复 */
export function Answer({ t, r, x }: { t: TaskView; r: Request; x: Actions }) {
  const [picked, pick] = useState<Record<string, string>>({})
  const [bad, setBad] = useState(false)
  const ask = r.kind === 'question'
  /** 校验并提交全部问答项 */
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

/** 展示任务归档抽屉，支持搜索、切换同步归档会话开关、打开会话或恢复到看板 */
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
                    <button class="grow" onClick={() => (t.run?.thread ? x.thread(t) : x.modal({ type: 'edit', id: t.id }))}>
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
