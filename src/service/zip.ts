// 零外部依赖的标准 ZIP 打包与安全解压工具，基于 Node 内置 zlib
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

/** 待写入 ZIP 的单个文件条目 */
export interface ZipEntry {
  name: string
  data: Buffer
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    table[i] = c >>> 0
  }
  return table
})()

/** 计算缓冲区 IEEE 802.3 CRC-32 校验值 */
export function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** 将文件条目列表打包为标准 UTF-8 ZIP 归档缓冲区 */
export function createZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of sorted) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!cleanName || cleanName.endsWith('/')) continue
    const nameBuf = Buffer.from(cleanName, 'utf8')
    const raw = entry.data
    const crc = crc32(raw)
    const deflated = deflateRawSync(raw, { level: 6 })
    const useDeflate = deflated.length < raw.length
    const body = useDeflate ? deflated : raw
    const method = useDeflate ? 8 : 0
    const flags = 0x0800

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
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
    central.writeUInt16LE(flags, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x5421, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)
    centrals.push(central)

    offset += local.length + body.length
  }

  const centralSize = centrals.reduce((sum, b) => sum + b.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(centrals.length, 8)
  end.writeUInt16LE(centrals.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...locals, ...centrals, end])
}

/** 定位 ZIP 中央目录结束记录偏移 */
function findEocd(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557)
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i
  }
  throw new Error('安装包格式无效：未找到 ZIP 索引')
}

/** 校验并规范化归档内相对路径，拦截路径穿越攻击 */
function safeEntryPath(destDir: string, entryName: string): string {
  const normalized = entryName.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`安装包包含非法绝对路径：${entryName}`)
  }
  const resolvedRoot = path.resolve(destDir)
  const resolvedTarget = path.resolve(resolvedRoot, normalized)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`安装包包含越界路径：${entryName}`)
  }
  return resolvedTarget
}

/** 解析 ZIP 归档缓冲区并返回全部文件条目，同时校验 CRC-32 */
export function parseZip(archive: Buffer): ZipEntry[] {
  const eocd = findEocd(archive)
  const totalEntries = archive.readUInt16LE(eocd + 10)
  const centralSize = archive.readUInt32LE(eocd + 12)
  const centralOffset = archive.readUInt32LE(eocd + 16)
  if (centralOffset + centralSize > eocd) throw new Error('安装包索引损坏')

  const entries: ZipEntry[] = []
  let cursor = centralOffset
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('安装包目录项损坏')
    }
    const method = archive.readUInt16LE(cursor + 10)
    const expectedCrc = archive.readUInt32LE(cursor + 16)
    const compressedSize = archive.readUInt32LE(cursor + 20)
    const uncompressedSize = archive.readUInt32LE(cursor + 24)
    const nameLen = archive.readUInt16LE(cursor + 28)
    const extraLen = archive.readUInt16LE(cursor + 30)
    const commentLen = archive.readUInt16LE(cursor + 32)
    const localOffset = archive.readUInt32LE(cursor + 42)
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor += 46 + nameLen + extraLen + commentLen

    if (name.endsWith('/')) continue
    if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`安装包文件头损坏：${name}`)
    }
    const localNameLen = archive.readUInt16LE(localOffset + 26)
    const localExtraLen = archive.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + compressedSize
    if (dataEnd > archive.length) throw new Error(`安装包文件截断：${name}`)

    const compressed = archive.subarray(dataStart, dataEnd)
    let data: Buffer
    if (method === 0) data = Buffer.from(compressed)
    else if (method === 8) data = inflateRawSync(compressed)
    else throw new Error(`不支持的压缩方式（${method}）：${name}`)

    if (data.length !== uncompressedSize) throw new Error(`安装包解压长度不匹配：${name}`)
    if (crc32(data) !== expectedCrc) throw new Error(`安装包校验失败（CRC32 不匹配）：${name}`)
    entries.push({ name: name.replace(/\\/g, '/'), data })
  }
  return entries
}

/** 将 ZIP 归档缓冲区安全解压至指定目标目录并返回解压后的相对路径列表 */
export async function extractZip(archive: Buffer, destDir: string): Promise<string[]> {
  const entries = parseZip(archive)
  await mkdir(destDir, { recursive: true })
  const extracted: string[] = []
  for (const entry of entries) {
    const target = safeEntryPath(destDir, entry.name)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, entry.data)
    extracted.push(entry.name)
  }
  return extracted
}
