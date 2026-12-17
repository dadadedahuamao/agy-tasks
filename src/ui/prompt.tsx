// 提示词建单弹窗：支持项目/状态选择、多图粘贴预览、示例切换、模拟回执与提示词复制
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon, Portal, useSurface } from './base.tsx'
import { db } from './env.ts'
import {
  buildPromptProjects,
  buildPromptText,
  createInitialDrafts,
  CURRENT_PROJECT_ID,
  DEMO_INTERFACE_CODES,
  filterPromptProjects,
  FIXED_RULE,
  formatProjectLabel,
  PROMPT_SAMPLES,
  type PromptProjectOption,
  type PromptSampleKey,
  type PromptStatus
} from './prompt.ts'

export interface PromptPhoto {
  id: string
  file: File
  url: string
  width: number
  height: number
}

interface PromptMemory {
  projectId: string
  recentPicked: string[]
  status: PromptStatus
  sample: PromptSampleKey
  drafts: Record<PromptSampleKey, string>
  photos: PromptPhoto[]
}

const VALID_IMAGE_TYPE = /^image\/(png|jpeg|webp|gif)$/i
let photoSeq = 0

/** 在当前看板会话内存中保留草稿与图片，关闭再打开不丢失 */
const memory: PromptMemory = {
  projectId: CURRENT_PROJECT_ID,
  recentPicked: [],
  status: '执行中',
  sample: '',
  drafts: createInitialDrafts(),
  photos: []
}

/** 纸飞机装饰插画 */
const PaperPlane = () => (
  <svg class="pc-plane" aria-hidden="true" viewBox="0 0 220 94" fill="none">
    <defs>
      <linearGradient id="pcTrail">
        <stop stop-color="#948bfa" stop-opacity="0" />
        <stop offset="1" stop-color="#7971ec" />
      </linearGradient>
      <linearGradient id="pcWing" x2=".8" y2=".9">
        <stop stop-color="#a7bcff" />
        <stop offset="1" stop-color="#6252ec" />
      </linearGradient>
      <linearGradient id="pcFold" x1="0" y1="1" x2="1" y2="0">
        <stop stop-color="#c4caff" />
        <stop offset="1" stop-color="#fafaff" />
      </linearGradient>
    </defs>
    <path d="M1 62C36 105 101 54 77 44C53 34 63 98 134 56" stroke="url(#pcTrail)" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="4 5" />
    <path d="M119 40 190 13 161 73 147 56 135 64 136 49Z" fill="url(#pcWing)" />
    <path d="m135 64 1-15 54-36-43 43z" fill="#463bba" />
    <path d="M119 40 190 13 136 49Z" fill="#978cff" />
    <path d="m135 64 1-15 54-36-46 40z" fill="url(#pcFold)" />
    <path d="M144 53 190 13 161 73Z" fill="url(#pcWing)" />
    <path d="m106 24 1.8 5.2L113 31l-5.2 1.8L106 38l-1.8-5.2L99 31l5.2-1.8Z" fill="#9288fa" />
    <path d="m188 54 1.2 3.8L193 59l-3.8 1.2L188 64l-1.2-3.8L183 59l3.8-1.2Z" fill="#a2a9ff" />
  </svg>
)

/** 绘制静态示意接口差异矩阵缩略图 */
const DemoMatrix = ({ incomplete }: { incomplete: boolean }) => (
  <svg viewBox="0 0 138 93" aria-hidden="true">
    <rect width="138" height="13" fill="#e9eefb" />
    <rect x="6" y="5" width="34" height="3" rx="1.5" fill="#8092cc" />
    {Array.from({ length: 9 }, (_, i) => {
      const y = 18 + i * 8
      return (
        <g key={i}>
          <rect x="6" y={y} width="24" height="4" rx="1" fill="#c7d2e7" />
          {Array.from({ length: 11 }, (__, j) => (
            <rect key={j} x={35 + j * 9} y={y} width="7" height="5" rx="1" fill={(i * 7 + j * 3) % 13 < 3 ? '#f2ab4e' : '#aeddd4'} />
          ))}
        </g>
      )
    })}
    {incomplete && <rect y="70" width="138" height="23" fill="#e0e3ed" opacity=".96" />}
  </svg>
)

/** 校验并解码单张图片文件，返回带预览地址的附件对象 */
async function decodeImageFile(file: File): Promise<PromptPhoto | null> {
  if (!VALID_IMAGE_TYPE.test(file.type)) return null
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  try {
    await img.decode()
    return {
      id: `pic-${++photoSeq}`,
      file,
      url,
      width: img.naturalWidth || 1,
      height: img.naturalHeight || 1
    }
  } catch (error) {
    URL.revokeObjectURL(url)
    console.warn('提示词建单：无法解码图片', (error as Error)?.name ?? error)
    return null
  }
}

/** 将图片编码为 PNG Blob，满足系统图片剪贴板格式要求 */
async function toPngBlob(photo: PromptPhoto): Promise<Blob> {
  if (photo.file.type === 'image/png') return photo.file
  const img = new Image()
  img.src = photo.url
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth || photo.width
  canvas.height = img.naturalHeight || photo.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法初始化画布上下文')
  ctx.drawImage(img, 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('PNG 编码失败')
  return blob
}

/** 项目选择嵌套浮层，支持搜索、最近项目与键盘导航，ESC 仅关闭当前层 */
function ProjectPickerLayer({
  anchor,
  options,
  recentIds,
  selectedId,
  onSelect,
  onClose
}: {
  anchor: DOMRect
  options: PromptProjectOption[]
  recentIds: string[]
  selectedId: string
  onSelect: (id: string) => void
  onClose: () => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const queryRef = useRef<HTMLInputElement>(null)
  const choicesRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [browseAll, setBrowseAll] = useState(false)
  const [active, setActive] = useState(0)
  const [style, setStyle] = useState<{ left: string; top: string; maxHeight: string }>({ left: '12px', top: '12px', maxHeight: '362px' })

  useSurface(panelRef, onClose)

  const visible = useMemo(() => filterPromptProjects(options, recentIds, query, browseAll), [options, recentIds, query, browseAll])

  /** 根据触发按钮位置和窗口高度固定项目选择浮层位置 */
  const place = () => {
    const el = panelRef.current
    const width = el?.offsetWidth || Math.min(372, window.innerWidth - 24)
    const maxH = Math.min(362, window.innerHeight - 24)
    const left = Math.max(12, Math.min(anchor.left, window.innerWidth - width - 12))
    const top = Math.max(12, Math.min(anchor.bottom + 6, window.innerHeight - maxH - 12))
    setStyle({ left: `${left}px`, top: `${top}px`, maxHeight: `${maxH}px` })
  }

  useLayoutEffect(() => {
    place()
    queryRef.current?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor])

  useEffect(() => {
    if (query || browseAll) setActive(0)
    else {
      const idx = visible.findIndex((item) => item.id === selectedId)
      setActive(idx >= 0 ? idx : 0)
    }
    if (choicesRef.current) choicesRef.current.scrollTop = 0
  }, [query, browseAll, visible.length])

  /** 处理搜索框方向键与回车选择 */
  const onQueryKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return
    if (e.key === 'Enter' && visible[active]) {
      e.preventDefault()
      onSelect(visible[active]!.id)
      return
    }
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && visible.length) {
      e.preventDefault()
      const next = (active + (e.key === 'ArrowDown' ? 1 : -1) + visible.length) % visible.length
      setActive(next)
      const target = choicesRef.current?.querySelector<HTMLElement>(`[data-idx="${next}"]`)
      target?.scrollIntoView({ block: 'nearest' })
    }
  }

  /** 切换最近项目与全部项目列表 */
  const toggleScope = () => {
    const nextBrowse = !query.trim() && !browseAll
    setQuery('')
    setBrowseAll(nextBrowse)
    queryRef.current?.focus({ preventScroll: true })
  }

  const totalProjects = Math.max(0, options.length - 1)

  return (
    <Portal>
      <div class="pc-picker-layer" onClick={(e) => e.target === e.currentTarget && onClose()}>
        <section ref={panelRef} class="pc-picker" tabIndex={-1} role="dialog" aria-modal="true" aria-label="选择默认项目" style={style}>
          <div class="pc-find">
            <Icon n="search" s />
            <input
              ref={queryRef}
              type="search"
              autocomplete="off"
              role="combobox"
              aria-expanded="true"
              aria-controls="pc-choices"
              aria-autocomplete="list"
              aria-label="搜索项目名称或路径"
              placeholder="搜索项目名称或路径"
              value={query}
              onInput={(e) => setQuery(e.currentTarget.value)}
              onKeyDown={onQueryKeyDown}
            />
            <button type="button" class="pc-sq-sm" aria-label="关闭项目选择" onClick={onClose}>
              <Icon n="x" s />
            </button>
          </div>
          <div ref={choicesRef} id="pc-choices" class="pc-choices" role="listbox" aria-label="项目列表">
            {visible.length === 0 ? (
              <div class="pc-empty">没有匹配的项目，请换个关键词</div>
            ) : (
              visible.map((item, idx) => {
                const selected = item.id === selectedId
                return (
                  <div key={item.id}>
                    {!query.trim() && !browseAll && idx === 1 && (
                      <div class="pc-group" role="presentation">
                        最近使用
                      </div>
                    )}
                    <div
                      data-idx={idx}
                      class={'pc-pick' + (idx === active ? ' is-hl' : '')}
                      role="option"
                      aria-selected={selected}
                      title={item.path || '使用粘贴提示词的会话所在项目'}
                      onPointerMove={() => active !== idx && setActive(idx)}
                      onClick={() => onSelect(item.id)}
                    >
                      <Icon n={item.id === CURRENT_PROJECT_ID ? 'message-square' : 'folder'} s />
                      <span class="pc-pick-body trunc">
                        <span class="trunc">{item.name}</span>
                        {item.path && <small class="trunc">{item.path}</small>}
                      </span>
                      {selected && <Icon n="check" s />}
                    </div>
                  </div>
                )
              })
            )}
          </div>
          {totalProjects > 0 && (
            <button type="button" class="pc-browse" onClick={toggleScope}>
              <span>{query.trim() || browseAll ? '返回最近使用' : `全部项目（${totalProjects}）`}</span>
              <Icon n={query.trim() || browseAll ? 'arrow-left' : 'chevron-right'} s />
            </button>
          )}
        </section>
      </div>
    </Portal>
  )
}

/** 放大图片预览嵌套浮层，ESC 仅关闭当前层且不因失焦关闭 */
function PhotoViewerLayer({
  photo,
  index,
  total,
  onClose
}: {
  photo: PromptPhoto
  index: number
  total: number
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [zoomed, setZoomed] = useState(false)
  useSurface(ref, onClose)

  return (
    <Portal>
      <div class="pc-viewer-layer">
        <div class="pc-viewer-scrim" />
        <div ref={ref} class="pc-viewer" tabIndex={-1} role="dialog" aria-modal="true" aria-label={`图片 ${index + 1} 预览`}>
          <div class="pc-viewer-head">
            <span>
              图片 {index + 1} / {total}
            </span>
            <button type="button" class="pc-sq" aria-label="关闭图片预览" onClick={onClose}>
              <Icon n="x" />
            </button>
          </div>
          <div class="pc-viewer-pane">
            <img
              src={photo.url}
              alt={`图片 ${index + 1}`}
              title="点击切换原始尺寸"
              class={zoomed ? 'is-zoom' : ''}
              onClick={() => setZoomed((z) => !z)}
            />
          </div>
        </div>
      </div>
    </Portal>
  )
}

/** 提示词建单主弹窗组件 */
export function PromptModal({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLDivElement>(null)
  const requestRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const photosRef = useRef<HTMLDivElement>(null)
  const paperRef = useRef<HTMLPreElement>(null)
  const rulesRef = useRef<HTMLDetailsElement>(null)
  const projectBtnRef = useRef<HTMLButtonElement>(null)
  const copyTimerRef = useRef<number>(0)
  const pendingImagesRef = useRef<Promise<void>>(Promise.resolve())

  const [page, setPage] = useState<'edit' | 'paper' | 'demo'>('edit')
  const [projectId, setProjectId] = useState<string>(() => memory.projectId)
  const [recentPicked, setRecentPicked] = useState<string[]>(() => memory.recentPicked)
  const [status, setStatus] = useState<PromptStatus>(() => memory.status)
  const [sample, setSample] = useState<PromptSampleKey>(() => memory.sample)
  const [drafts, setDrafts] = useState<Record<PromptSampleKey, string>>(() => ({ ...memory.drafts }))
  const [photos, setPhotos] = useState<PromptPhoto[]>(() => [...memory.photos])
  const [photoError, setPhotoError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [pickerAnchor, setPickerAnchor] = useState<DOMRect | null>(null)
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)
  const [demoMissing, setDemoMissing] = useState(false)
  const [demoAll, setDemoAll] = useState(false)
  const [expandedCards, setExpandedCards] = useState<Record<number, boolean>>({ 0: true })
  const [copyOk, setCopyOk] = useState(false)
  const [noteOverride, setNoteOverride] = useState('')

  useSurface(dialogRef, onClose)

  const mergedRecent = useMemo(() => [...new Set([...recentPicked, ...db.recent])], [recentPicked, db.recent])
  const { options: projectOptions, recentIds } = useMemo(
    () => buildPromptProjects(db.projects, db.workspaces, mergedRecent),
    [db.projects, db.workspaces, mergedRecent]
  )
  const currentProject = useMemo(
    () => projectOptions.find((item) => item.id === projectId) ?? projectOptions[0]!,
    [projectOptions, projectId]
  )
  const projectLabel = useMemo(() => formatProjectLabel(currentProject, projectOptions), [currentProject, projectOptions])
  const requestText = drafts[sample] ?? ''

  const promptContent = useMemo(
    () =>
      buildPromptText({
        projectName: currentProject.name,
        projectPath: currentProject.path,
        status,
        request: requestText,
        imageCount: photos.length
      }),
    [currentProject, status, requestText, photos.length]
  )

  useEffect(() => {
    memory.projectId = currentProject.id
    memory.recentPicked = recentPicked
    memory.status = status
    memory.sample = sample
    memory.drafts = drafts
    memory.photos = photos
  }, [currentProject.id, recentPicked, status, sample, drafts, photos])

  useEffect(() => {
    console.info('打开提示词建单弹窗')
    return () => {
      window.clearTimeout(copyTimerRef.current)
      console.info('关闭提示词建单弹窗')
    }
  }, [])

  /** 重置复制成功提示，恢复默认状态栏说明 */
  const resetCopyNotice = () => {
    window.clearTimeout(copyTimerRef.current)
    setCopyOk(false)
    setNoteOverride('')
  }

  /** 按操作顺序校验并追加图片附件 */
  const queueImages = (fileList: FileList | File[]) => {
    const batch = Array.from(fileList)
    if (!batch.length) return
    pendingImagesRef.current = pendingImagesRef.current
      .then(async () => {
        let rejected = 0
        const added: PromptPhoto[] = []
        for (const file of batch) {
          const decoded = await decodeImageFile(file)
          if (decoded) added.push(decoded)
          else rejected++
        }
        setPhotoError(rejected ? `${rejected} 个文件无法读取，请选择有效的 PNG、JPEG、WebP 或 GIF 图片。` : '')
        if (added.length) {
          setPhotos((prev) => {
            const next = [...prev, ...added]
            console.info('提示词建单：图片附件已更新', next.length)
            return next
          })
          resetCopyNotice()
          requestAnimationFrame(() => {
            if (photosRef.current) photosRef.current.scrollTop = photosRef.current.scrollHeight
          })
        }
      })
      .catch((error) => {
        setPhotoError('图片读取失败，请重新粘贴或选择文件。')
        console.warn('提示词建单：图片读取失败', (error as Error)?.name ?? error)
      })
  }

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (page !== 'edit' || pickerAnchor || viewerIndex !== null) return
      const data = e.clipboardData
      if (!data) return
      const files: File[] = []
      for (const item of Array.from(data.items ?? [])) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile()
          if (f) files.push(f)
        }
      }
      if (!files.length) {
        for (const f of Array.from(data.files ?? [])) {
          if (f.type.startsWith('image/')) files.push(f)
        }
      }
      if (!files.length) return
      e.preventDefault()
      queueImages(files)
      requestRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [page, pickerAnchor, viewerIndex])

  /** 更新当前输入或示例草稿内容 */
  const updateRequest = (value: string) => {
    setDrafts((prev) => ({ ...prev, [sample]: value }))
    resetCopyNotice()
  }

  /** 在个人草稿和示例之间切换而不丢失输入 */
  const selectSample = (key: PromptSampleKey) => {
    setSample(key)
    resetCopyNotice()
    requestAnimationFrame(() => {
      if (requestRef.current) requestRef.current.scrollTop = 0
    })
  }

  /** 选中默认项目并记录到最近使用 */
  const handleSelectProject = (id: string) => {
    setProjectId(id)
    if (id !== CURRENT_PROJECT_ID) {
      setRecentPicked((prev) => [id, ...prev.filter((item) => item !== id)].slice(0, 3))
    }
    setPickerAnchor(null)
    resetCopyNotice()
    console.info('提示词建单：已更新默认项目', id)
  }

  /** 切换默认状态并重置复制反馈 */
  const handleStatusChange = (next: PromptStatus) => {
    setStatus(next)
    resetCopyNotice()
    console.info('提示词建单：默认状态已切换', next)
  }

  /** 处理外部图片文件拖入，保留文本框内普通文字拖拽 */
  const handleDrag = (e: DragEvent) => {
    if (e.type === 'dragleave') {
      const current = e.currentTarget as HTMLElement
      if (!current.contains(e.relatedTarget as Node | null)) setDragging(false)
      return
    }
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    if (e.type === 'drop') {
      setDragging(false)
      if (e.dataTransfer.files?.length) queueImages(e.dataTransfer.files)
      requestRef.current?.focus({ preventScroll: true })
    } else {
      setDragging(true)
      e.dataTransfer.dropEffect = 'copy'
    }
  }

  /** 选择本地图片文件并清空 input 以便连续选择同一张图 */
  const handleChooseFiles = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    if (input.files?.length) queueImages(input.files)
    input.value = ''
    requestRef.current?.focus({ preventScroll: true })
  }

  /** 移除指定索引图片并释放本地 ObjectURL */
  const removePhoto = (index: number) => {
    setPhotos((prev) => {
      const target = prev[index]
      if (target) URL.revokeObjectURL(target.url)
      const next = prev.filter((_, i) => i !== index)
      console.info('提示词建单：已移除图片，剩余', next.length)
      return next
    })
    resetCopyNotice()
  }

  /** 复制指定图片到系统图片剪贴板 */
  const copyPhoto = async (photo: PromptPhoto, index: number) => {
    window.clearTimeout(copyTimerRef.current)
    try {
      const blob = await toPngBlob(photo)
      const ClipboardItemCtor = window.ClipboardItem
      if (!ClipboardItemCtor || !navigator.clipboard?.write) throw new Error('当前环境不支持写入图片剪贴板')
      await navigator.clipboard.write([new ClipboardItemCtor({ 'image/png': blob })])
      setCopyOk(false)
      setNoteOverride(`图片 ${index + 1} 已复制，请先粘贴到会话`)
      copyTimerRef.current = window.setTimeout(() => setNoteOverride(''), 3000)
      console.info('提示词建单：图片已复制', index + 1)
    } catch (error) {
      setCopyOk(false)
      setNoteOverride('复制失败，请右键点击缩略图复制图片')
      console.warn('提示词建单：无法复制图片', (error as Error)?.name ?? error)
    }
  }

  /** 复制提示词原文，剪贴板不可用时切到预览页并选中原文降级复制 */
  const copyPrompt = async () => {
    const text = promptContent
    let ok = false
    try {
      await navigator.clipboard.writeText(text)
      ok = true
    } catch (error) {
      console.warn('提示词建单：剪贴板写入不可用，尝试选中原文降级复制', error)
      setPage('paper')
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
      const paper = paperRef.current
      if (paper) {
        paper.focus({ preventScroll: true })
        const sel = window.getSelection()
        if (sel) {
          sel.removeAllRanges()
          sel.selectAllChildren(paper)
        }
        try {
          ok = document.execCommand('copy')
        } catch (fallbackError) {
          console.warn('提示词建单：降级复制失败', fallbackError)
        }
        if (!ok) {
          setNoteOverride('已选中原文，请按 Ctrl+C 复制')
          return
        }
        sel?.removeAllRanges()
      }
    }
    if (!ok) return
    console.info('提示词建单：已复制建单提示词')
    window.clearTimeout(copyTimerRef.current)
    setCopyOk(true)
    setNoteOverride(photos.length ? '请先粘贴文字，再逐张复制图片' : '粘贴到会话后发送')
    copyTimerRef.current = window.setTimeout(() => {
      setCopyOk(false)
      setNoteOverride('')
    }, 2000)
  }

  /** 切换弹窗内部子页面并重置滚动位置 */
  const switchPage = (next: 'edit' | 'paper' | 'demo') => {
    setPage(next)
    if (next === 'demo') {
      setDemoMissing(false)
      setDemoAll(false)
      setExpandedCards({ 0: true })
    }
    if (mainRef.current) mainRef.current.scrollTop = 0
  }

  /** 展开建单规则时滚动到可见区域 */
  const handleRulesToggle = () => {
    const details = rulesRef.current
    const main = mainRef.current
    if (!details?.open || !main) return
    main.scrollTop = Math.min(
      main.scrollHeight - main.clientHeight,
      main.scrollTop + details.getBoundingClientRect().top - main.getBoundingClientRect().top
    )
  }

  /** 切换模拟回执中单张任务卡的展开态 */
  const toggleDemoCard = (idx: number) => {
    setExpandedCards((prev) => ({ ...prev, [idx]: !prev[idx] }))
  }

  /** 一键应用截图拆单示例并返回编辑页 */
  const applyImageExample = () => {
    const sampleText = PROMPT_SAMPLES[0]!.text
    setDrafts((prev) => ({ ...prev, image: sampleText }))
    setSample('image')
    resetCopyNotice()
    setPage('edit')
    requestAnimationFrame(() => requestRef.current?.focus({ preventScroll: true }))
  }

  const lengthLabel = [photos.length ? `${photos.length} 张图` : '', requestText.length ? `${Array.from(requestText).length} 字` : '']
    .filter(Boolean)
    .join(' · ')
  const copyCaption = copyOk ? '已复制' : photos.length ? '复制文字' : requestText.trim() ? '复制提示词' : '复制模板'
  const defaultNote = photos.length
    ? `${status === '执行中' ? '默认立即执行' : '默认仅保存'} · 文字和图片请分别复制`
    : status === '执行中'
      ? '发送后默认立即执行'
      : '发送后默认仅保存到看板'
  const titleText = page === 'demo' ? '截图建单演示' : page === 'paper' ? '提示词预览' : '提示词建单'
  const introText =
    page === 'demo'
      ? '模拟会话 · 以下接口和回执均为示例，未创建真实任务。'
      : page === 'paper'
        ? '确认后复制到会话，按需附上截图或文件。'
        : '粘贴截图，写下需求，再将提示词和图片粘贴到会话。'
  const demoCodes = demoAll ? DEMO_INTERFACE_CODES : DEMO_INTERFACE_CODES.slice(0, 3)

  /** 渲染共享图片附件缩略图条 */
  const renderPhotos = () =>
    photos.length > 0 ? (
      <div ref={photosRef} class="pc-photos" aria-label="图片附件">
        {photos.map((photo, index) => {
          const label = `图片 ${index + 1}`
          return (
            <div key={photo.id} class="pc-photo">
              <button type="button" class="pc-thumb" aria-label={`放大${label}`} onClick={() => setViewerIndex(index)}>
                <img src={photo.url} alt={label} />
              </button>
              <button type="button" class="pc-remove-photo" title="移除图片" aria-label={`移除${label}`} onClick={() => removePhoto(index)}>
                <Icon n="x" />
              </button>
              <button type="button" class="pc-copy-photo" onClick={() => void copyPhoto(photo, index)}>
                <Icon n="copy" />
                <span>复制{label}</span>
              </button>
            </div>
          )
        })}
      </div>
    ) : null

  return (
    <div class="layer pc-layer">
      <div class="scrim pc-scrim" />
      <div class="modal-wrap pc-wrap">
        <section ref={dialogRef} class="modal pc-composer" tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pc-title">
          <header class="pc-hero">
            <PaperPlane />
            <h1 id="pc-title">{titleText}</h1>
            <p class="pc-intro">{introText}</p>
            <button type="button" class="pc-sq pc-close" aria-label="关闭" title="关闭 (Esc)" onClick={onClose}>
              <Icon n="x" />
            </button>
          </header>

          <div ref={mainRef} class="pc-main">
            {page === 'edit' && (
              <section class="pc-edit">
                <div class="pc-fields">
                  <div>
                    <label class="pc-label" for="pc-project">
                      默认项目
                    </label>
                    <button
                      ref={projectBtnRef}
                      id="pc-project"
                      type="button"
                      class="pc-project"
                      aria-haspopup="dialog"
                      aria-expanded={!!pickerAnchor}
                      title={currentProject.path || '使用粘贴提示词的会话所在项目'}
                      onClick={(e) => setPickerAnchor(e.currentTarget.getBoundingClientRect())}
                    >
                      <Icon n="folder" s />
                      <span class="trunc">{projectLabel}</span>
                      <Icon n="chevron-down" s />
                    </button>
                  </div>
                  <div>
                    <span class="pc-label" id="pc-state-label">
                      默认状态
                    </span>
                    <div class="pc-status" role="group" aria-labelledby="pc-state-label">
                      <button type="button" aria-pressed={status === '执行中'} title="建单后立即启动" onClick={() => handleStatusChange('执行中')}>
                        <Icon n="circle-play" s />
                        <span>执行中</span>
                      </button>
                      <button type="button" aria-pressed={status === '待执行'} title="只保存到看板" onClick={() => handleStatusChange('待执行')}>
                        <Icon n="clock" s />
                        <span>待执行</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div class="pc-head">
                  <label class="pc-label" for="pc-request">
                    我的需求　<span class="pc-subtle">选填</span>
                  </label>
                  <button
                    type="button"
                    class="pc-link pc-restore"
                    disabled={!sample}
                    onClick={() => {
                      selectSample('')
                      requestRef.current?.focus({ preventScroll: true })
                    }}
                  >
                    <Icon n="arrow-left" s />
                    <span>返回我的草稿</span>
                  </button>
                </div>

                <div
                  class={'pc-editor' + (dragging ? ' is-dragging' : '') + (photos.length ? ' has-photo' : '')}
                  onDragOver={handleDrag}
                  onDragLeave={handleDrag}
                  onDrop={handleDrag}
                >
                  <textarea
                    ref={requestRef}
                    id="pc-request"
                    class="pc-request"
                    aria-describedby="pc-helper"
                    placeholder={'直接描述要做的事，或留空后在会话中填写。\n例如，按截图中的 34 个接口分别建单，分析参数差异并给出处理方案。'}
                    value={requestText}
                    onInput={(e) => updateRequest(e.currentTarget.value)}
                  />
                  {renderPhotos()}
                  {photoError && (
                    <div class="pc-photo-error" role="alert">
                      {photoError}
                    </div>
                  )}
                  <div class="pc-helper" id="pc-helper">
                    <button type="button" class="pc-attach" onClick={() => fileRef.current?.click()}>
                      <Icon n="paperclip" s />
                      <span>添加图片</span>
                    </button>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      hidden
                      onChange={handleChooseFiles}
                    />
                    <span class="pc-hint">支持 Ctrl + V 粘贴或拖入图片</span>
                    {lengthLabel && (
                      <span class="pc-length" aria-live="polite">
                        {lengthLabel}
                      </span>
                    )}
                  </div>
                </div>

                <div class="pc-examples" aria-label="填入示例" role="group">
                  <span>试试示例</span>
                  {PROMPT_SAMPLES.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      style={{ '--tag': item.color } as any}
                      aria-pressed={sample === item.key}
                      onClick={() => selectSample(item.key)}
                    >
                      <Icon n={item.icon} s />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>

                <div class="pc-extras">
                  <details ref={rulesRef} class="pc-rules" onToggle={handleRulesToggle}>
                    <summary>
                      <Icon n="shield-check" s />
                      <span>建单规则</span>
                      <span class="pc-small">复制时自动附带</span>
                      <Icon n="chevron-down" s />
                    </summary>
                    <div class="pc-fixed">{FIXED_RULE}</div>
                  </details>
                  <button type="button" class="pc-link pc-demo-link" onClick={() => switchPage('demo')}>
                    <Icon n="circle-play" s />
                    <span>截图建单演示</span>
                  </button>
                </div>
              </section>
            )}

            {page === 'paper' && (
              <section class="pc-preview">
                <div class="pc-head">
                  <button type="button" class="pc-link" onClick={() => switchPage('edit')}>
                    <Icon n="arrow-left" s />
                    <span>返回编辑</span>
                  </button>
                  <span class="pc-small">提示词原文</span>
                </div>
                <pre ref={paperRef} class="pc-paper" tabIndex={0}>
                  {promptContent}
                </pre>
                {renderPhotos()}
              </section>
            )}

            {page === 'demo' && (
              <section class={'pc-demo' + (demoMissing ? ' is-missing' : '')}>
                <div class="pc-demo-top">
                  <button type="button" class="pc-link" onClick={() => switchPage('edit')}>
                    <Icon n="arrow-left" s />
                    <span>返回编辑</span>
                  </button>
                  <div class="pc-status pc-cases" role="group" aria-label="切换模拟识别结果">
                    <button type="button" aria-pressed={!demoMissing} onClick={() => setDemoMissing(false)}>
                      完整识别
                    </button>
                    <button type="button" aria-pressed={demoMissing} onClick={() => setDemoMissing(true)}>
                      识别不全
                    </button>
                  </div>
                </div>

                <div class="pc-message">
                  <div class="pc-mini" role="img" aria-label="接口差异矩阵示意缩略图">
                    <DemoMatrix incomplete={demoMissing} />
                  </div>
                  <div>{PROMPT_SAMPLES[0]!.text}</div>
                </div>

                <div aria-live="polite">
                  <div class="pc-answer">
                    <span class="pc-mark">
                      <Icon n={demoMissing ? 'circle-alert' : 'check'} s />
                    </span>
                    <strong>{demoMissing ? '仅识别到 32 个接口，暂未建单' : '已创建 34 个任务'}</strong>
                  </div>
                  <p class="pc-reason">
                    {demoMissing ? '截图底部有 2 个接口编码无法辨认，已保留其余 32 个接口。' : '每个接口一张卡，任务启动后再分析。'}
                  </p>
                </div>

                {!demoMissing ? (
                  <div class="pc-receipt">
                    <div class="pc-grid pc-column">
                      <span>任务编号</span>
                      <span>任务标题</span>
                      <span>任务状态</span>
                    </div>
                    <div class="pc-items">
                      {demoCodes.map((ifaceCode, idx) => {
                        const expanded = !!expandedCards[idx]
                        return (
                          <div key={ifaceCode}>
                            <button
                              type="button"
                              class="pc-grid pc-item-btn"
                              aria-expanded={expanded}
                              onClick={() => toggleDemoCard(idx)}
                            >
                              <b class="pc-id">AGY-{1041 + idx}</b>
                              <span class="pc-name">{ifaceCode} 参数差异分析</span>
                              <span class={'pc-indicator' + (status === '待执行' ? ' is-queued' : '')}>{status}</span>
                              <Icon n="chevron-down" s />
                            </button>
                            {expanded && <div class="pc-detail">核对生产环境参数差异，给出处理方案，不修改生产配置。</div>}
                          </div>
                        )
                      })}
                    </div>
                    <button type="button" class="pc-more" aria-expanded={demoAll} onClick={() => setDemoAll((v) => !v)}>
                      <span>{demoAll ? '收起任务列表' : '查看全部 34 个任务'}</span>
                      <Icon n="chevron-down" s />
                    </button>
                  </div>
                ) : (
                  <div class="pc-missing-hint">
                    <strong>接口识别进度</strong>
                    <div class="pc-progress" aria-hidden="true">
                      {Array.from({ length: 34 }, (_, i) => (
                        <span key={i} />
                      ))}
                    </div>
                    <div class="pc-legend">
                      <span>已识别 32 个</span>
                      <span>待补充 2 个</span>
                    </div>
                    <p>请补发底部截图，或粘贴缺少的两个接口编码。确认 34 个接口无重复后，我会批量建单。</p>
                  </div>
                )}
              </section>
            )}
          </div>

          {page === 'demo' ? (
            <footer class="pc-demo-foot">
              <span class="pc-small pc-demo-proj">
                <Icon n="folder" s />
                <span class="trunc">
                  {projectLabel} · 默认{status}
                </span>
              </span>
              <button type="button" class="pc-action pc-apply" onClick={applyImageExample}>
                <span>使用这条示例</span>
                <Icon n="chevron-right" s />
              </button>
            </footer>
          ) : (
            <footer class="pc-foot">
              <span class="pc-small pc-note" role="status">
                {noteOverride || defaultNote}
              </span>
              <div class="pc-actions">
                {page === 'edit' && (
                  <button type="button" class="pc-action" onClick={() => switchPage('paper')}>
                    <Icon n="eye" s />
                    <span>预览</span>
                  </button>
                )}
                <button type="button" class={'pc-action pc-copy' + (copyOk ? ' is-ok' : '')} onClick={() => void copyPrompt()}>
                  <Icon n={copyOk ? 'check' : 'copy'} s />
                  <span>{copyCaption}</span>
                </button>
              </div>
            </footer>
          )}
        </section>
      </div>

      {pickerAnchor && (
        <ProjectPickerLayer
          anchor={pickerAnchor}
          options={projectOptions}
          recentIds={recentIds}
          selectedId={currentProject.id}
          onSelect={handleSelectProject}
          onClose={() => setPickerAnchor(null)}
        />
      )}

      {viewerIndex !== null && photos[viewerIndex] && (
        <PhotoViewerLayer
          photo={photos[viewerIndex]!}
          index={viewerIndex}
          total={photos.length}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </div>
  )
}
