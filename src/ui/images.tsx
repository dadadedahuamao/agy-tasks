// 任务图片：读取剪贴板、压缩上传、缩略图和大图预览
import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon, Portal, useSurface } from './base.tsx'
import type { Api } from './env.ts'

/** 描述和每条验收标准最多放几张 */
export const PIC_MAX = { desc: 9, check: 4 }
/** agy 读图时也会缩小，再大没有意义 */
const MAX_SIDE = 2000
const MAX_BYTES = 1e6
const THUMB_SIDE = 240
/** 分段上传，避免单次请求过大 */
const PART = 256e3

let api: Api
export const bindImages = (a: Api) => (api = a)
const thumbs = new Map<string, string>()
const fulls = new Map<string, string>()

/** 请求过于频繁时按提示等待后重试 */
async function ask<T>(name: string, input: unknown): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await api.request(name, input)
    } catch (e) {
      const { code, retryAfterMs } = (e ?? {}) as { code?: string; retryAfterMs?: number }
      if (code !== 'rate_limited' || i >= 20) throw e
      await new Promise((r) => setTimeout(r, Math.max(50, retryAfterMs ?? 300)))
    }
  }
}

/** 剪贴板里有文字时优先粘贴文字，例如从表格复制的内容会同时带一张截图 */
export const pasted = (e: ClipboardEvent) => {
  const d = e.clipboardData
  if (!d || d.getData('text/plain')) return []
  const files = [...d.files].filter((f) => f.type.startsWith('image/'))
  if (files.length) e.preventDefault()
  return files
}

const draw = (src: ImageBitmap, side: number, fill?: string) => {
  const k = Math.min(1, side / Math.max(src.width, src.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(src.width * k))
  c.height = Math.max(1, Math.round(src.height * k))
  const x = c.getContext('2d')!
  if (fill) {
    x.fillStyle = fill
    x.fillRect(0, 0, c.width, c.height)
  }
  x.imageSmoothingQuality = 'high'
  x.drawImage(src, 0, 0, c.width, c.height)
  return c
}
const encode = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('图片转换失败'))), type, q))
const base64 = (b: Blob) =>
  new Promise<string>((ok, no) => {
    const r = new FileReader()
    r.onload = () => ok((r.result as string).split(',')[1] ?? '')
    r.onerror = () => no(r.error)
    r.readAsDataURL(b)
  })

/** 上传图片并返回编号，建单截图优先保留小字细节且不占用任务展示缓存 */
export async function upload(file: Blob, forPrompt = false): Promise<string> {
  const img = await createImageBitmap(file)
  let out = file
  const fits = forPrompt ? file.size <= 3 * MAX_BYTES : Math.max(img.width, img.height) <= MAX_SIDE && file.size <= MAX_BYTES
  if (!fits || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) {
    // 照片存成 PNG 又大又慢，按原图大小估算，明显放不下时直接用 JPEG
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height))
    if (file.size * k * k < 3 * MAX_BYTES) out = await encode(draw(img, MAX_SIDE), 'image/png')
    for (const q of [0.9, 0.75, 0.55]) if (out === file || out.size > MAX_BYTES) out = await encode(draw(img, MAX_SIDE, '#fff'), 'image/jpeg', q)
  }
  const thumb = draw(img, THUMB_SIDE).toDataURL('image/webp', 0.85)
  img.close()
  const data = await base64(out)
  const key = Math.random().toString(36).slice(2)
  const all = thumb + '\n' + data
  const n = Math.ceil(all.length / PART)
  let id: string | null = null
  for (let i = 0; i < n; i++) id = await ask('image.put', { key, i, n, data: all.slice(i * PART, (i + 1) * PART), type: out.type })
  if (!id) throw new Error('图片上传未完成，请重新添加')
  if (!forPrompt) {
    thumbs.set(id, thumb)
    fulls.set(id, `data:${out.type};base64,${data}`)
  }
  return id
}

/** 图片文件已经丢失时为空字符串 */
function useThumb(id: string) {
  const [, paint] = useState(0)
  useEffect(() => {
    let live = true
    if (!thumbs.has(id))
      void ask<string | null>('image.thumb', { id }).then(
        (t) => {
          thumbs.set(id, t ?? '')
          if (live) paint((n) => n + 1)
        },
        () => {}
      )
    return () => void (live = false)
  }, [id])
  return thumbs.get(id)
}
/** 先显示放大的缩略图，原图取回后替换 */
function useFull(id: string) {
  const [, paint] = useState(0)
  useEffect(() => {
    let live = true
    const load = async () => {
      const parts: string[] = []
      for (let i = 0, n = 1; live && i < n; i++) {
        const p = await ask<{ n: number; type: string; data: string } | null>('image.read', { id, i })
        if (!p) return
        n = p.n
        parts.push(p.data)
        if (parts.length === n) fulls.set(id, `data:${p.type};base64,${parts.join('')}`)
      }
      if (live) paint((n) => n + 1)
    }
    if (!fulls.has(id)) load().catch(() => {})
    return () => void (live = false)
  }, [id])
  return fulls.get(id)
}

function Viewer({ list, at, onClose }: { list: string[]; at: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useSurface(ref, onClose)
  const [i, set] = useState(at)
  const id = list[i]!
  const thumb = useThumb(id)
  const full = useFull(id)
  const go = (n: number) => set((i + n + list.length) % list.length)
  const many = list.length > 1
  return (
    <div
      class="layer viewer"
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="查看图片"
      onClick={(e) => {
        // 经 Portal 渲染，点击仍会沿组件树冒泡到外层的标签
        e.stopPropagation()
        e.preventDefault()
      }}
      onKeyDown={(e) => {
        if (many && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) go(e.key === 'ArrowLeft' ? -1 : 1)
      }}
    >
      <div class="scrim" onClick={onClose} />
      {thumb === '' ? <p class="dim">图片文件已经不存在</p> : <img class={full ? '' : 'wait'} src={full ?? thumb} alt={`图片 ${i + 1}`} />}
      <button type="button" class="ib v-x" aria-label="关闭" onClick={onClose}>
        <Icon n="x" />
      </button>
      {many && (
        <div class="v-nav">
          <button type="button" class="ib" aria-label="上一张" onClick={() => go(-1)}>
            <Icon n="chevron-left" />
          </button>
          <span class="num">
            {i + 1} / {list.length}
          </span>
          <button type="button" class="ib" aria-label="下一张" onClick={() => go(1)}>
            <Icon n="chevron-right" />
          </button>
        </div>
      )}
    </div>
  )
}

function Pic({ id, i, onOpen, onRemove }: { id: string; i: number; onOpen: () => void; onRemove?: (id: string) => void }) {
  const src = useThumb(id)
  return (
    <span class={'pic' + (src === undefined ? ' wait' : '')}>
      <button type="button" aria-label={`查看图片 ${i + 1}`} onClick={onOpen}>
        {src ? <img src={src} alt="" draggable={false} /> : src === '' && <Icon n="image" />}
      </button>
      {onRemove && (
        <button type="button" class="pic-x" aria-label={`移除图片 ${i + 1}`} onClick={() => onRemove(id)}>
          <Icon n="x" />
        </button>
      )}
    </span>
  )
}
/** 缩略图。onRemove 不填时只读，busy 是正在处理的张数 */
export function Pics({ list = [], cls = '', busy = 0, onRemove, children }: { list?: string[]; cls?: string; busy?: number; onRemove?: (id: string) => void; children?: ComponentChildren }) {
  const [at, setAt] = useState(-1)
  if (!list.length && !busy && !children) return null
  return (
    <div class={'pics' + (cls && ' ' + cls)}>
      {list.map((id, i) => (
        <Pic key={id} id={id} i={i} onOpen={() => setAt(i)} onRemove={onRemove} />
      ))}
      {Array.from({ length: busy }, (_, i) => (
        <span class="pic wait" key={'w' + i} />
      ))}
      {children}
      {at >= 0 && (
        <Portal>
          <Viewer list={list} at={at} onClose={() => setAt(-1)} />
        </Portal>
      )}
    </div>
  )
}
/** 选择图片文件。粘贴之外的另一种添加方式 */
export const PicButton = ({ cls, label, onFiles, children }: { cls: string; label: string; onFiles: (l: File[]) => void; children?: ComponentChildren }) => {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" class={cls} aria-label={label} title={label} onClick={() => ref.current!.click()}>
        <Icon n="image-plus" />
        {children}
      </button>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          onFiles([...(e.currentTarget.files ?? [])])
          e.currentTarget.value = ''
        }}
      />
    </>
  )
}
