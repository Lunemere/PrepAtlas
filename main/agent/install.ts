import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { app, net } from 'electron'
import { tx } from '@shared/i18n'
import { log } from '../core/log'

const BASE = 'https://downloads.claude.ai/claude-code-releases'
const root = () => path.join(app.getPath('userData'), 'agents', 'claude-code')
const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
const platform = () => `${process.platform}-${process.arch}`
const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** 安装在 PrepAtlas 自己数据目录里的 Claude Code，不修改 PATH，也不写入用户主目录 */
export function builtinClaude(): string | undefined {
  const d = path.join(root(), 'versions'); if (!fs.existsSync(d)) return undefined
  return fs.readdirSync(d).filter(v => /^\d+\.\d+\.\d+$/.test(v) && fs.existsSync(path.join(d, v, exe))).sort(cmp).map(v => path.join(d, v, exe)).at(-1)
}
async function get(url: string, signal?: AbortSignal, from = 0): Promise<Response> {
  let r: Response
  try { r = await net.fetch(url, { signal, ...(from && { headers: { Range: `bytes=${from}-` } }) }) } catch (e) { if (signal?.aborted) throw new Error(tx`已取消`); throw new Error(tx`无法连接 Anthropic 的下载服务器，请检查网络或代理（${(e as Error).message}）`) }
  if (r.status === 403 || r.status === 451) throw new Error(tx`下载服务器拒绝了请求，当前地区可能不受支持`)
  if (!r.ok) throw new Error(tx`下载失败（HTTP ${r.status}）`)
  return r
}
export async function installClaude(onProgress: (message: string, percent?: number) => void, signal: AbortSignal): Promise<string> {
  onProgress(tx`正在查询稳定版本`)
  const version = (await (await get(`${BASE}/stable`, signal)).text()).trim()
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(tx`下载服务器返回了意外内容，当前网络或地区可能无法使用`)
  const manifest = (await (await get(`${BASE}/${version}/manifest.json`, signal)).json()) as { platforms: Record<string, { checksum: string; size: number; binary: string }> }
  const info = manifest.platforms[platform()]; if (!info) throw new Error(tx`没有适用于当前系统（${platform()}）的版本`)
  const dir = path.join(root(), 'versions', version), dest = path.join(dir, exe), part = path.join(root(), `${version}.part`)
  fs.mkdirSync(dir, { recursive: true })
  const free = fs.statfsSync(root()); if (free.bavail * free.bsize < info.size * 1.2) throw new Error(tx`磁盘空间不足，需要约 ${Math.ceil(info.size / 1e6)} MB`)
  let retries = 0
  for (;;) {
    try { await download(`${BASE}/${version}/${platform()}/${info.binary}`, part, info.size, version, onProgress, signal); break } catch (e) {
      // 已下载的部分保留，网络恢复后或下次安装时接着下载
      if (signal.aborted || ++retries > 5) throw signal.aborted ? new Error(tx`已取消，下次安装会接着下载`) : e
      onProgress(tx`连接中断，正在第 ${retries} 次重试`); await new Promise(r => setTimeout(r, 2000 * retries))
    }
  }
  onProgress(tx`正在核对文件`, 100)
  try {
    if ((await fileHash(part)) !== info.checksum) throw new Error(tx`文件校验不一致，下载可能损坏或被篡改，已删除，请重新安装`)
    fs.rmSync(dest, { force: true }); fs.renameSync(part, dest); fs.chmodSync(dest, 0o755)
    await verifySignature(dest)
  } catch (e) { fs.rmSync(part, { force: true }); fs.rmSync(dir, { recursive: true, force: true }); throw e }
  for (const f of fs.readdirSync(root())) if (f.endsWith('.part')) fs.rmSync(path.join(root(), f), { force: true })
  for (const v of fs.readdirSync(path.join(root(), 'versions'))) if (v !== version) try { fs.rmSync(path.join(root(), 'versions', v), { recursive: true, force: true }) } catch { /* 旧版本可能正在运行，下次再清理 */ }
  log('info', 'agent.installed', { version }); return dest
}
const fileHash = (f: string): Promise<string> => new Promise((ok, bad) => { const h = createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('error', bad).on('end', () => ok(h.digest('hex'))) })
async function download(url: string, part: string, size: number, version: string, onProgress: (m: string, p?: number) => void, signal: AbortSignal): Promise<void> {
  let done = fs.existsSync(part) ? fs.statSync(part).size : 0, shown = -1
  if (done > size) { fs.rmSync(part); done = 0 }
  if (done === size) return
  const res = await get(url, signal, done); if (done && res.status !== 206) done = 0
  const out = fs.createWriteStream(part, { flags: done ? 'a' : 'w' }), reader = res.body!.getReader()
  try {
    for (;;) {
      // 长时间没有数据时按中断处理
      let t: NodeJS.Timeout | undefined; const { value, done: end } = await Promise.race([reader.read(), new Promise<never>((_, bad) => { t = setTimeout(() => bad(new Error(tx`下载长时间没有响应`)), 45_000) })]).finally(() => clearTimeout(t)); if (end) break
      done += value.length; if (!out.write(value)) await new Promise<void>(r => out.once('drain', () => r()))
      const pct = Math.floor((done / size) * 100); if (pct !== shown) onProgress(tx`正在下载 Claude Code ${version}（${Math.round(done / 1e6)} / ${Math.round(size / 1e6)} MB）`, (shown = pct))
    }
  } finally { void reader.cancel().catch(() => {}); await new Promise<void>(r => out.end(() => r())) }
  if (done !== size) throw new Error(tx`下载没有完成，请检查网络后重试`)
}
/** 除校验值外，再核对操作系统认可的代码签名 */
async function verifySignature(file: string): Promise<void> {
  const run = (cmd: string, args: string[], env?: NodeJS.ProcessEnv) => new Promise<string>((ok, bad) => execFile(cmd, args, { env: { ...process.env, ...env }, windowsHide: true, timeout: 120_000 }, (e, so, se) => (e ? bad(e) : ok(so + se))))
  if (process.platform === 'win32') {
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '$s = Get-AuthenticodeSignature -LiteralPath $env:PA_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"'], { PA_FILE: file }).catch(() => '')
    if (!/^Valid\|.*Anthropic/im.test(out.trim())) throw new Error(tx`程序的数字签名无效，已停止安装`)
  } else if (process.platform === 'darwin') await run('codesign', ['--verify', '--strict', '-R=anchor apple generic and certificate leaf[subject.OU] = "Q6L2SF6YDW"', file]).catch(() => { throw new Error(tx`程序的数字签名无效，已停止安装`) })
}
export function uninstallClaude(): void { fs.rmSync(root(), { recursive: true, force: true }) }
