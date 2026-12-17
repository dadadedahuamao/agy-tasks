// 校验版本一致性并生成 GitHub Release 发行包（ZIP、update.json、SHA256SUMS）
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => path.join(root, ...p)
const REPO = 'dadadedahuamao/agy-tasks'
const PLUGIN_NAME = 'agy-tasks'
const SEMVER_RE = /^\d+\.\d+\.\d+$/
const REQUIRED_FILES = ['plugin.json', 'mcp_config.json', 'dist/board.html', 'dist/server.mjs', 'dist/daemon.mjs', 'dist/page.mjs', 'sidecars/board/sidecar.json', 'sidecars/board/main.mjs']

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

/** 计算缓冲区 CRC-32 校验值 */
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** 将文件列表打包为标准 UTF-8 ZIP 归档缓冲区 */
function createZip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleanName || cleanName.endsWith('/')) continue
    const nameBuf = Buffer.from(cleanName, 'utf8')
    const raw = entry.data
    const crc = crc32(raw)
    const deflated = deflateRawSync(raw, { level: 6 })
    const useDeflate = deflated.length < raw.length
    const body = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x5421, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)
    locals.push(local, body)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x5421, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centrals.push(central)
    offset += local.length + body.length
  }
  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(centrals.length, 8)
  end.writeUInt16LE(centrals.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

/** 解析并校验生成的 ZIP 归档完整性 */
function parseZip(archive) {
  let eocd = -1
  for (let i = archive.length - 22; i >= Math.max(0, archive.length - 65557); i--) {
    if (archive.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('ZIP 索引无效')
  const count = archive.readUInt16LE(eocd + 10)
  let cursor = archive.readUInt32LE(eocd + 16)
  const entries = []
  for (let i = 0; i < count; i++) {
    const method = archive.readUInt16LE(cursor + 10)
    const expectedCrc = archive.readUInt32LE(cursor + 16)
    const compSize = archive.readUInt32LE(cursor + 20)
    const rawSize = archive.readUInt32LE(cursor + 24)
    const nameLen = archive.readUInt16LE(cursor + 28)
    const extraLen = archive.readUInt16LE(cursor + 30)
    const commentLen = archive.readUInt16LE(cursor + 32)
    const localOffset = archive.readUInt32LE(cursor + 42)
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor += 46 + nameLen + extraLen + commentLen
    const localNameLen = archive.readUInt16LE(localOffset + 26)
    const localExtraLen = archive.readUInt16LE(localOffset + 28)
    const start = localOffset + 30 + localNameLen + localExtraLen
    const body = archive.subarray(start, start + compSize)
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body)
    if (data.length !== rawSize || crc32(data) !== expectedCrc) throw new Error(`ZIP 校验失败：${name}`)
    entries.push({ name, data })
  }
  return entries
}

/** 递归读取目录下全部文件并返回相对路径与二进制内容 */
async function collectFiles(baseDir, relPrefix = '') {
  const entries = []
  const items = await readdir(baseDir, { withFileTypes: true })
  for (const item of items) {
    const abs = path.join(baseDir, item.name)
    const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name
    if (item.isDirectory()) entries.push(...(await collectFiles(abs, rel)))
    else if (item.isFile()) entries.push({ name: rel, data: await readFile(abs) })
  }
  return entries
}

/** 从 CHANGELOG.md 提取指定版本的中文更新说明 */
function extractChangelogSection(text, version) {
  const normalized = text.replace(/\r\n/g, '\n')
  const re = new RegExp(`(?:^|\\n)##\\s+v?${version.replace(/\./g, '\\.')}\\s*\\n([\\s\\S]*?)(?=\\n##\\s+v?\\d+\\.\\d+\\.\\d+\\b|$)`)
  const match = re.exec(normalized)
  return match?.[1]?.trim() ?? ''
}

/** 校验 package.json、plugin.json、README.md、CHANGELOG.md 与可选 Tag 的版本一致性 */
async function verifyVersionConsistency(expectedTag) {
  const pkg = JSON.parse(await readFile(at('package.json'), 'utf8'))
  const manifest = JSON.parse(await readFile(at('plugins/agy-tasks/plugin.json'), 'utf8'))
  const readme = await readFile(at('README.md'), 'utf8')
  const changelog = await readFile(at('CHANGELOG.md'), 'utf8')

  const version = String(pkg.version ?? '').trim()
  if (!SEMVER_RE.test(version)) throw new Error(`package.json 版本号格式无效：${version}`)
  if (manifest.version !== version) throw new Error(`plugin.json 版本（${manifest.version}）与 package.json（${version}）不一致`)

  const badge = /Version-v(\d+\.\d+\.\d+)-/i.exec(readme)?.[1]
  if (badge !== version) throw new Error(`README.md 版本徽标（${badge ?? '缺失'}）与 package.json（${version}）不一致`)

  const changelogHead = /^##\s+v?(\d+\.\d+\.\d+)\b/m.exec(changelog)?.[1]
  if (changelogHead !== version) throw new Error(`CHANGELOG.md 最新版本标题（${changelogHead ?? '缺失'}）与 package.json（${version}）不一致`)

  const notes = extractChangelogSection(changelog, version)
  if (!notes) throw new Error(`CHANGELOG.md 缺少 v${version} 的中文版本说明`)

  if (expectedTag) {
    const cleanTag = expectedTag.replace(/^refs\/tags\//, '').replace(/^v/, '')
    if (cleanTag !== version) throw new Error(`Git Tag（${expectedTag}）与当前版本（v${version}）不一致`)
  }

  return { version, notes }
}

/** 主流程：执行版本一致性校验并按需生成与自检发行产物 */
async function main() {
  const args = process.argv.slice(2)
  const verifyOnly = args.includes('--verify-only')
  const tagIdx = args.indexOf('--tag')
  const expectedTag = tagIdx >= 0 ? args[tagIdx + 1] : ''

  const { version, notes } = await verifyVersionConsistency(expectedTag)
  console.log(`[agy-tasks] 版本一致性校验通过：v${version}`)
  if (verifyOnly) return

  const packEntries = await collectFiles(at('plugins/agy-tasks'))
  const entryNames = new Set(packEntries.map((e) => e.name))
  for (const req of REQUIRED_FILES) {
    if (!entryNames.has(req)) throw new Error(`构建产物不完整，缺少 ${req}，请先运行 npm run build`)
  }

  const outDir = at('release-artifacts')
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })

  const assetName = `${PLUGIN_NAME}-v${version}.zip`
  const zipBuf = createZip(packEntries)
  const sha256 = createHash('sha256').update(zipBuf).digest('hex')

  const parsed = parseZip(zipBuf)
  const manifestEntry = parsed.find((e) => e.name === 'plugin.json')
  if (!manifestEntry) throw new Error('发行包自检失败：ZIP 缺少 plugin.json')
  const packedManifest = JSON.parse(manifestEntry.data.toString('utf8'))
  if (packedManifest.version !== version) throw new Error('发行包自检失败：ZIP 内插件版本不匹配')

  const updateManifest = {
    schemaVersion: 1,
    plugin: PLUGIN_NAME,
    version,
    publishedAt: new Date().toISOString(),
    assetName,
    downloadUrl: `https://github.com/${REPO}/releases/download/v${version}/${assetName}`,
    sha256,
    size: zipBuf.length,
    releaseUrl: `https://github.com/${REPO}/releases/tag/v${version}`,
    notes
  }

  await writeFile(path.join(outDir, assetName), zipBuf)
  await writeFile(path.join(outDir, 'update.json'), JSON.stringify(updateManifest, null, 2) + '\n', { encoding: 'utf8' })
  await writeFile(path.join(outDir, 'SHA256SUMS'), `${sha256}  ${assetName}\n`, { encoding: 'utf8' })
  await writeFile(path.join(outDir, 'release-notes.md'), `## v${version}\n\n${notes}\n`, { encoding: 'utf8' })

  console.log(`[agy-tasks] 发行产物已生成：${path.join(outDir, assetName)} (${zipBuf.length} bytes, sha256=${sha256.slice(0, 12)}…)`)
}

main().catch((err) => {
  console.error(`[agy-tasks] 发行打包失败：${err.message}`)
  process.exit(1)
})
