// 语义化版本比较与自动更新通用辅助工具

/** 后台自动检测间隔：每 2 小时检测一次 */
export const UPDATE_INTERVAL_MS = 2 * 60 * 60 * 1000

/** 自动检测失败后的重试间隔：10 分钟 */
export const UPDATE_RETRY_MS = 10 * 60 * 1000

/** 首次打开看板后的延迟检测时间：10 秒 */
export const UPDATE_INITIAL_DELAY_MS = 10 * 1000

/** 定时轮询冷却检查周期：5 分钟 */
export const UPDATE_POLL_TICK_MS = 5 * 60 * 1000

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com'
])

/** 去除版本号前导 v 并归一化为三段数字字符串 */
export function normalizeVersion(raw: string): string {
  const parts = parseVersion(raw)
  return parts ? `${parts[0]}.${parts[1]}.${parts[2]}` : ''
}

/** 解析语义化版本号为三段非负整数数组，非法格式返回 null */
export function parseVersion(raw: string): [number, number, number] | null {
  const m = /^\s*v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(String(raw ?? ''))
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

/** 逐段按数值比较版本号，a > b 返回 1，a < b 返回 -1，相等返回 0 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa || !pb) return 0
  for (let i = 0; i < 3; i++) {
    if (pa[i]! !== pb[i]!) return pa[i]! > pb[i]! ? 1 : -1
  }
  return 0
}

/** 判断远端版本号是否高于当前版本号 */
export function isNewerVersion(remote: string, current: string): boolean {
  return compareVersions(remote, current) > 0
}

/** 判断当前打开的前端页面版本是否落后于已运行的后台服务版本 */
export function isPageVersionOutdated(pageVersion: string, serviceVersion?: string): boolean {
  const remote = normalizeVersion(serviceVersion ?? '')
  const local = normalizeVersion(pageVersion)
  return !!remote && !!local && isNewerVersion(remote, local)
}

/** 将字节数格式化为易读的文件体积文案 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 校验安装包或清单链接是否属于可信的 GitHub 官方仓库域名 */
export function isTrustedReleaseUrl(rawUrl: string, repo: string): boolean {
  try {
    const u = new URL(rawUrl)
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    if (!TRUSTED_DOWNLOAD_HOSTS.has(host)) return false
    if (host === 'github.com') {
      const prefix = `/${repo.toLowerCase()}/releases/`
      return u.pathname.toLowerCase().startsWith(prefix)
    }
    return true
  } catch {
    return false
  }
}

/** 校验 SHA-256 摘要格式是否为 64 位十六进制字符串 */
export function isValidSha256(value: string): boolean {
  return /^[0-9a-f]{64}$/i.test(String(value ?? '').trim())
}

/** 从 SHA256SUMS 文本中按文件名解析对应摘要 */
export function parseSha256Sums(content: string, filename: string): string {
  const target = filename.trim().toLowerCase()
  for (const line of String(content ?? '').split(/\r?\n/)) {
    const m = /^\s*([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line)
    if (!m) continue
    const name = m[2]!.split(/[\\/]/).pop()?.toLowerCase()
    if (name === target) return m[1]!.toLowerCase()
  }
  return ''
}

/** 将原始更新说明整理为适合弹窗展示的精简多行文案 */
export function summarizeReleaseNotes(notes: string, maxLines = 4, maxChars = 220): string {
  const lines = String(notes ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^\s*#{1,6}\s*/, '').replace(/^\s*[-*•]\s*/, '').replace(/\*\*(.+?)\*\*/g, '$1').trim())
    .filter((line) => line && !/^v?\d+\.\d+\.\d+/.test(line) && !/^---+$/.test(line))
  const picked = lines.slice(0, maxLines).join('\n')
  if (!picked) return '包含最新功能改进与问题修复'
  return picked.length > maxChars ? `${picked.slice(0, maxChars - 1)}…` : picked
}
