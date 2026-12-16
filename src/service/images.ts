// 任务图片。原图存成文件，执行时随任务说明一起发给 agy；缩略图由界面生成后一起上传
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const NAME = /^[a-z0-9]+-[a-z0-9]+\.(png|jpg|gif|webp)$/
const TYPE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
const THUMB = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/
const MAX_PARTS = 80
/** 每次返回的原图大小。须是 3 的倍数，分段编码后才能直接拼接 */
const PART = 192 * 1024
/** 没有任务引用的图片保留一天，可能还在未提交的表单里 */
const KEEP = 864e5

/** 各段 data 依次拼接后，第一行是缩略图，其余是原图的 base64 */
export interface ImagePart { key: string; i: number; n: number; data: string; type: string }
const invalid = (m: string) => Object.assign(new Error(m), { code: 'invalid_params' })

export class Images {
  private uploads = new Map<string, { at: number; parts: string[] }>()
  private dir: string
  constructor(dir: string) {
    this.dir = dir
  }
  static valid = (id: unknown): id is string => typeof id === 'string' && NAME.test(id)
  file(id: string) {
    if (!Images.valid(id)) throw invalid('图片编号不正确')
    return path.join(this.dir, id)
  }

  /** 单条请求有大小上限，图片分段上传。收到最后一段时返回编号 */
  async put(p: ImagePart): Promise<string | null> {
    const now = Date.now()
    for (const [k, u] of this.uploads) if (now - u.at > 12e4) this.uploads.delete(k)
    const ext = Object.keys(TYPE).find((k) => TYPE[k] === p.type)
    if (!ext || !(p.n > 0 && p.n <= MAX_PARTS) || !(p.i >= 0 && p.i < p.n) || typeof p.data !== 'string') throw invalid('不支持这种图片')
    const u = this.uploads.get(p.key) ?? { at: now, parts: [] }
    if (p.i !== u.parts.length) throw invalid('图片上传中断，请重新添加')
    u.at = now
    u.parts.push(p.data)
    this.uploads.set(p.key, u)
    if (u.parts.length < p.n) return null
    this.uploads.delete(p.key)
    const all = u.parts.join('')
    const at = all.indexOf('\n')
    const thumb = all.slice(0, Math.max(0, at))
    if (!THUMB.test(thumb)) throw invalid('不支持这种图片')
    const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10) || '0'}.${ext}`
    await mkdir(this.dir, { recursive: true })
    await writeFile(this.file(id), Buffer.from(all.slice(at + 1), 'base64'))
    await writeFile(this.file(id) + '.thumb', thumb)
    return id
  }
  /** 文件已经丢失时返回空 */
  thumb(id: string) {
    return readFile(this.file(id) + '.thumb', 'utf8').catch(() => null)
  }
  async read(id: string, i: number) {
    const b = await readFile(this.file(id)).catch(() => null)
    if (!b) return null
    return { n: Math.max(1, Math.ceil(b.length / PART)), type: TYPE[id.split('.')[1]!], data: b.subarray(i * PART, (i + 1) * PART).toString('base64') }
  }
  /** 随任务说明发给 agy 的原图 */
  async load(id: string) {
    const b = await readFile(this.file(id)).catch(() => null)
    return b && { mimeType: TYPE[id.split('.')[1]!]!, data: b.toString('base64') }
  }
  /** 删除没有被引用的图片。only 只检查指定的几张，不看存放时间 */
  async clean(used: Set<string>, only?: string[]) {
    const ids = only ?? (await readdir(this.dir).catch(() => [])).filter(Images.valid)
    for (const id of ids) {
      if (used.has(id)) continue
      const f = this.file(id)
      if (!only) {
        const at = (await stat(f).catch(() => null))?.mtimeMs
        if (!at || Date.now() - at < KEEP) continue
      }
      await rm(f, { force: true })
      await rm(f + '.thumb', { force: true })
    }
  }
}
