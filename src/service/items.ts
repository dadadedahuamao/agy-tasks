// 把 agy 会话里的内容翻译成看板的动态、对话、请求和错误说明
import type { Decision, FeedItem, FeedKind, Msg, Question, Request, Run } from '../shared/types.ts'
import { plain } from '../shared/util.ts'
import type { Any } from './acp.ts'
import { toPath } from './folders.ts'
import { splitMark } from './text.ts'

export const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const MAX_FEED = 60

/** agy 有时把 Windows 路径写成 /C:/… 或 file:///C:/… */
const tidyPath = (file: string) => (file.startsWith('file:') ? (toPath(file) ?? file) : file).replace(/^\/(?=[a-z]:)/i, '').replace(/\\/g, '/')
/** agy 存放自己草稿的目录，又长又没有意义，只显示文件名 */
const SCRATCH = /^.*\/\.gemini\/antigravity[\w-]*\/brain\/.*\//
/** 项目内的文件显示相对路径 */
export function relative(file: string, root: string) {
  const f = tidyPath(file)
  const r = tidyPath(root).replace(/\/+$/, '') + '/'
  return f.toLowerCase().startsWith(r.toLowerCase()) ? f.slice(r.length) : f.replace(SCRATCH, '')
}
/** 回复里指向项目文件的链接，只留下文件名 */
const unlink = (s: string) => s.replace(/\[([^\]\n]+)\]\((?:file:\/\/|cci:)[^)\s]*\)/g, (_, name: string) => (/^`.*`$/.test(name) ? name : '`' + name + '`'))

/* ---------- 动态 ---------- */
const VERB: Partial<Record<FeedKind, string>> = { read: '读取', search: '搜索', edit: '修改', run: '运行', web: '查阅' }
const MERGED: Partial<Record<FeedKind, string>> = { read: '个文件', search: '处内容', edit: '个文件' }

export interface Activity { kind: FeedKind; target: string; now: string; names: string[] }
const first = (o: Any, ...keys: string[]): string => {
  for (const k of keys) {
    const v = o?.[k]
    if (typeof v === 'string' && v.trim()) return v
    if (Array.isArray(v) && typeof v[0] === 'string') return v[0]
  }
  return ''
}
/** 会话里的一步操作。不需要展示时返回空 */
export function describe(call: Any, root: string): Activity | undefined {
  const name = String(call.name ?? '')
  const args = call.rawInput ?? call.args ?? {}
  // 提问有单独的展示
  if (name === 'ask_question' || call.kind === 'think' || call.kind === 'switch_mode') return undefined
  const files = [...(call.locations ?? []).map((l: Any) => l.path), first(args, 'Path', 'AbsolutePath', 'TargetFile', 'DirectoryPath', 'SearchPath', 'SearchDirectory')].filter((p) => typeof p === 'string' && p)
  const place = files.length ? relative(files[0], root) : ''
  let kind: FeedKind = 'other'
  let names: string[] = []
  let target = ''
  if (call.kind === 'execute') {
    kind = 'run'
    target = first(args, 'CommandLine', 'Command', 'command') || call.title || ''
  } else if (call.kind === 'edit' || call.kind === 'delete' || call.kind === 'move') {
    kind = 'edit'
    names = files.map((f) => relative(f, root)).slice(0, call.locations?.length || 1)
  } else if (call.kind === 'search' || /^(grep|find|list|search_(code|file|dir))/i.test(name)) {
    kind = 'search'
    names = [first(args, 'Query', 'Pattern', 'SearchTerm', 'query', 'pattern') || place || '项目目录']
  } else if (call.kind === 'fetch' || /web|url|browser/i.test(name)) {
    kind = 'web'
    target = first(args, 'Url', 'URL', 'url', 'Urls', 'query', 'Query', 'Task') || call.title || ''
  } else if (call.kind === 'read') {
    kind = 'read'
    names = [place || String(call.title ?? '')]
  } else target = String(call.title || name).replace(/^Run (?=[\w-]+$)/, '').replace(/^mcp_/, '')
  names = [...new Set(names.filter(Boolean))]
  target = cut(oneLine(target || (names.length > 1 ? `${names[0]} 等 ${names.length} ${kind === 'search' ? '处' : '个文件'}` : (names[0] ?? ''))), 160)
  const verb = VERB[kind]
  return { kind, target, names, now: verb ? `${verb} ${target || (kind === 'web' ? '网页' : '文件')}` : `使用 ${target || '工具'}` }
}
export function pushFeed(run: Run, item: FeedItem) {
  run.feed.unshift(item)
  run.feed.length = Math.min(run.feed.length, MAX_FEED)
}
/** 一分钟内连续的读取、搜索、修改合并成一条 */
export function addActivity(run: Run, a: Activity, at: number) {
  run.now = a.now
  const minute = Math.floor(at / 6e4)
  const last = run.calls.at(-1)
  if (last && last[0] === minute) last[1]++
  else run.calls.push([minute, 1])
  run.calls = run.calls.filter(([m]) => m > minute - 12)
  const top = run.feed[0]
  const unit = MERGED[a.kind]
  if (top && unit && top.kind === a.kind && at - top.at < 6e4) {
    top.names = [...new Set([...(top.names ?? []), ...a.names])].slice(-50)
    top.at = at
    if (top.names.length > 1) {
      top.text = `${VERB[a.kind]} ${top.names.length} ${unit}`
      top.detail = cut(top.names.slice(-3).map((n) => n.split('/').at(-1)).join('、'), 160)
    }
    return
  }
  const many = unit && a.names.length > 1
  const text = many ? `${VERB[a.kind]} ${a.names.length} ${unit}` : a.kind === 'run' ? '运行命令' : a.kind === 'web' ? '查阅网页' : a.kind === 'other' ? a.now : `${VERB[a.kind]}${a.kind === 'search' ? '内容' : '文件'}`
  pushFeed(run, { at, kind: a.kind, text, detail: a.kind === 'other' ? undefined : a.target || undefined, names: a.names.length ? a.names : undefined })
}

/* ---------- 对话 ---------- */
/** 提问和完成标记都在末尾，太长时省略中间 */
const ends = (s: string) => (s.length > 4000 ? s.slice(0, 2500) + '\n\n…\n\n' + s.slice(-1400) : s)
const UNIT: Partial<Record<FeedKind, [verb: string, unit: string]>> = { read: ['读取', '个文件'], search: ['搜索', '次'], edit: ['修改', '次文件'], run: ['运行', '条命令'], web: ['查阅', '个网页'] }
const steps = (kind: FeedKind, n: number) => (UNIT[kind] ? `${UNIT[kind]![0]} ${n} ${UNIT[kind]![1]}` : `执行 ${n} 步操作`)
export const said = (text: string) => ends(unlink(splitMark(text).text.trim()))

function push(list: Msg[], m: Msg) {
  list.push(m)
  let size = 0
  const from = list.findLastIndex((x) => (size += x.text.length) > 3e4) + 1
  list.splice(0, Math.max(from, list.length - 60))
}
/** 追加一步操作，连续的同类操作合并成一行 */
export function addStep(list: Msg[], kind: FeedKind) {
  const last = list.at(-1)
  if (last?.role === 'tool' && last.kind === kind) {
    last.n = (last.n ?? 1) + 1
    last.text = steps(kind, last.n)
  } else push(list, { role: 'tool', kind, n: 1, text: steps(kind, 1) })
}

/** 逐段收到的回复。同一段回复持续更新同一条对话 */
export class Talk {
  list: Msg[]
  /** 这一轮最后说的话，包含完成标记 */
  text = ''
  private msg?: Msg
  private id?: string
  private fresh = true
  constructor(list: Msg[]) {
    this.list = list
  }
  hear(chunk: string, id?: string) {
    if (this.fresh || this.id !== id) {
      this.fresh = false
      this.id = id
      this.text = ''
      this.msg = undefined
    }
    this.text += chunk
    const s = said(this.text)
    if (this.msg) this.msg.text = s
    // 只有空白或完成标记时，不单独成为一条
    else if (s) push(this.list, (this.msg = { role: 'agent', text: s }))
  }
  /** 中间插入了操作或用户的话，之后的回复另起一条 */
  cut() {
    this.fresh = true
  }
  user(text: string) {
    this.cut()
    this.text = ''
    push(this.list, { role: 'user', text: cut(text, 4000) })
  }
  step(kind: FeedKind) {
    this.cut()
    addStep(this.list, kind)
  }
}
/** 把重放出来的整个会话整理成对话。第一条是任务说明本身，不重复显示 */
export function replay(updates: Any[], root: string) {
  const talk = new Talk([])
  const users: string[] = []
  for (const u of updates) {
    const text = u.content?.type === 'text' ? String(u.content.text) : ''
    if (u.sessionUpdate === 'user_message_chunk' && text.trim()) {
      users.push(text)
      if (users.length > 1) talk.user(text)
    } else if (u.sessionUpdate === 'agent_message_chunk') talk.hear(text, u.messageId)
    else if (u.sessionUpdate === 'tool_call') {
      const a = describe(u, root)
      if (a) talk.step(a.kind)
    }
  }
  return { messages: talk.list, users, last: talk.text }
}
export const headline = (text: string) => cut(plain(unlink(splitMark(text).text)).trim().split('\n')[0]!, 120)

/* ---------- 请求 ---------- */
const fits = (schema: Any) => (schema?.type === 'object' ? Object.entries<Any>(schema.properties ?? {}) : [])
const choices = (p: Any): { name: string; value: unknown }[] => {
  const src = p.type === 'array' ? (p.items ?? {}) : p
  if (src.type === 'boolean') return [{ name: '是', value: true }, { name: '否', value: false }]
  return (src.oneOf ?? src.anyOf)?.map((o: Any) => ({ name: String(o.title ?? o.const), value: o.const })) ?? src.enum?.map((v: unknown, i: number) => ({ name: String(src.enumNames?.[i] ?? v), value: v })) ?? []
}
const OTHER = '_other'
/** agy 用英文在选项前面标出它推荐的一项 */
const PICK = /^\(recommended\)\s*|\s*\(recommended\)$/i

/** 需要用户答复的请求，以及各种选择对应的答复内容。不认识的请求返回空 */
export interface Asked {
  request: Request
  decide?: (d: Decision) => unknown
  answer?: (a: Record<string, string>) => unknown
  /** 停止执行时，还没有处理的请求要这样答复 */
  cancel: unknown
}
export function toRequest(method: string, p: Any, id: string, root: string): Asked | undefined {
  if (method === 'session/request_permission') {
    const call = p.toolCall ?? {}
    const options: Any[] = p.options ?? []
    const of = (...kinds: string[]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean)
    const always = of('allow_always')
    const a = describe(call, root)
    const kind = a?.kind === 'run' ? 'command' : a?.kind === 'edit' ? 'file' : a?.kind === 'web' || a?.kind === 'read' || a?.kind === 'search' ? 'access' : 'other'
    const args = call.rawInput ?? {}
    const what = kind === 'command' ? first(args, 'CommandLine', 'Command', 'command') || call.title : kind === 'access' ? a!.now : kind === 'file' ? a!.names.join('\n') : `使用 ${a?.target || call.title || '工具'}`
    const note = (call.content ?? []).map((c: Any) => (c.type === 'content' && c.content?.type === 'text' ? c.content.text : '')).join('\n').trim()
    const choose = (o?: Any) => ({ outcome: o ? { outcome: 'selected', optionId: o.optionId } : { outcome: 'cancelled' } })
    return {
      request: { id, kind, what: cut(String(what ?? '').trim(), 2000) || undefined, why: note ? cut(note, 600) : undefined, cwd: first(args, 'Cwd', 'cwd') || undefined, always: always ? String(always.name) : undefined },
      decide: (d) => choose(d === 'deny' ? of('reject_once', 'reject_always') : d === 'always' ? (always ?? of('allow_once')) : of('allow_once', 'allow_always')),
      cancel: choose()
    }
  }
  if (method === 'elicitation/create') {
    const all = fits(p.requestedSchema)
    const cancel = { action: 'cancel' }
    // 「其他」是单独的字段，合并到它对应的问题里
    const fields = all.filter(([k]) => !(k.endsWith(OTHER) && all.some(([q]) => q + OTHER === k)))
    if (!fields.length)
      return {
        request: { id, kind: 'other', what: cut([p.message ?? '请求确认', p.url].filter(Boolean).join('\n'), 1000) },
        decide: (d) => ({ action: d === 'deny' ? 'decline' : 'accept', content: d === 'deny' ? undefined : {} }),
        cancel
      }
    const questions: Question[] = fields.map(([key, f]) => ({
      id: key, title: '', text: [f.title ?? key, f.description].filter(Boolean).join('\n'),
      options: choices(f).map((o) => ({ name: o.name.replace(PICK, ''), note: PICK.test(o.name) ? '推荐' : undefined }))
    }))
    // 「agy 有一个问题」这类固定说明没有信息量
    const why = /^The agent has (a|\d+) questions?\.?$/i.test(String(p.message ?? '')) ? undefined : cut(String(p.message ?? ''), 600) || undefined
    return {
      request: { id, kind: 'question', why, questions },
      answer: (a) => ({
        action: 'accept',
        content: Object.fromEntries(
          fields.flatMap(([key, f]): [string, unknown][] => {
            const v = a[key]?.trim()
            if (!v) return []
            const hit = choices(f).find((o) => o.name === v || o.name.replace(PICK, '') === v)
            if (hit) return [[key, f.type === 'array' ? [hit.value] : hit.value]]
            if (all.some(([k]) => k === key + OTHER)) return [[key + OTHER, v]]
            return [[key, /number|integer/.test(f.type) ? Number(v) : f.type === 'array' ? [v] : v]]
          })
        )
      }),
      decide: () => ({ action: 'decline' }),
      cancel
    }
  }
  return undefined
}
/** 列表和通知里用的一句话 */
export function askText(r: Request) {
  const what = cut(oneLine(r.what ?? ''), 300)
  if (r.kind === 'command') return `想运行 ${what}`
  if (r.kind === 'file') return what ? `想修改 ${what}` : '想修改文件'
  if (r.kind === 'access') return `想${what}`
  if (r.kind === 'question') return r.questions?.map((q) => q.text).filter(Boolean).join('\n') || r.why || '有问题需要你回答'
  return what ? (what.startsWith('使用') ? '想' + what : what) : '有一项请求需要你确认'
}

/* ---------- 错误 ---------- */
export const SIGN_IN = '还没有登录 agy，任务无法执行。'
export const signedOut = (e: Any) => e?.code === -32000 || /sign in|log ?in|unauthenticated|auth.*(required|expired)/i.test(String(e?.message ?? ''))
const WHY: [RegExp, string][] = [
  [/quota|usage limit|RESOURCE_EXHAUSTED|credits?\b/i, '当前账号的额度已经用完，恢复后可以继续会话。'],
  [/rate.?limit|too many requests|\b429\b/i, '请求过于频繁，请稍后继续会话。'],
  [/overloaded|UNAVAILABLE|high demand|\b50[234]\b/i, '服务繁忙，请稍后继续会话。'],
  [/model\b.*(not (found|supported|available)|no access|does not exist)/i, '当前账号用不了这个模型，请编辑任务换一个模型，再重新执行。'],
  [/context.*(length|window|too long)|too many tokens/i, '会话内容太长，超出了模型能处理的范围，请重新执行。'],
  [/(not|isn't) (supported|available) in your (country|region|location)/i, '当前网络所在的地区不能使用 agy，请检查网络设置。'],
  [/network|connection|ECONN|timed? ?out|dial tcp|no such host|proxy/i, '连接不上服务，请检查网络后继续会话。']
]
export function explain(e: Any): string {
  const raw = cut(String(e?.message ?? '').trim(), 400)
  const why = signedOut(e) ? '登录已经失效，请在终端运行 agy 重新登录。' : (WHY.find(([re]) => re.test(raw))?.[1] ?? '')
  return [why, raw].filter(Boolean).join('\n') || 'agy 没有说明失败原因。'
}
/** 没有报错，但也不是正常说完 */
export const STOPS: Record<string, string> = {
  max_tokens: '这一轮的输出太长，被 agy 截断了。可以让它继续。',
  max_turn_requests: 'agy 连续工作的步数到了上限，先停了下来。可以让它继续。',
  refusal: 'agy 拒绝继续这项任务。可以换一种说法，或者编辑任务后重新执行。'
}
