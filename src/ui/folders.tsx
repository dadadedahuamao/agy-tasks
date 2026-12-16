// 添加项目：从 agy 用过的目录里选，或者浏览本机文件夹
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Folder, FolderList } from '../shared/types.ts'
import { ago } from '../shared/util.ts'
import type { Actions } from './app.tsx'
import { Icon, Modal } from './base.tsx'
import { type Api, env } from './env.ts'

/** 盘符和各级目录，点击可以直接跳回 */
const crumbs = (path: string) => {
  const win = /^[a-z]:/i.test(path)
  const parts = path.split(/[\\/]/).filter(Boolean)
  const at = (i: number) => (win ? parts.slice(0, i + 1).join('\\') + (i ? '' : '\\') : '/' + parts.slice(0, i + 1).join('/'))
  return parts.map((name, i) => ({ name, path: at(i) }))
}
/** 一行放不下时收起前面的层级，返回从第几级开始显示 */
const shownFrom = (l: { name: string }[]) => {
  let i = l.length
  for (let room = 54; i > 0; i--) {
    room -= [...l[i - 1]!.name].reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0) + 3
    if (room < 0) break
  }
  return Math.min(i, Math.max(0, l.length - 1))
}
export function FolderPicker({ api, x }: { api: Api; x: Actions }) {
  const [recent, setRecent] = useState<Folder[] | null>(null)
  const [dir, setDir] = useState<FolderList | null>(null)
  const [text, setText] = useState('')
  const [bad, setBad] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const browse = async (path?: string) => {
    try {
      const d: FolderList = await api.request('folder.list', { path })
      setDir(d)
      setText(d.path)
      setBad('')
      if (box.current) box.current.scrollTop = 0
    } catch (e) {
      setBad((e as Error).message || '打不开这个文件夹')
    }
  }
  useEffect(() => {
    api.request('folder.recent').then(setRecent, () => setRecent([]))
  }, [])
  const row = (f: Folder, open: boolean) => (
    <li key={f.path}>
      <button class="go" title={f.path} onClick={() => (open ? void browse(f.path) : !f.added && x.addProject(f))} disabled={!open && f.added}>
        <Icon n={f.git ? 'folder-git' : 'folder'} />
        <span class="grow">
          <b class="trunc">{f.name}</b>
          {!open && <small class="trunc">{f.path}</small>}
        </span>
        {f.at && <span class="dim num">{ago(f.at, env.now())}</span>}
        {open && !f.git && <Icon n="chevron-right" s />}
      </button>
      {f.added ? (
        <span class="dim">已添加</span>
      ) : (
        (f.git || !open) && (
          <button class="btn sm" disabled={x.busy} onClick={() => x.addProject(f)}>
            添加
          </button>
        )
      )}
    </li>
  )
  const last = dir && crumbs(dir.path).at(-1)
  const foot = dir && (
    <>
      <button class="btn ghost" onClick={() => (setDir(null), setText(''), setBad(''))}>
        <Icon n="clock" s />
        最近用过
      </button>
      <span class="grow" />
      {last && (
        <button class="btn primary" disabled={x.busy || dir.added} onClick={() => x.addProject({ name: last.name, path: dir.path, git: !!dir.git })}>
          {dir.added ? '已经添加' : `添加「${last.name}」`}
        </button>
      )}
    </>
  )
  return (
    <Modal title="添加项目" width={560} cls="folders" onClose={x.closeModal} foot={foot}>
      <form
        class={'inp path' + (bad ? ' bad' : '')}
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) void browse(text.trim())
        }}
      >
        <Icon n="folder" s />
        <input class="bare mono" spellcheck={false} autocomplete="off" placeholder="粘贴文件夹路径，按回车打开" aria-label="文件夹路径" value={text} onInput={(e) => (setBad(''), setText(e.currentTarget.value))} />
      </form>
      {bad && (
        <p class="err" role="alert">
          {bad}
        </p>
      )}
      {dir ? (
        <>
          <div class="crumbs">
            <button class="ib sm" aria-label="上一级" title="上一级" disabled={dir.parent === undefined} onClick={() => void browse(dir.parent)}>
              <Icon n="arrow-left" s />
            </button>
            {!dir.path && <span class="dim">这台电脑</span>}
            {crumbs(dir.path).map((c, i, l) => {
              const from = shownFrom(l)
              if (i < from - 1) return null
              return (
                <>
                  {i > 0 && i >= from && <i>/</i>}
                  <button class="trunc" title={i < from ? c.path : undefined} disabled={i === l.length - 1} onClick={() => void browse(c.path)}>
                    {i < from ? '…' : c.name}
                  </button>
                </>
              )
            })}
          </div>
          <div class="flist" ref={box}>
            <ul>{dir.list.map((f) => row(f, true))}</ul>
            {!dir.list.length && <p class="dim none">这个文件夹里没有子文件夹</p>}
          </div>
        </>
      ) : (
        <>
          <div class="sec-h">
            <span class="grow">最近在 agy 里用过</span>
            <button class="btn ghost sm" onClick={() => void browse()}>
              浏览文件夹
            </button>
          </div>
          <div class="flist">
            <ul>{recent?.map((f) => row(f, false))}</ul>
            {!recent && <p class="dim none">正在读取…</p>}
            {recent && !recent.length && <p class="dim none">还没有记录。可以浏览文件夹，或者粘贴路径。</p>}
          </div>
        </>
      )}
    </Modal>
  )
}
