// Agy Tasks 自动检测更新、完整性校验与热升级管理器
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { access, cp, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { UpdateRelease, UpdateStage, UpdateState } from '../shared/types.ts'
import {
  isNewerVersion,
  isTrustedReleaseUrl,
  isValidSha256,
  normalizeVersion,
  parseSha256Sums,
  summarizeReleaseNotes,
  UPDATE_INTERVAL_MS,
  UPDATE_RETRY_MS
} from '../shared/update.ts'
import { createProxyAwareFetch } from './http.ts'
import type { KV } from './store.ts'
import { extractZip } from './zip.ts'

/** 持久化在数据目录中的更新检查缓存 */
interface PersistedUpdateCache {
  lastCheckedAt?: number
  lastAttemptAt?: number
  etag?: string
  latest?: UpdateRelease
  dismissedVersion?: string
}

/** agy 插件命令行执行函数签名 */
export type AgyPluginRunner = (args: string[]) => Promise<{ ok: boolean; output: string }>

/** 自动更新引擎构造依赖 */
export interface UpdaterDeps {
  currentVersion: string
  repo: string
  dataDir: string
  kv: KV
  runningCount: () => number
  post: (event: 'update', payload: UpdateState) => void
  log: (message: string) => void
  now?: () => number
  fetchImpl?: typeof fetch
  installDir?: string
  runPluginCli?: AgyPluginRunner
}

const STORAGE_KEY = 'update-state'
const REQUEST_TIMEOUT_MS = 15_000
const DOWNLOAD_TIMEOUT_MS = 90_000
const REQUIRED_FILES = ['plugin.json', 'mcp_config.json', 'dist/board.html', 'dist/server.mjs', 'dist/daemon.mjs']

/** 定位本机 agy 命令行路径 */
function findAgyExecutable(): string {
  const explicit = process.env.AGY_TASKS_AGY?.trim()
  if (explicit && existsSync(explicit)) return explicit
  if (process.platform === 'win32') {
    const localBin = path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe')
    if (existsSync(localBin)) return localBin
  }
  return 'agy'
}

/** 默认通过 agy CLI 执行插件安装子命令 */
async function defaultRunPluginCli(args: string[]): Promise<{ ok: boolean; output: string }> {
  const exe = findAgyExecutable()
  return new Promise((resolve) => {
    execFile(exe, ['plugin', ...args], { windowsHide: true, timeout: 60_000, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      const output = `${stdout ?? ''}\n${stderr ?? ''}`.trim()
      if (err) {
        const msg = (err as NodeJS.ErrnoException).code === 'ENOENT' ? '没有找到 agy 命令行程序' : output || err.message
        return resolve({ ok: false, output: msg })
      }
      resolve({ ok: true, output })
    })
  })
}

/** 判断文件或目录是否存在 */
async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

/** 递归收集目录下所有文件的相对路径 */
async function listRelativeFiles(rootDir: string, base = ''): Promise<string[]> {
  const full = path.join(rootDir, base)
  if (!(await exists(full))) return []
  const items = await readdir(full, { withFileTypes: true })
  const out: string[] = []
  for (const item of items) {
    const rel = base ? `${base}/${item.name}` : item.name
    if (item.isDirectory()) out.push(...(await listRelativeFiles(rootDir, rel)))
    else if (item.isFile()) out.push(rel)
  }
  return out
}

/** 逐文件热替换安装目录内容，并将 mcp_config.json 排到最后写入以触发客户端热重载 */
async function syncPluginDirectory(sourceDir: string, targetDir: string) {
  await mkdir(targetDir, { recursive: true })
  const nextFiles = await listRelativeFiles(sourceDir)
  const keepSet = new Set(nextFiles)
  const existingFiles = await listRelativeFiles(targetDir)
  for (const rel of existingFiles) {
    if (!keepSet.has(rel)) {
      await rm(path.join(targetDir, rel), { force: true })
    }
  }
  const ordered = [...nextFiles].sort((a, b) => Number(a === 'mcp_config.json') - Number(b === 'mcp_config.json'))
  for (const rel of ordered) {
    const dest = path.join(targetDir, rel)
    await mkdir(path.dirname(dest), { recursive: true })
    await cp(path.join(sourceDir, rel), dest, { force: true })
  }
}

/** 提取底层异常详情（含 cause 与错误码）供日志排查 */
function describeErrorDetail(err: unknown): string {
  const e = err as Error & { code?: string; cause?: { code?: string; message?: string } }
  const parts = [e?.code, e?.message, e?.cause?.code, e?.cause?.message].filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
  return [...new Set(parts)].join(' | ') || String(err)
}

/** 从错误对象中提取可读错误文案并归类提示标题 */
function classifyError(err: unknown, fallbackTitle: string): { title: string; message: string } {
  const e = err as Error & { name?: string }
  const msg = describeErrorDetail(err)
  if (e?.name === 'AbortError' || /timeout|timed out|ETIMEDOUT/i.test(msg)) {
    return { title: '连接 GitHub 超时', message: '请检查网络或代理设置后重试。' }
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EAI_AGAIN|fetch failed|network|socket hang up/i.test(msg)) {
    return { title: '无法连接 GitHub', message: '当前网络无法访问 GitHub Releases，请检查网络或代理后重试。' }
  }
  return { title: fallbackTitle, message: String(e?.message ?? err ?? '').trim() || '请稍后重试。' }
}

/** 计算默认的 Antigravity 插件安装目录 */
function defaultInstallDir(): string {
  const geminiRoot = process.env.AGY_TASKS_GEMINI || path.join(os.homedir(), '.gemini')
  return path.join(geminiRoot, 'config', 'plugins', 'agy-tasks')
}

/** Agy Tasks 自动检测与运行中热升级管理器 */
export class Updater {
  private deps: UpdaterDeps
  private now: () => number
  private fetchImpl: typeof fetch
  private updatesDir: string
  private installDir: string
  private runPluginCli: AgyPluginRunner
  private cache: PersistedUpdateCache = {}
  private state: UpdateState
  private checkingTask?: Promise<UpdateState>
  private installingTask?: Promise<UpdateState>
  private loaded = false

  /** 初始化更新管理器默认状态 */
  constructor(deps: UpdaterDeps) {
    this.deps = deps
    this.now = deps.now ?? Date.now
    this.fetchImpl = deps.fetchImpl ?? createProxyAwareFetch(deps.log)
    this.updatesDir = path.join(deps.dataDir, 'updates')
    this.installDir = deps.installDir ?? defaultInstallDir()
    this.runPluginCli = deps.runPluginCli ?? defaultRunPluginCli
    this.state = {
      phase: 'idle',
      currentVersion: normalizeVersion(deps.currentVersion) || deps.currentVersion,
      available: false
    }
  }

  /** 读取持久化更新缓存并在存在未安装新版时恢复蓝点提醒 */
  async init(): Promise<UpdateState> {
    if (this.loaded) return this.status()
    this.loaded = true
    try {
      const saved = (await this.deps.kv.get(STORAGE_KEY)) as PersistedUpdateCache | null
      if (saved && typeof saved === 'object') {
        this.cache = {
          lastCheckedAt: typeof saved.lastCheckedAt === 'number' ? saved.lastCheckedAt : undefined,
          lastAttemptAt: typeof saved.lastAttemptAt === 'number' ? saved.lastAttemptAt : undefined,
          etag: typeof saved.etag === 'string' ? saved.etag : undefined,
          latest: this.sanitizeRelease(saved.latest),
          dismissedVersion: typeof saved.dismissedVersion === 'string' ? normalizeVersion(saved.dismissedVersion) || undefined : undefined
        }
      }
      if (this.cache.latest && isNewerVersion(this.cache.latest.version, this.state.currentVersion)) {
        this.setState({
          phase: 'available',
          available: true,
          latest: this.cache.latest,
          lastCheckedAt: this.cache.lastCheckedAt,
          dismissedVersion: this.cache.dismissedVersion
        })
        this.deps.log(`已从本地缓存恢复新版提醒：v${this.cache.latest.version}`)
      } else {
        this.state.lastCheckedAt = this.cache.lastCheckedAt
        this.state.dismissedVersion = this.cache.dismissedVersion
      }
    } catch (err) {
      this.deps.log(`读取更新缓存失败：${(err as Error).message}`)
    }
    return this.status()
  }

  /** 获取当前更新状态快照并附带实时运行任务数 */
  status(): UpdateState {
    return {
      ...this.state,
      runningCount: Math.max(0, this.deps.runningCount())
    }
  }

  /** 记录用户忽略的更新版本号，使右下角浮卡不再主动弹出同一版本 */
  async dismiss(version?: string): Promise<UpdateState> {
    await this.init()
    const target = normalizeVersion(version ?? this.state.latest?.version ?? this.cache.latest?.version ?? '')
    if (!target) return this.status()
    this.cache.dismissedVersion = target
    await this.persistCache()
    this.deps.log(`用户已忽略版本更新浮卡提醒：v${target}`)
    this.setState({ dismissedVersion: target })
    return this.status()
  }

  /** 判断当前是否到达下一次后台自动检测或失败重试时间 */
  shouldAutoCheck(): boolean {
    if (this.state.phase === 'updating' || this.state.phase === 'checking') return false
    const now = this.now()
    const lastSuccess = this.cache.lastCheckedAt ?? 0
    const lastAttempt = this.cache.lastAttemptAt ?? 0
    if (lastAttempt > lastSuccess) return now - lastAttempt >= UPDATE_RETRY_MS
    if (!lastSuccess) return true
    return now - lastSuccess >= UPDATE_INTERVAL_MS
  }

  /** 按周期触发后台静默检测，未到间隔时直接返回缓存状态 */
  async maybeAutoCheck(): Promise<UpdateState> {
    await this.init()
    if (!this.shouldAutoCheck()) return this.status()
    return this.check({ force: false, silent: true })
  }

  /** 执行版本更新检测，支持手动强制检测与后台静默检测 */
  async check(opts: { force?: boolean; silent?: boolean } = {}): Promise<UpdateState> {
    await this.init()
    const force = !!opts.force
    const silent = !!opts.silent
    if (this.state.phase === 'updating') return this.status()
    if (!force && !this.shouldAutoCheck()) return this.status()
    if (this.checkingTask) return this.checkingTask

    const task = this.runCheck(silent).finally(() => {
      if (this.checkingTask === task) this.checkingTask = undefined
    })
    this.checkingTask = task
    return task
  }

  /** 内部执行远端清单拉取、条件请求判断与版本比较 */
  private async runCheck(silent: boolean): Promise<UpdateState> {
    const prevPhase = this.state.phase
    const prevAvailable = this.state.available
    const prevLatest = this.state.latest
    this.deps.log(`开始检查插件更新（模式：${silent ? '后台静默' : '手动触发'}，当前版本：v${this.state.currentVersion}）`)
    if (!silent) {
      this.setState({ phase: 'checking', errorTitle: undefined, errorMessage: undefined })
    }

    this.cache.lastAttemptAt = this.now()
    try {
      const fetched = await this.fetchLatestRelease()
      const checkedAt = this.now()
      this.cache.lastCheckedAt = checkedAt
      this.cache.lastAttemptAt = checkedAt
      if (fetched.etag) this.cache.etag = fetched.etag
      if (fetched.release) this.cache.latest = fetched.release
      await this.persistCache()

      const release = fetched.release ?? this.cache.latest
      const baseVersion = this.state.installedVersion ?? this.state.currentVersion
      if (release && isNewerVersion(release.version, baseVersion)) {
        this.deps.log(`检测到可用新版本：v${release.version}（当前 v${baseVersion}）`)
        this.setState({
          phase: 'available',
          available: true,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: undefined,
          errorMessage: undefined
        })
      } else {
        this.deps.log(`当前已是最新版本：v${baseVersion}`)
        this.setState({
          phase: silent && prevPhase === 'idle' ? 'idle' : 'latest',
          available: false,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: undefined,
          errorMessage: undefined
        })
      }
    } catch (err) {
      await this.persistCache()
      const classified = classifyError(err, '检查更新失败')
      this.deps.log(`检查插件更新失败（${silent ? '静默跳过' : '展示错误'}）：${classified.title} - ${describeErrorDetail(err)}`)
      if (silent) {
        this.setState({
          phase: prevAvailable && prevLatest ? 'available' : prevPhase === 'checking' ? 'idle' : prevPhase,
          available: prevAvailable,
          latest: prevLatest
        })
      } else {
        this.setState({
          phase: 'error',
          available: prevAvailable,
          latest: prevLatest,
          errorTitle: classified.title,
          errorMessage: classified.message
        })
      }
    }
    return this.status()
  }

  /** 下载、校验并热升级已安装的 Antigravity 插件目录，失败时自动从备份回滚 */
  async install(): Promise<UpdateState> {
    await this.init()
    if (this.installingTask) return this.installingTask
    const task = this.runInstall().finally(() => {
      if (this.installingTask === task) this.installingTask = undefined
    })
    this.installingTask = task
    return task
  }

  /** 内部执行完整的下载、SHA-256 校验、备份与逐文件热替换流程 */
  private async runInstall(): Promise<UpdateState> {
    let release = this.state.latest ?? this.cache.latest
    if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
      await this.check({ force: true, silent: false })
      release = this.state.latest
      if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
        return this.status()
      }
    }

    if (!isTrustedReleaseUrl(release.downloadUrl, this.deps.repo)) {
      this.deps.log(`拒绝不受信任的安装包下载地址：${release.downloadUrl}`)
      this.setState({
        phase: 'error',
        errorTitle: '安装包地址不受信任',
        errorMessage: '仅允许从官方 GitHub Releases 下载更新。'
      })
      return this.status()
    }
    if (!isValidSha256(release.sha256)) {
      this.deps.log(`发行清单缺少有效的 SHA-256 校验值：v${release.version}`)
      this.setState({
        phase: 'error',
        errorTitle: '缺少完整性校验信息',
        errorMessage: '该版本的发布清单缺少 SHA-256 校验值，已取消安装。'
      })
      return this.status()
    }

    const stamp = this.now()
    const stageDir = path.join(this.updatesDir, `stage-${release.version}-${stamp}`)
    const backupDir = path.join(this.updatesDir, `backup-${stamp}`)
    let backedUp = false
    this.deps.log(`开始下载并热更新 Agy Tasks：v${release.version}`)
    this.reportProgress('downloading', 5, release)

    try {
      const archive = await this.downloadArchive(release, (pct) => this.reportProgress('downloading', pct, release!))
      this.reportProgress('verifying', 70, release)
      const actualSha = createHash('sha256').update(archive).digest('hex')
      if (actualSha.toLowerCase() !== release.sha256.toLowerCase()) {
        throw new Error(`安装包 SHA-256 校验失败（预期 ${release.sha256.slice(0, 12)}，实际 ${actualSha.slice(0, 12)}）`)
      }
      this.reportProgress('verifying', 80, release)

      this.reportProgress('installing', 85, release)
      await rm(stageDir, { recursive: true, force: true })
      await extractZip(archive, stageDir)
      await this.validateExtractedPlugin(stageDir, release.version)

      const alreadyInstalled = await exists(path.join(this.installDir, 'plugin.json'))
      if (alreadyInstalled) {
        await rm(backupDir, { recursive: true, force: true })
        await mkdir(path.dirname(backupDir), { recursive: true })
        await cp(this.installDir, backupDir, { recursive: true })
        backedUp = true
        this.reportProgress('installing', 92, release)
        await syncPluginDirectory(stageDir, this.installDir)
      } else {
        this.reportProgress('installing', 92, release)
        const installed = await this.runPluginCli(['install', stageDir])
        if (!installed.ok) {
          await syncPluginDirectory(stageDir, this.installDir)
        }
      }

      await rm(stageDir, { recursive: true, force: true }).catch(() => {})
      await rm(backupDir, { recursive: true, force: true }).catch(() => {})
      const running = this.deps.runningCount()
      this.deps.log(`Agy Tasks 已成功热更新至 v${release.version}（当前运行任务数：${running}）`)
      this.setState({
        phase: 'done',
        available: false,
        installedVersion: release.version,
        latest: release,
        deferred: running > 0,
        stage: undefined,
        progress: 100,
        errorTitle: undefined,
        errorMessage: undefined
      })
      return this.status()
    } catch (err) {
      await rm(stageDir, { recursive: true, force: true }).catch(() => {})
      if (backedUp && (await exists(backupDir))) {
        await syncPluginDirectory(backupDir, this.installDir).catch((re) => this.deps.log(`回滚原插件目录失败：${(re as Error).message}`))
        await rm(backupDir, { recursive: true, force: true }).catch(() => {})
      }
      const classified = classifyError(err, '更新安装失败')
      this.deps.log(`热更新 v${release.version} 失败（已回滚并保留原版本）：${classified.message}`)
      this.setState({
        phase: 'error',
        available: true,
        latest: release,
        stage: undefined,
        progress: undefined,
        errorTitle: classified.title,
        errorMessage: `${classified.message} 原版本已保留，可重试安装。`
      })
      return this.status()
    }
  }

  /** 推送安装子阶段与进度百分比 */
  private reportProgress(stage: UpdateStage, progress: number, latest: UpdateRelease) {
    this.setState({
      phase: 'updating',
      available: true,
      latest,
      stage,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      errorTitle: undefined,
      errorMessage: undefined
    })
  }

  /** 校验解压后的插件目录完整性与版本号一致性 */
  private async validateExtractedPlugin(dir: string, expectedVersion: string) {
    for (const rel of REQUIRED_FILES) {
      if (!(await exists(path.join(dir, rel)))) {
        throw new Error(`安装包内容不完整，缺少 ${rel}`)
      }
    }
    const manifest = JSON.parse(await readFile(path.join(dir, 'plugin.json'), 'utf8')) as { name?: string; version?: string }
    if (manifest.name !== 'agy-tasks') throw new Error('安装包插件名称不匹配')
    if (normalizeVersion(manifest.version ?? '') !== normalizeVersion(expectedVersion)) {
      throw new Error(`安装包内版本号（${manifest.version ?? '未知'}）与目标版本（${expectedVersion}）不一致`)
    }
  }

  /** 优先通过 GitHub Latest Download 获取 update.json，不存在时降级解析 Releases API */
  private async fetchLatestRelease(): Promise<{ release?: UpdateRelease; etag?: string }> {
    const manifestUrl = `https://github.com/${this.deps.repo}/releases/latest/download/update.json`
    const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': `agy-tasks/${this.state.currentVersion}` }
    if (this.cache.etag) headers['If-None-Match'] = this.cache.etag

    const res = await this.fetchWithTimeout(manifestUrl, { headers, redirect: 'follow' }, REQUEST_TIMEOUT_MS)
    if (res.status === 304) {
      this.deps.log('更新清单未变化（HTTP 304），复用本地缓存')
      return { etag: res.headers.get('etag') ?? this.cache.etag }
    }
    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>
      const release = this.sanitizeRelease(json)
      if (!release) throw new Error('更新清单格式无效，缺少版本号或校验值')
      return { release, etag: res.headers.get('etag') ?? undefined }
    }
    if (res.status !== 404) throw new Error(`获取更新清单失败（HTTP ${res.status}）`)
    return this.fetchFromReleasesApi()
  }

  /** 降级从 GitHub Releases API 解析最新版本与 SHA256SUMS 附件 */
  private async fetchFromReleasesApi(): Promise<{ release?: UpdateRelease; etag?: string }> {
    const apiUrl = `https://api.github.com/repos/${this.deps.repo}/releases/latest`
    const res = await this.fetchWithTimeout(
      apiUrl,
      { headers: { Accept: 'application/vnd.github+json', 'User-Agent': `agy-tasks/${this.state.currentVersion}` }, redirect: 'follow' },
      REQUEST_TIMEOUT_MS
    )
    if (res.status === 404) return { release: undefined }
    if (!res.ok) throw new Error(`请求 GitHub Releases 失败（HTTP ${res.status}）`)
    const data = (await res.json()) as {
      tag_name?: string
      html_url?: string
      published_at?: string
      body?: string
      assets?: { name: string; browser_download_url: string; size: number }[]
    }
    const version = normalizeVersion(data.tag_name ?? '')
    if (!version) return { release: undefined }
    const assets = Array.isArray(data.assets) ? data.assets : []
    const zipAsset = assets.find((a) => a.name.toLowerCase().endsWith('.zip'))
    if (!zipAsset) return { release: undefined }
    const sumAsset = assets.find((a) => a.name === 'SHA256SUMS')
    let sha256 = ''
    if (sumAsset && isTrustedReleaseUrl(sumAsset.browser_download_url, this.deps.repo)) {
      const sumRes = await this.fetchWithTimeout(sumAsset.browser_download_url, { redirect: 'follow' }, REQUEST_TIMEOUT_MS)
      if (sumRes.ok) sha256 = parseSha256Sums(await sumRes.text(), zipAsset.name)
    }
    const release = this.sanitizeRelease({
      version,
      assetName: zipAsset.name,
      downloadUrl: zipAsset.browser_download_url,
      sha256,
      size: zipAsset.size,
      releaseUrl: data.html_url || `https://github.com/${this.deps.repo}/releases/tag/v${version}`,
      notes: data.body ?? '',
      publishedAt: data.published_at
    })
    return { release, etag: res.headers.get('etag') ?? undefined }
  }

  /** 流式下载安装包并按进度回报百分比（5% 到 65%） */
  private async downloadArchive(release: UpdateRelease, onProgress: (pct: number) => void): Promise<Buffer> {
    const res = await this.fetchWithTimeout(
      release.downloadUrl,
      { headers: { 'User-Agent': `agy-tasks/${this.state.currentVersion}` }, redirect: 'follow' },
      DOWNLOAD_TIMEOUT_MS
    )
    if (!res.ok) throw new Error(`下载安装包失败（HTTP ${res.status}）`)
    if (res.url && !isTrustedReleaseUrl(res.url, this.deps.repo)) {
      throw new Error('下载跳转到了不受信任的域名')
    }
    const total = Number(res.headers.get('content-length')) || release.size || 0
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer())
      onProgress(65)
      return buf
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let received = 0
    let lastPct = 5
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      chunks.push(value)
      received += value.byteLength
      if (total > 0) {
        const pct = Math.min(64, 5 + Math.floor((received / total) * 60))
        if (pct >= lastPct + 3) {
          lastPct = pct
          onProgress(pct)
        }
      }
    }
    onProgress(65)
    return Buffer.concat(chunks)
  }

  /** 带超时控制的 HTTP 请求封装 */
  private async fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    timer.unref?.()
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timer)
    }
  }

  /** 校验并归一化远端版本清单字段 */
  private sanitizeRelease(raw: unknown): UpdateRelease | undefined {
    if (!raw || typeof raw !== 'object') return undefined
    const r = raw as Record<string, unknown>
    const version = normalizeVersion(String(r.version ?? ''))
    const downloadUrl = String(r.downloadUrl ?? '').trim()
    if (!version || !downloadUrl || !isTrustedReleaseUrl(downloadUrl, this.deps.repo)) return undefined
    const assetName = String(r.assetName ?? '').trim() || `agy-tasks-v${version}.zip`
    const sha256 = String(r.sha256 ?? '').trim().toLowerCase()
    const size = Number(r.size) || 0
    const releaseUrl = String(r.releaseUrl ?? '').trim() || `https://github.com/${this.deps.repo}/releases/tag/v${version}`
    const notes = summarizeReleaseNotes(String(r.notes ?? ''))
    return {
      version,
      assetName,
      downloadUrl,
      sha256,
      size,
      releaseUrl,
      notes,
      ...(typeof r.publishedAt === 'string' ? { publishedAt: r.publishedAt } : {}),
      ...(typeof r.minHostVersion === 'string' ? { minHostVersion: r.minHostVersion } : {})
    }
  }

  /** 将更新状态缓存写入持久化存储 */
  private async persistCache() {
    try {
      await this.deps.kv.set(STORAGE_KEY, this.cache)
    } catch (err) {
      this.deps.log(`保存更新缓存失败：${(err as Error).message}`)
    }
  }

  /** 合并状态字段并实时向前端广播最新状态 */
  private setState(patch: Partial<UpdateState>) {
    this.state = { ...this.state, ...patch }
    this.deps.post('update', this.status())
  }
}
