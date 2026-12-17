// 支持系统代理（Windows/macOS）、环境变量代理与直连回退的零依赖 HTTPS 客户端
import { execFile } from 'node:child_process'
import http from 'node:http'
import https from 'node:https'
import type net from 'node:net'
import tls from 'node:tls'

/** 代理端点解析结果 */
export interface ProxyConfig {
  url: string
  host: string
  port: number
  auth?: string
  bypass: string[]
  source: string
}

/** 代理感知请求客户端构造选项 */
export interface ProxyFetchOptions {
  log?: (message: string) => void
  detectProxy?: (targetHostname: string) => Promise<ProxyConfig | null>
  openTunnel?: (proxy: ProxyConfig, targetHost: string, targetPort: number, signal?: AbortSignal) => Promise<net.Socket>
}

const PROXY_CACHE_TTL_MS = 30_000
const MAX_REDIRECTS = 5
let cachedSystemProxy: { at: number; value: ProxyConfig | null } | undefined

/** 解析单个代理地址字符串为标准代理配置 */
export function parseProxyUrl(raw: string, bypass: string[] = [], source = 'env'): ProxyConfig | null {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null
  // 兼容 Windows 多协议格式：http=127.0.0.1:7890;https=127.0.0.1:7890
  let candidate = trimmed
  if (trimmed.includes('=') && !trimmed.includes('://')) {
    const map = new Map<string, string>()
    for (const part of trimmed.split(';')) {
      const idx = part.indexOf('=')
      if (idx <= 0) continue
      map.set(part.slice(0, idx).trim().toLowerCase(), part.slice(idx + 1).trim())
    }
    candidate = map.get('https') || map.get('http') || ''
    if (!candidate) return null
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) ? candidate : `http://${candidate}`
  try {
    const parsed = new URL(withScheme)
    if (!['http:', 'https:'].includes(parsed.protocol)) return null
    const host = parsed.hostname
    const port = Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80)
    if (!host || !port) return null
    const auth = parsed.username || parsed.password
      ? `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString('base64')}`
      : undefined
    return { url: `${parsed.protocol}//${host}:${port}`, host, port, auth, bypass, source }
  } catch {
    return null
  }
}

/** 判断目标主机是否命中代理绕过列表（NO_PROXY 或系统 ProxyOverride） */
export function shouldBypassProxy(hostname: string, bypass: string[]): boolean {
  const host = hostname.toLowerCase()
  for (const item of bypass) {
    const rule = item.trim().toLowerCase()
    if (!rule) continue
    if (rule === '*') return true
    if (rule === '<local>' && !host.includes('.')) return true
    if (rule.startsWith('*.')) {
      const suffix = rule.slice(1)
      if (host.endsWith(suffix) || host === suffix.slice(1)) return true
      continue
    }
    if (rule.startsWith('.')) {
      if (host.endsWith(rule) || host === rule.slice(1)) return true
      continue
    }
    if (host === rule || host.endsWith(`.${rule}`)) return true
  }
  return false
}

/** 从当前进程环境变量中解析 HTTPS 代理配置 */
export function readEnvProxy(env: NodeJS.ProcessEnv = process.env): ProxyConfig | null {
  const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy
  if (!raw?.trim()) return null
  const noProxy = (env.NO_PROXY || env.no_proxy || '')
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter(Boolean)
  return parseProxyUrl(raw, noProxy, 'env')
}

/** 读取 Windows 注册表中的当前用户系统代理设置 */
async function readWindowsSystemProxy(): Promise<ProxyConfig | null> {
  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'],
      { windowsHide: true, timeout: 3000, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err || !stdout) return resolve(null)
        const enabled = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(stdout)?.[1]
        if (!enabled || parseInt(enabled, 16) === 0) return resolve(null)
        const server = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim()
        if (!server) return resolve(null)
        const override = /ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim() ?? ''
        const bypass = override.split(/[;,]/).map((s) => s.trim()).filter(Boolean)
        resolve(parseProxyUrl(server, bypass, 'windows-system'))
      }
    )
  })
}

/** 读取 macOS 系统代理设置（scutil --proxy） */
async function readMacSystemProxy(): Promise<ProxyConfig | null> {
  return new Promise((resolve) => {
    execFile('scutil', ['--proxy'], { timeout: 3000, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err || !stdout) return resolve(null)
      const enabled = /HTTPSEnable\s*:\s*1/.test(stdout)
      if (!enabled) return resolve(null)
      const host = /HTTPSProxy\s*:\s*(\S+)/.exec(stdout)?.[1]
      const port = /HTTPSPort\s*:\s*(\d+)/.exec(stdout)?.[1]
      if (!host || !port) return resolve(null)
      resolve(parseProxyUrl(`http://${host}:${port}`, [], 'macos-system'))
    })
  })
}

/** 自动探测当前系统可用代理（优先环境变量，其次 Windows/macOS 系统代理） */
export async function detectProxy(targetHostname: string): Promise<ProxyConfig | null> {
  const fromEnv = readEnvProxy()
  if (fromEnv) return shouldBypassProxy(targetHostname, fromEnv.bypass) ? null : fromEnv

  const now = Date.now()
  if (!cachedSystemProxy || now - cachedSystemProxy.at > PROXY_CACHE_TTL_MS) {
    let found: ProxyConfig | null = null
    if (process.platform === 'win32') found = await readWindowsSystemProxy()
    else if (process.platform === 'darwin') found = await readMacSystemProxy()
    cachedSystemProxy = { at: now, value: found }
  }
  const sys = cachedSystemProxy.value
  if (!sys) return null
  return shouldBypassProxy(targetHostname, sys.bypass) ? null : sys
}

/** 构造带目标 URL 与标准 Header 的兼容 Response 对象 */
function buildResponse(status: number, headers: http.IncomingHttpHeaders, body: Buffer, finalUrl: string): Response {
  const h = new Headers()
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined) continue
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item)
    } else {
      h.set(k, v)
    }
  }
  const hasBody = status !== 204 && status !== 304 && status !== 205
  const res = new Response(hasBody ? new Uint8Array(body) : null, { status, headers: h })
  Object.defineProperty(res, 'url', { value: finalUrl, configurable: true })
  return res
}

/** 通过 HTTP CONNECT 隧道建立到目标主机的 TLS 连接 */
function openProxyTunnel(proxy: ProxyConfig, targetHost: string, targetPort: number, signal?: AbortSignal): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error('请求已取消'), { name: 'AbortError' }))
    let settled = false
    let tlsSocket: tls.TLSSocket | undefined
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const headers: Record<string, string> = { Host: `${targetHost}:${targetPort}` }
    if (proxy.auth) headers['Proxy-Authorization'] = proxy.auth
    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers
    })
    const onAbort = () => {
      req.destroy()
      tlsSocket?.destroy()
      finish(() => reject(Object.assign(new Error('连接代理超时'), { name: 'AbortError' })))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    req.on('connect', (res, socket, head) => {
      if (settled) {
        socket.destroy()
        return
      }
      if (res.statusCode !== 200) {
        socket.destroy()
        return finish(() => reject(new Error(`代理隧道建立失败（HTTP ${res.statusCode}）`)))
      }
      if (head?.length) socket.unshift(head)
      tlsSocket = tls.connect({ socket, servername: targetHost })
      tlsSocket.once('error', (err) => {
        tlsSocket?.destroy()
        finish(() => reject(err))
      })
      tlsSocket.once('secureConnect', () => finish(() => resolve(tlsSocket!)))
    })
    req.on('error', (err) => finish(() => reject(err)))
    req.end()
  })
}

/** 执行单跳 HTTPS/HTTP 请求并返回原始状态码、响应头与响应体 */
async function sendOnce(
  target: URL,
  headers: Record<string, string>,
  proxy: ProxyConfig | null,
  signal?: AbortSignal,
  openTunnel: (proxy: ProxyConfig, targetHost: string, targetPort: number, signal?: AbortSignal) => Promise<net.Socket> = openProxyTunnel
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const isHttps = target.protocol === 'https:'
  const port = Number(target.port) || (isHttps ? 443 : 80)

  if (proxy && isHttps) {
    const tlsSocket = await openTunnel(proxy, target.hostname, port, signal)
    return new Promise((resolve, reject) => {
      // 使用 http.request 且不传 agent，确保复用已建立的 TLS 隧道套接字而非绕过代理直连
      const req = http.request(
        {
          hostname: target.hostname,
          port,
          path: target.pathname + target.search,
          method: 'GET',
          headers: { Host: target.host, ...headers, Connection: 'close' },
          createConnection: () => tlsSocket
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            tlsSocket.destroy()
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) })
          })
          res.on('error', (err) => {
            tlsSocket.destroy()
            reject(err)
          })
        }
      )
      const onAbort = () => {
        req.destroy()
        tlsSocket.destroy()
        reject(Object.assign(new Error('请求超时'), { name: 'AbortError' }))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      req.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort)
        tlsSocket.destroy()
        reject(err)
      })
      req.on('close', () => signal?.removeEventListener('abort', onAbort))
      req.end()
    })
  }

  return new Promise((resolve, reject) => {
    const client = isHttps ? https : http
    const reqOpts: https.RequestOptions = proxy
      ? {
          host: proxy.host,
          port: proxy.port,
          path: target.toString(),
          method: 'GET',
          headers: { ...headers, Host: target.host, ...(proxy.auth ? { 'Proxy-Authorization': proxy.auth } : {}) }
        }
      : {
          hostname: target.hostname,
          port,
          path: target.pathname + target.search,
          method: 'GET',
          headers: { ...headers, Connection: 'close' }
        }
    const req = client.request(reqOpts, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
      res.on('error', reject)
    })
    const onAbort = () => {
      req.destroy()
      reject(Object.assign(new Error('请求超时'), { name: 'AbortError' }))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    req.on('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    req.on('close', () => signal?.removeEventListener('abort', onAbort))
    req.end()
  })
}

/** 创建自动适配系统代理与环境变量代理的 fetch 兼容实现 */
export function createProxyAwareFetch(logOrOpts?: ((message: string) => void) | ProxyFetchOptions): typeof fetch {
  const opts: ProxyFetchOptions = typeof logOrOpts === 'function' ? { log: logOrOpts } : (logOrOpts ?? {})
  const log = opts.log
  const resolveProxy = opts.detectProxy ?? detectProxy
  const openTunnel = opts.openTunnel ?? openProxyTunnel
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const initialUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const signal = init?.signal ?? undefined
    const baseHeaders: Record<string, string> = {}
    if (init?.headers) {
      const h = new Headers(init.headers)
      h.forEach((v, k) => {
        baseHeaders[k] = v
      })
    }

    let currentUrl = new URL(initialUrl)
    let currentHeaders = { ...baseHeaders }

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const proxy = await resolveProxy(currentUrl.hostname)
      let raw: { status: number; headers: http.IncomingHttpHeaders; body: Buffer }
      try {
        raw = await sendOnce(currentUrl, currentHeaders, proxy, signal, openTunnel)
      } catch (err) {
        // 若通过代理失败且未主动取消，则自动降级尝试直连一次
        if (proxy && (err as Error)?.name !== 'AbortError') {
          log?.(`通过代理（${proxy.source}: ${proxy.url}）请求 ${currentUrl.hostname} 失败（${(err as Error).message}），尝试直连回退`)
          raw = await sendOnce(currentUrl, currentHeaders, null, signal, openTunnel)
        } else {
          throw err
        }
      }

      if ([301, 302, 303, 307, 308].includes(raw.status) && raw.headers.location) {
        if (hop === MAX_REDIRECTS) throw new Error('重定向次数过多')
        const nextUrl = new URL(raw.headers.location, currentUrl)
        // 跨域跳转（如 github.com -> release-assets.githubusercontent.com）剥离条件请求与认证头
        if (nextUrl.origin !== currentUrl.origin) {
          const filtered: Record<string, string> = {}
          for (const [k, v] of Object.entries(currentHeaders)) {
            if (!['if-none-match', 'if-modified-since', 'authorization'].includes(k.toLowerCase())) filtered[k] = v
          }
          currentHeaders = filtered
        }
        currentUrl = nextUrl
        continue
      }

      return buildResponse(raw.status, raw.headers, raw.body, currentUrl.toString())
    }

    throw new Error('请求未返回有效响应')
  }) as typeof fetch
}
