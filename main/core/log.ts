import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

const dir = () => path.join(app.getPath('userData'), 'logs')
/** 只记录事件名和不含正文的字段；不要传入资料内容、对话或密钥 */
export function log(level: 'info' | 'warn' | 'error', event: string, data: Record<string, string | number | boolean | undefined> = {}): void {
  try { fs.mkdirSync(dir(), { recursive: true }); fs.appendFileSync(path.join(dir(), `${new Date().toISOString().slice(0, 10)}.log`), JSON.stringify({ t: new Date().toISOString(), level, event, ...data }) + '\n') } catch { /* 日志失败不影响使用 */ }
}
export function cleanLogs(): void { if (fs.existsSync(dir())) for (const f of fs.readdirSync(dir()).sort().slice(0, -14)) fs.rmSync(path.join(dir(), f), { force: true }) }
export function exportLogs(dest: string): void {
  const head = `PrepAtlas ${app.getVersion()} / ${process.platform} ${process.arch} / Electron ${process.versions.electron}\n`
  fs.writeFileSync(dest, head + (fs.existsSync(dir()) ? fs.readdirSync(dir()).sort().map(f => fs.readFileSync(path.join(dir(), f), 'utf8')).join('') : ''))
}
