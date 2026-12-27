import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { tx } from '@shared/i18n'

/** 带时间前缀的短 ID，按创建顺序可排序 */
export const newId = (prefix: string): string => `${prefix}_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`
export const sha = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')
export const now = (): string => new Date().toISOString()

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i
/** 转为 Windows 与 macOS 都能用的文件名 */
export function safeName(s: string, max = 60): string {
  let n = [...s.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f$]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').replace(/[. ]+$/, '').replace(/^\.+/, '')
  if (!n) n = tx`未命名`
  return RESERVED.test(n) ? `_${n}` : n
}

export function atomicWrite(file: string, data: string | Uint8Array): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = path.join(path.dirname(file), `.~${path.basename(file).slice(0, 40)}.${randomBytes(4).toString('hex')}`)
  try {
    const fd = fs.openSync(tmp, 'w')
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd) } finally { fs.closeSync(fd) }
    // Windows 上杀毒软件或编辑器可能短暂占用目标文件
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); break } catch (e) {
        if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1))
      }
    }
  } catch (e) { fs.rmSync(tmp, { force: true }); throw e }
}
/** 删除临时文件夹。Windows 上杀毒软件等可能短暂占用，重试后仍删不掉就留到以后清理，不影响已经得到的结果 */
export async function removeTemp(dir: string): Promise<void> { try { await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch { /* 见 cleanTemp */ } }
/** 启动时清理一天前遗留的临时文件夹 */
export async function cleanTemp(root: string): Promise<void> {
  for (const n of await fs.promises.readdir(root).catch(() => [])) if (/^prepatlas-(test-)?[A-Za-z0-9]{6}$/.test(n)) { const d = path.join(root, n), s = await fs.promises.stat(d).catch(() => null); if (s?.isDirectory() && Date.now() - s.mtimeMs > 86_400_000) await removeTemp(d) }
}
export const readText = (f: string): string => fs.readFileSync(f, 'utf8')
export function readJson<T>(f: string, fallback: T): T { try { return JSON.parse(readText(f)) as T } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback; throw e } }
export const writeJson = (f: string, v: unknown): void => atomicWrite(f, JSON.stringify(v, null, 2) + '\n')

/** 解析相对路径并确保没有越出根目录（含符号链接） */
export function inside(root: string, rel: string): string {
  const full = path.resolve(root, rel), base = path.resolve(root)
  const check = (b: string, f: string) => { const r = path.relative(b, f); if (r.startsWith('..') || path.isAbsolute(r)) throw new Error(tx`路径超出允许的目录`) }
  check(base, full)
  let probe = full; while (!fs.existsSync(probe) && probe !== base) probe = path.dirname(probe)
  check(fs.realpathSync(base), fs.realpathSync(probe))
  return full
}
export const posix = (p: string): string => p.split(path.sep).join('/')
export function uniquePath(dir: string, name: string): string {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length)
  for (let i = 1; ; i++) { const f = path.join(dir, i === 1 ? name : `${stem}_${i}${ext}`); if (!fs.existsSync(f)) return f }
}
export async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>): Promise<void> {
  const q = [...items]; await Promise.all(Array.from({ length: Math.min(size, q.length) }, async () => { for (let x; (x = q.shift()) !== undefined;) await fn(x) }))
}
