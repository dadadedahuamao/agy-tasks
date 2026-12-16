// 测试用的 agy：按真实的消息格式应答，任务说明里的文字决定会发生什么
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const MODELS = { 'm-fast': ['low', 'high'], 'm-deep': ['low', 'medium', 'high'], 'm-plain': [], 'gemini-orch': [], 'other': ['low'] }
const NAMES = { 'gemini-orch': 'Orchestrator (Fast)', other: 'Other 5' }
const text = (t) => ({ type: 'text', text: t })
const bad = (message, code = -32603) => Object.assign(new Error(message), { code })

/** 所有会话。state 指定文件时，多个进程共用 */
export class World {
  constructor(root, state) {
    Object.assign(this, { root, state, threads: new Map(), open: new Map(), log: [], account: true, fail: {}, n: 0, slow: 8 })
    if (state && existsSync(state)) this.threads = new Map(JSON.parse(readFileSync(state, 'utf8')))
  }
  save() {
    if (this.state) writeFileSync(this.state, JSON.stringify([...this.threads]))
  }
}
export class Conn {
  constructor(world, out = () => {}, full = false) {
    Object.assign(this, { world, out, full, waits: new Map(), n: 0, live: new Map(), ended: false })
  }
  update(sessionId, update) {
    if (!this.ended) this.out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } })
  }
  ask(method, params) {
    const id = String(++this.n)
    this.out({ jsonrpc: '2.0', method, params, id })
    return new Promise((ok) => this.waits.set(id, ok))
  }
  reply(id, result) {
    this.waits.get(String(id))?.(result)
    this.waits.delete(String(id))
  }
  config(t) {
    const levels = MODELS[t.model]
    return [
      { id: 'model', currentValue: t.model, options: Object.keys(MODELS).map((value) => ({ value, name: NAMES[value] ?? 'Gemini ' + value })) },
      ...(levels.length ? [{ id: 'thought_level', currentValue: levels.includes(t.effort) ? t.effort : levels.at(-1), options: levels.map((value) => ({ value, name: value })) }] : [])
    ]
  }
  info(t) {
    return { sessionId: t.id, modes: { currentModeId: 'default', availableModes: ['default', 'accept-edits', 'plan', ...(this.world.auto ? ['auto'] : [])].map((id) => ({ id })) }, configOptions: this.config(t) }
  }
  take(t) {
    this.world.open.set(t.id, (this.world.open.get(t.id) ?? new Set()).add(this))
  }
  need(id) {
    const t = this.world.threads.get(id)
    if (!t) throw bad(`Failed to read session ${id}; retry, or load it with session/load`)
    return t
  }
  async call(method, p = {}) {
    const w = this.world
    w.log.push([method, structuredClone(p)])
    if (w.fail[method]) throw bad(w.fail[method])
    if (method === 'initialize') return { protocolVersion: 1, agentCapabilities: { loadSession: true } }
    if (method === 'session/list') return { sessions: [...w.threads.values()].map((t) => ({ sessionId: t.id, cwd: t.cwd.replace(/\\/g, '/').replace(/^(?=[A-Z]:)/i, '/'), updatedAt: new Date(t.at).toISOString() })) }
    if (!w.account) throw bad('Please sign in with "agy" or run "agy acp --login"', -32000)
    if (method === 'session/new') {
      const t = { id: `s${process.pid}-${++w.n}-${Date.now().toString(36)}`, cwd: p.cwd, model: w.model ?? 'm-fast', effort: 'high', mode: 'default', full: this.full, turns: [], at: Date.now() }
      w.threads.set(t.id, t)
      this.take(t)
      w.save()
      return this.info(t)
    }
    const t = this.need(p.sessionId)
    if (method === 'session/resume') return this.take(t), this.info(t)
    if (method === 'session/load') {
      for (const turn of t.turns) {
        for (const u of turn.said) this.update(t.id, { sessionUpdate: 'user_message_chunk', content: text(u) })
        for (const u of turn.out) this.update(t.id, u)
      }
      return this.info(t)
    }
    if (method === 'session/set_mode') {
      if (p.modeId === 'auto' && !w.auto) throw bad('Auto mode is not available', -32602)
      t.mode = p.modeId
      return {}
    }
    if (method === 'session/set_config_option') {
      if (p.configId === 'model') {
        if (!MODELS[p.value]) throw bad('unknown model', -32602)
        t.model = p.value
      } else if (!MODELS[t.model].includes(p.value)) throw bad('unknown level', -32602)
      else t.effort = p.value
      return { configOptions: this.config(t) }
    }
    if (method === 'session/prompt') return this.prompt(t, p.prompt)
    throw bad('Method not found', -32601)
  }
  /** 一轮进行中再发消息，之前的请求立刻返回，由新的请求等到结束 */
  prompt(t, prompt) {
    const said = prompt[0].text
    const live = this.live.get(t.id)
    if (live) {
      live.done({ stopReason: 'end_turn' })
      live.extra.push(said)
      return new Promise((ok, no) => Object.assign(live, { done: ok, failed: no }))
    }
    return new Promise((ok, no) => {
      const now = { done: ok, failed: no, extra: [], cancelled: false, turn: { said: [said], out: [] } }
      this.live.set(t.id, now)
      t.turns.push(now.turn)
      const finish = (stopReason, error) => {
        this.live.delete(t.id)
        t.at = Date.now()
        this.world.save()
        error ? now.failed(error) : now.done({ stopReason, usage: {} })
      }
      this.play(t, now, said).then((r) => finish(now.cancelled ? 'cancelled' : (r ?? 'end_turn')), (e) => finish('', e))
    })
  }
  cancel(id) {
    const live = this.live.get(id)
    if (live) live.cancelled = true
  }
  async play(t, now, said) {
    const w = this.world
    const pause = () => new Promise((r) => setTimeout(r, w.slow))
    const emit = (u) => {
      now.turn.out.push(u)
      this.update(t.id, u)
    }
    const uri = (f) => '/' + path.join(t.cwd, f).replace(/\\/g, '/').replace(/^\//, '')
    let n = 0
    const tool = async (name, kind, args, more = {}, gate) => {
      const base = { toolCallId: `c${t.turns.length}-${++n}`, name, kind, title: args.CommandLine ?? args.Path ?? 'Run ' + name, rawInput: args, args, ...more }
      emit({ sessionUpdate: 'tool_call', status: 'in_progress', ...base })
      if (gate) {
        const r = await this.ask('session/request_permission', { sessionId: t.id, toolCall: { sessionUpdate: 'tool_call', status: 'pending', ...base }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, ...(gate.always ? [{ optionId: 'always', name: gate.always, kind: 'allow_always' }] : []), { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] })
        now.turn.decision = r.outcome.optionId ?? r.outcome.outcome
        if (now.turn.decision === 'cancelled') now.cancelled = true
        if (['deny', 'cancelled'].includes(now.turn.decision)) return emit({ sessionUpdate: 'tool_call_update', status: 'failed', ...base }), false
      }
      await pause()
      emit({ sessionUpdate: 'tool_call_update', status: 'completed', ...base })
      return true
    }
    const speak = async (s, id = `m${t.turns.length}-${++n}`) => {
      for (let i = 0; i < s.length; i += 7) emit({ sessionUpdate: 'agent_message_chunk', content: text(s.slice(i, i + 7)), messageId: id })
      await pause()
    }
    await pause()
    if (/额度用完/.test(said)) throw bad('RESOURCE_EXHAUSTED: quota exceeded')
    if (/说得太长/.test(said)) return await speak('写到一半'), 'max_tokens'
    const src = { locations: [{ path: uri('src/a.ts') }] }
    if (/慢慢做/.test(said))
      for (let i = 0; i < 2000 && !now.cancelled && !now.extra.length; i++) {
        await tool('run_command', 'execute', { CommandLine: 'step ' + i })
        await new Promise((r) => setTimeout(r, 20))
      }
    if (now.cancelled) return
    if (now.extra.length) {
      for (const x of now.extra) emit({ sessionUpdate: 'user_message_chunk', content: text(x) })
    }
    if (/需要授权/.test(said) && !(await tool('run_command', 'execute', { CommandLine: 'pnpm add lru-cache', toolSummary: 'x' }, {}, { always: "Always allow 'pnpm add'" }))) return
    if (/需要回答/.test(said)) {
      const r = await this.ask('elicitation/create', { sessionId: t.id, mode: 'form', message: 'The agent has a question.', requestedSchema: { type: 'object', properties: { q1: { type: 'string', title: '用哪个数据库？', oneOf: [{ const: '1', title: '(Recommended) PostgreSQL' }, { const: '2', title: 'MySQL' }] }, q1_other: { type: 'string', title: 'Other' } } } })
      now.turn.answer = r
      if (r.action === 'cancel') return void (now.cancelled = true)
    }
    if (/还要确认/.test(said)) return speak('方案写好了。\n\n是否按这个方案继续？')
    if (/只做一半/.test(said)) return speak('第一步已经做完，接下来是第二步。')
    if (/打个招呼/.test(said)) return speak('你好。')
    await tool('read_file', 'read', { Path: 'src/a.ts' }, src)
    await tool('edit_file', 'edit', { Path: 'src/a.ts' }, src)
    await speak(`已经改好 [a.ts](${pathToFileURL(path.join(t.cwd, 'src/a.ts')).href})，测试通过。\n\n任务已完成`)
  }
  end() {
    this.ended = true
    for (const set of this.world.open.values()) set.delete(this)
    for (const l of this.live.values()) l.cancelled = true
  }
}
/** 在同一个进程里使用，代替启动程序 */
export const connectTo = (world) => async (cwd, full = false) => {
  const heard = []
  const gone = []
  const c = new Conn(world, (m) => heard.forEach((fn) => fn(m)), full)
  c.crash = (why) => (c.end(), gone.forEach((fn) => fn(why)))
  world.conns = [...(world.conns ?? []), c]
  return {
    call: async (m, p) => structuredClone(await c.call(m, p)),
    tell: (m, p) => (world.log.push([m, p]), m === 'session/cancel' && c.cancel(p.sessionId)),
    listen: (fn) => heard.push(fn),
    answer: (id, r) => c.reply(id, r),
    refuse: (id) => c.reply(id, {}),
    lost: (fn) => gone.push(fn),
    close: async () => c.end()
  }
}

// 作为程序启动：agy.mjs acp
if (process.argv[2] === 'acp') {
  const state = process.env.FAKE_STATE
  mkdirSync(path.dirname(state), { recursive: true })
  const c = new Conn(new World(process.env.FAKE_ROOT, state), (m) => process.stdout.write(JSON.stringify(m) + '\n'), process.argv.includes('--dangerously-skip-permissions'))
  let buf = ''
  process.stdin.setEncoding('utf8').on('data', (d) => {
    const l = (buf += d).split('\n')
    buf = l.pop()
    for (const x of l) {
      const m = JSON.parse(x)
      if (!m.method) c.reply(m.id, m.result)
      else if (m.id === undefined) c.cancel(m.params.sessionId)
      else c.call(m.method, m.params).then((result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n'), (e) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: e.code ?? -32603, message: e.message } }) + '\n'))
    }
  })
  process.stdin.on('end', () => process.exit(0))
} else if (process.argv[2] === 'conversations') process.stdout.write('')
