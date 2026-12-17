export const DAY = 864e5
export const pad = (n: number) => String(n).padStart(2, '0')
export const code = (t: { no: number }) => 'AGY-' + String(t.no).padStart(3, '0')
export const dayKey = (ms: number) => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
export const keyDay = (k: string) => {
  const [y, m, d] = k.split('-').map(Number) as [number, number, number]
  return new Date(y, m - 1, d).getTime()
}
export const addDays = (k: string, n: number) => {
  const d = new Date(keyDay(k))
  d.setDate(d.getDate() + n)
  return dayKey(d.getTime())
}
export const monday = (k: string) => addDays(k, -((new Date(keyDay(k)).getDay() + 6) % 7))
export const md = (k: string) => `${+k.slice(5, 7)} 月 ${+k.slice(8)} 日`
/** 同月只写一次月份：1 月 13 日至 16 日 */
export const range = (a: string, b = a) =>
  a === b ? md(a) : a.slice(0, 7) === b.slice(0, 7) ? `${md(a)}至 ${+b.slice(8)} 日` : `${md(a)}至 ${md(b)}`
export const hm = (ms: number) => {
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  return (h ? h + ':' + pad(Math.floor(s / 60) % 60) : Math.floor(s / 60)) + ':' + pad(s % 60)
}
export const span = (ms: number) => {
  const m = Math.round(ms / 6e4)
  return m < 1 ? '不到 1 分钟' : m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`
}
export const ago = (ms: number, now: number) => {
  const d = now - ms
  if (d < 6e4) return '刚刚'
  if (d < 36e5) return `${Math.floor(d / 6e4)} 分钟前`
  const k = dayKey(ms)
  const t = dayKey(now)
  if (k === t) return `今天 ${hm(ms)}`
  if (k === addDays(t, -1)) return `昨天 ${hm(ms)}`
  return `${md(k)} ${hm(ms)}`
}

/** 最近 12 分钟每分钟的工具调用次数，最右是当前分钟 */
export const spark = (calls: [number, number][], now: number) => {
  const m = Math.floor(now / 6e4)
  const by = new Map(calls)
  return Array.from({ length: 12 }, (_, i) => by.get(m - 11 + i) ?? 0)
}
/** 去掉常见的 Markdown 标记，用于简短展示 */
export const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^(#+|[-*+])\s+/gm, '').replace(/\*\*|`/g, '')

/** 最近创建过任务的项目，新的在前 */
export const recentProjects = (tasks: { projectId: string; createdAt: number }[]) => [
  ...new Set([...tasks].sort((a, b) => b.createdAt - a.createdAt).map((t) => t.projectId))
]
/** 按名称和文件夹名查找，依次为名称开头、名称包含、文件夹名包含 */
export const findProjects = <T extends { name: string; dir?: string }>(list: T[], q: string) => {
  const k = q.trim().toLowerCase()
  const rank = (p: T) => {
    const i = p.name.toLowerCase().indexOf(k)
    return i === 0 ? 0 : i > 0 ? 1 : p.dir?.toLowerCase().includes(k) ? 2 : 3
  }
  return [0, 1, 2].flatMap((n) => list.filter((p) => rank(p) === n))
}
