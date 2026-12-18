// Agy Tasks 自动检测更新、完整性校验与热升级兼容测试
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileKV } from '../src/service/files.ts'
import { createProxyAwareFetch, parseProxyUrl, readEnvProxy, shouldBypassProxy } from '../src/service/http.ts'
import { Updater } from '../src/service/updater.ts'
import { createZip } from '../src/service/zip.ts'
import { compareVersions, isNewerVersion, isPageVersionOutdated } from '../src/shared/update.ts'

/** 构造有效的 Agy Tasks 发行包 ZIP 与 SHA-256 */
function buildAgyReleaseZip(version: string) {
  const zip = createZip([
    { name: 'plugin.json', data: Buffer.from(JSON.stringify({ name: 'agy-tasks', version }), 'utf8') },
    { name: 'mcp_config.json', data: Buffer.from(JSON.stringify({ version }), 'utf8') },
    { name: 'assets/logo.svg', data: Buffer.from('<svg/>', 'utf8') },
    { name: 'dist/board.html', data: Buffer.from(`<!doctype html><!-- ${version} -->`, 'utf8') },
    { name: 'dist/server.mjs', data: Buffer.from(`// server ${version}`, 'utf8') },
    { name: 'dist/daemon.mjs', data: Buffer.from(`// daemon ${version}`, 'utf8') }
  ])
  const sha256 = createHash('sha256').update(zip).digest('hex')
  return { zip, sha256 }
}

test('版本号数值比较满足 SemVer 规范', () => {
  assert.equal(compareVersions('1.1.10', '1.1.9'), 1)
  assert.equal(isNewerVersion('1.1.10', '1.1.9'), true)
  assert.equal(isNewerVersion('1.0.6', '1.1.0'), false)
})

test('前端旧页面缓存落后于后台服务版本时能准确识别版本错位', () => {
  assert.equal(isPageVersionOutdated('1.6.2', '1.6.4'), true)
  assert.equal(isPageVersionOutdated('v1.6.2', 'v1.6.10'), true)
  assert.equal(isPageVersionOutdated('1.6.4', '1.6.4'), false)
  assert.equal(isPageVersionOutdated('1.6.5', '1.6.4'), false)
  assert.equal(isPageVersionOutdated('1.6.2', undefined), false)
  assert.equal(isPageVersionOutdated('1.6.2', 'invalid'), false)
})

test('代理地址解析支持 Windows 多协议格式、环境变量与 NO_PROXY 绕过规则', () => {
  assert.equal(parseProxyUrl('127.0.0.1:7890')?.port, 7890)
  assert.equal(parseProxyUrl('http=127.0.0.1:7890;https=127.0.0.1:7891')?.port, 7891)
  const envCfg = readEnvProxy({ HTTPS_PROXY: 'http://127.0.0.1:8080', NO_PROXY: 'localhost,*.corp.local' })
  assert.equal(shouldBypassProxy('a.corp.local', envCfg?.bypass ?? []), true)
  assert.equal(shouldBypassProxy('github.com', envCfg?.bypass ?? []), false)
})

test('HTTPS 代理请求必须复用隧道套接字且不绕过代理直连目标域名', async () => {
  let receivedHost = ''
  let receivedPath = ''
  const upstream = http.createServer((req, res) => {
    receivedHost = req.headers.host ?? ''
    receivedPath = req.url ?? ''
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true }))
  })
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const port = (upstream.address() as net.AddressInfo).port
  let tunnelCalled = 0
  try {
    const fetchProxy = createProxyAwareFetch({
      detectProxy: async () => ({
        url: 'http://127.0.0.1:7890',
        host: '127.0.0.1',
        port: 7890,
        bypass: [],
        source: 'test-proxy'
      }),
      openTunnel: async () => {
        tunnelCalled++
        return await new Promise<net.Socket>((resolve, reject) => {
          const sock = net.connect(port, '127.0.0.1', () => resolve(sock))
          sock.once('error', reject)
        })
      }
    })
    const res = await fetchProxy('https://proxy-only.invalid/releases/latest/download/update.json', {
      headers: { Accept: 'application/json' }
    })
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
    assert.equal(tunnelCalled, 1)
    assert.equal(receivedHost, 'proxy-only.invalid')
    assert.equal(receivedPath, '/releases/latest/download/update.json')
  } finally {
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  }
})

test('Agy Tasks 热升级：逐文件刷新、清理旧文件、保留存量数据且校验篡改保护原版本', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agy-updater-test-'))
  try {
    const dataDir = path.join(root, '.agy-tasks')
    const installDir = path.join(root, '.gemini', 'config', 'plugins', 'agy-tasks')
    await mkdir(path.join(dataDir, 'data'), { recursive: true })
    await mkdir(path.join(installDir, 'dist'), { recursive: true })

    // 模拟旧版本插件安装目录（v1.0.6）与废弃旧文件，以及存量任务数据
    await writeFile(path.join(installDir, 'plugin.json'), JSON.stringify({ name: 'agy-tasks', version: '1.0.6' }), 'utf8')
    await writeFile(path.join(installDir, 'mcp_config.json'), JSON.stringify({ version: '1.0.6' }), 'utf8')
    await writeFile(path.join(installDir, 'dist', 'obsolete.js'), '// old', 'utf8')
    const legacyTask = path.join(dataDir, 'data', 'task~t9.json')
    await writeFile(legacyTask, JSON.stringify({ id: 't9', title: '保留的存量任务' }), 'utf8')

    const { zip, sha256 } = buildAgyReleaseZip('1.1.0')
    let corrupt = true

    const fetchImpl: typeof fetch = async (url) => {
      if (String(url).endsWith('update.json')) {
        return new Response(
          JSON.stringify({
            version: '1.1.0',
            assetName: 'agy-tasks-v1.1.0.zip',
            downloadUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases/download/v1.1.0/agy-tasks-v1.1.0.zip',
            sha256,
            size: zip.length,
            releaseUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases/tag/v1.1.0',
            notes: '支持热更新与自动检查'
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(new Uint8Array(corrupt ? Buffer.from('bad-bytes') : zip), { status: 200 })
    }

    const kv = fileKV(path.join(dataDir, 'data'))
    const updater = new Updater({
      currentVersion: '1.0.6',
      repo: 'dadadedahuamao/agy-tasks',
      dataDir,
      installDir,
      kv,
      runningCount: () => 0,
      post: () => {},
      log: () => {},
      fetchImpl
    })

    const checked = await updater.check({ force: true, silent: false })
    assert.equal(checked.phase, 'available')

    // 校验失败时原版本保持 v1.0.6 不被破坏
    const failed = await updater.install()
    assert.equal(failed.phase, 'error')
    assert.equal(JSON.parse(await readFile(path.join(installDir, 'plugin.json'), 'utf8')).version, '1.0.6')

    // 正常热更新至 v1.1.0，旧废弃文件被清除，存量任务数据完整保留
    corrupt = false
    const done = await updater.install()
    assert.equal(done.phase, 'done')
    assert.equal(done.installedVersion, '1.1.0')
    assert.equal(done.available, false)
    assert.equal(JSON.parse(await readFile(path.join(installDir, 'plugin.json'), 'utf8')).version, '1.1.0')
    assert.equal(JSON.parse(await readFile(path.join(installDir, 'mcp_config.json'), 'utf8')).version, '1.1.0')
    await assert.rejects(() => access(path.join(installDir, 'dist', 'obsolete.js')))
    assert.equal(JSON.parse(await readFile(legacyTask, 'utf8')).title, '保留的存量任务')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('忽略指定版本会持久化 dismissedVersion 并在重启后恢复', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agy-tasks-dismiss-'))
  try {
    const kv = fileKV(root)
    const manifest = {
      version: '1.6.0',
      assetName: 'agy-tasks-v1.6.0.zip',
      downloadUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases/download/v1.6.0/agy-tasks-v1.6.0.zip',
      sha256: 'a'.repeat(64),
      size: 1234,
      releaseUrl: 'https://github.com/dadadedahuamao/agy-tasks/releases/tag/v1.6.0',
      notes: '- 新增右下角浮卡'
    }
    const updater = new Updater({
      currentVersion: '1.5.0',
      repo: 'dadadedahuamao/agy-tasks',
      dataDir: root,
      installDir: path.join(root, 'plugin'),
      kv,
      runningCount: () => 0,
      post: () => {},
      log: () => {},
      fetchImpl: async () => new Response(JSON.stringify(manifest), { status: 200 })
    })

    await updater.check({ force: true, silent: false })
    const dismissed = await updater.dismiss('v1.6.0')
    assert.equal(dismissed.dismissedVersion, '1.6.0')
    assert.equal(dismissed.available, true)

    const reloaded = new Updater({
      currentVersion: '1.5.0',
      repo: 'dadadedahuamao/agy-tasks',
      dataDir: root,
      installDir: path.join(root, 'plugin'),
      kv,
      runningCount: () => 0,
      post: () => {},
      log: () => {}
    })
    const restored = await reloaded.init()
    assert.equal(restored.phase, 'available')
    assert.equal(restored.dismissedVersion, '1.6.0')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
