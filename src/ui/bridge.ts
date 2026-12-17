// 页面与后台之间的连接。客户端左侧栏的看板由插件页面提供，可以跳转到会话；
// 嵌在会话旁边时经由插件工具访问，在浏览器里直接请求本机后台
import { READS } from '../shared/methods.ts'
import type { Change, Changes } from '../shared/types.ts'
import type { Api } from './env.ts'

type Json = Record<string, any>
type Call = (method: string, params?: unknown) => Promise<any>
/** 有任务在执行时刷新得勤一些 */
const FAST = 1000
const SLOW = 2500
/** 网页切到后台后仍要更新标题里的待处理数量 */
const HIDDEN = 15e3

function rpc(onNotice: (method: string, params: Json) => void) {
  const waits = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>()
  let id = 0
  const post = (o: Json) => parent.postMessage({ jsonrpc: '2.0', ...o }, '*')
  addEventListener('message', (e) => {
    const m = e.data as Json
    if (e.source !== parent || m?.jsonrpc !== '2.0') return
    if (m.method) {
      // 客户端发来的请求只需要确认收到
      if (m.id !== undefined) post({ id: m.id, result: {} })
      return onNotice(m.method, m.params ?? {})
    }
    const w = waits.get(m.id)
    waits.delete(m.id)
    if (m.error) w?.no(Object.assign(new Error(m.error.message ?? '操作没有成功'), { rpc: m.error.code }))
    else w?.ok(m.result)
  })
  return {
    tell: (method: string, params: Json = {}) => post({ method, params }),
    ask: (method: string, params: Json = {}, timeout = 18e4) =>
      new Promise<any>((ok, no) => {
        const n = ++id
        waits.set(n, { ok, no })
        setTimeout(() => waits.delete(n) && no(Object.assign(new Error('操作超时'), { code: 'timeout' })), timeout)
        post({ id: n, method, params })
      })
  }
}
const failure = (e: { message: string; code?: string }) => Object.assign(new Error(e.message), { code: e.code })

/** 跟随客户端的明暗主题 */
const dress = (c: Json) => c.theme && document.documentElement.classList.toggle('dark', c.theme === 'dark')

async function inside(version: string, emit: (event: string, v: unknown) => void) {
  const host = rpc((method, params) => {
    if (method === 'ui/notifications/host-context-changed') dress(params)
    // 在会话里打开时带着当前项目，先只看它
    if (method === 'ui/notifications/tool-result' && params.structuredContent?.project) emit('focus', params.structuredContent.project)
  })
  const hello = await host.ask('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'agy-tasks', title: '任务看板', version }, appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] } }, 15e3)
  dress(hello.hostContext ?? {})
  host.tell('ui/notifications/initialized')
  const call: Call = async (method, params = {}) => {
    const r = await host.ask('tools/call', { name: READS.has(method) ? 'board_read' : 'board_call', arguments: { method, params } })
    const s = r.structuredContent as { value?: any; error?: { message: string; code?: string } } | undefined
    if (s?.error) throw failure(s.error)
    if (r.isError || !s) throw failure({ message: r.content?.[0]?.text ?? '任务看板的后台没有响应', code: 'unavailable' })
    return s.value
  }
  // 整页打开时没有会话，也就没有发消息的能力
  const where = hello.hostCapabilities?.message ? 'side' : 'page'
  /** 在客户端旁边打开文件。整页时旁边没有位置，返回 false */
  const show = (uri: string) => host.ask('com.google.antigravity/toggle-aux-pane', { tabType: 'fileView', uri }, 5000).then((r) => !r?.isError, () => false)
  const openLink = (url: string) => host.ask('ui/open-link', { url }, 4000).then((r) => !r?.isError, () => false)
  return { call, where, show, openLink }
}
/** 客户端打开左侧栏的看板时，在地址里带上口令 */
const pass = () => ((window as Json).__ANTIGRAVITY_SIDECAR_CONFIG__?.token as string | undefined) ?? new URLSearchParams(location.search).get('token') ?? ''
/** 客户端左侧栏里的看板，由插件页面程序转发请求 */
function sidebar(token: string) {
  const post = (path: string, body?: unknown) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sidecar-token': token }, body: JSON.stringify(body ?? {}) })
  addEventListener('message', (e) => {
    if (e.source !== parent || e.data?.type !== 'theme-change') return
    const { themeType, cssVariables } = (e.data.payload ?? {}) as Json
    dress({ theme: /dark|black/i.test(String(themeType)) || isDark(cssVariables?.['--background']) ? 'dark' : 'light' })
  })
  // 一直保持一个请求，让后台知道页面开着，可以从这里跳转到会话
  void (async () => {
    for (;;) {
      const ok = await post('/hold').then((r) => r.ok, () => false)
      if (!ok) await new Promise((r) => setTimeout(r, 3000))
    }
  })()
  return {
    where: 'page',
    show: async () => false,
    call: (async (method, params = {}) => {
      const r = await post('/call', { method, params }).catch(() => null)
      if (!r?.ok) throw failure({ message: '任务看板的后台没有响应', code: 'unavailable' })
      const m = await r.json()
      if (m.error) throw failure(m.error)
      return m.value
    }) as Call,
    openLink: async (url: string) => {
      parent.postMessage({ type: 'open-external', payload: { url } }, '*')
      return true
    },
    /** 让客户端整页切换到左侧栏里的会话 */
    jump: (conversationId: string) => parent.postMessage({ type: 'toggle-conversation', payload: { conversationId } }, '*')
  }
}
/** 客户端给出的背景色是不是深色 */
function isDark(color: unknown) {
  const m = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(String(color ?? '').trim())
  return !!m && m.slice(1, 4).reduce((n, x) => n + parseInt(x, 16), 0) < 384
}
const outside = (): { openLink?: Api['openLink']; call: Call; where: string; show: (uri: string) => Promise<boolean> } => ({
  where: 'web',
  show: async () => false,
  call: async (method, params = {}) => {
    const r = await fetch('/call', { method: 'POST', keepalive: method === 'ui.save', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) }).catch(() => null)
    if (!r?.ok) throw failure({ message: r?.status === 403 ? '这个网页已经失效，请在 agy 里重新运行 /agy-tasks' : '任务看板的后台没有响应', code: 'unavailable' })
    const m = await r.json()
    if (m.error) throw failure(m.error)
    return m.value
  }
})

export async function open(version: string): Promise<Api> {
  const heard = new Map<string, Set<(v: any) => void>>()
  /** 页面还没有准备好时收到的内容，等有人监听再补发 */
  const early = new Map<string, unknown>()
  const emit = (event: string, v: unknown) => {
    const set = heard.get(event)
    if (set?.size) set.forEach((fn) => fn(v))
    else if (event === 'focus') early.set(event, v)
  }
  const embedded = parent !== window
  const token = embedded ? pass() : ''
  const bar = token ? sidebar(token) : undefined
  const { call, where, show, openLink } = bar ?? (embedded ? await inside(version, emit) : outside())

  /* 定时取回变化。页面隐藏时停下，重新显示时立刻补上 */
  let seq = 0
  let timer = 0
  let running = new Set<string>()
  let polling = false
  const hidden = () => document.visibilityState === 'hidden'
  const note = ([event, v]: Change) => {
    if (event === 'task') running[v.status === 'running' ? 'add' : 'delete'](v.id)
    else if (event === 'removed') running.delete(v.id)
  }
  const later = (ms = running.size ? FAST : SLOW) => {
    clearTimeout(timer)
    timer = window.setTimeout(poll, !embedded && hidden() ? HIDDEN : ms)
  }
  const poll = async () => {
    if (!seq || polling || (embedded && hidden())) return
    polling = true
    try {
      const r: Changes = await call('events', { since: seq })
      seq = r.seq
      if (r.reset) emit('reset', null)
      for (const c of r.list) {
        note(c)
        // 从会话旁边或浏览器里的看板打开会话时，由左侧栏的看板跳转。间隔太久的不再处理
        if (c[0] === 'jump') {
          if (bar && Date.now() - c[1].at < 15e3) bar.jump(c[1].conversation)
          continue
        }
        emit(c[0], c[1])
      }
      later()
    } catch {
      later(4000)
    } finally {
      polling = false
    }
  }
  document.addEventListener('visibilitychange', () => {
    if (hidden()) return
    clearTimeout(timer)
    void poll()
  })

  return {
    embedded,
    openLink,
    async request(name, input) {
      if (name === 'file.open') {
        const { uri } = await call(name, input)
        if (!(await show(uri))) await call(name, { ...(input as object), direct: true })
        return
      }
      if (name === 'task.open' || name === 'prompt.start') {
        const r = await call(name, { ...(input as object), embedded, direct: !!bar })
        if (bar && r?.conversation) bar.jump(r.conversation)
        else later(FAST)
        return r
      }
      const r = await call(name, ['snapshot', 'ui.save', 'task.save'].includes(name) ? { ...(input as object), where } : input)
      if (name === 'snapshot') {
        seq = r.seq
        running = new Set(r.tasks.filter((t: { status: string }) => t.status === 'running').map((t: { id: string }) => t.id))
        later()
      } else if (!READS.has(name) && name !== 'ui.save') later(FAST)
      return r
    },
    on(event, fn) {
      const set = heard.get(event) ?? new Set()
      heard.set(event, set.add(fn))
      if (early.has(event)) {
        fn(early.get(event))
        early.delete(event)
      }
      return () => void set.delete(fn)
    }
  }
}
