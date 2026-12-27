import fs from 'node:fs'
import path from 'node:path'
import { net } from 'electron'
import { unzipSync } from 'fflate'
import { tx } from '@shared/i18n'
import { getSecret, getSettings } from '../core/settings'
import { AgentError } from '../agent/types'

type Reply<T> = { code: number | string; msg: string; data: T }
interface State { state: string; full_zip_url?: string; err_msg?: string; extract_progress?: { extracted_pages: number; total_pages: number } }
const sleep = (ms: number, s?: AbortSignal) => new Promise<void>((ok, bad) => { const t = setTimeout(ok, ms); s?.addEventListener('abort', () => { clearTimeout(t); bad(new AgentError('canceled', tx`已取消`)) }, { once: true }) })

async function call<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  let r: Response
  try { r = await net.fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }) } catch (e) { if (init.signal?.aborted) throw new AgentError('canceled', tx`已取消`); throw new AgentError('network', tx`无法连接 MinerU：${(e as Error).message}`) }
  if (r.status === 401 || r.status === 403) throw new AgentError('auth', tx`MinerU Token 无效或已过期，请在设置中更新`)
  if (r.status === 429) throw new AgentError('rate_limit', tx`MinerU 请求过于频繁，请稍后重试`)
  const j = (await r.json().catch(() => null)) as Reply<T> | null
  if (!j) throw new AgentError('unknown', tx`MinerU 返回异常（HTTP ${r.status}）`)
  if (j.code !== 0) throw new AgentError(/token|A0202|A0211/i.test(`${j.code}${j.msg}`) ? 'auth' : 'unknown', tx`MinerU：${j.msg}（${j.code}）`)
  return j.data
}
const base = (url = getSettings().mineru.baseUrl) => url.replace(/\/+$/, '')
function token(): string { const t = getSecret('mineru'); if (!t) throw new AgentError('auth', tx`还没有填写 MinerU Token`); return t }

/** 只申请上传地址，不上传文件，用来检查 Token。key 是还没有保存的 Token，不传时使用已保存的 */
export async function testMineru(url: string, key?: string): Promise<void> { await call(`${base(url)}/api/v4/file-urls/batch`, key ?? token(), { method: 'POST', body: JSON.stringify({ files: [{ name: 'test.pdf' }], model_version: 'vlm' }) }) }

export interface MineruBlock { type: string; page: number; md: string }
/** 上传一个文件并把结果解压到 dest（images/、content_list.json、layout.json）。已有结果时直接使用 */
export async function runMineru(file: string, ocr: boolean, dest: string, onProgress: (m: string) => void, signal?: AbortSignal): Promise<void> {
  if (fs.existsSync(path.join(dest, 'done'))) return
  const t = token(), b = base()
  onProgress(tx`正在上传到 MinerU`)
  const up = await call<{ batch_id: string; file_urls: string[] }>(`${b}/api/v4/file-urls/batch`, t, { method: 'POST', signal, body: JSON.stringify({ files: [{ name: `document${path.extname(file).toLowerCase()}`, is_ocr: ocr }], model_version: 'vlm', language: 'ch', enable_formula: true, enable_table: true }) })
  const put = await net.fetch(up.file_urls[0]!, { method: 'PUT', body: new Uint8Array(fs.readFileSync(file)), signal }).catch(e => { throw new AgentError(signal?.aborted ? 'canceled' : 'network', signal?.aborted ? tx`已取消` : tx`上传到 MinerU 失败：${(e as Error).message}`) })
  if (!put.ok) throw new AgentError('network', tx`上传到 MinerU 失败（HTTP ${put.status}）`)
  const t0 = Date.now(); let zip: string | undefined
  while (!zip) {
    if (Date.now() - t0 > 40 * 60_000) throw new AgentError('timeout', tx`MinerU 处理超过 40 分钟，已停止等待`)
    await sleep(4000, signal)
    let r: State | undefined
    try { r = (await call<{ extract_result: State[] }>(`${b}/api/v4/extract-results/batch/${encodeURIComponent(up.batch_id)}`, t, { signal })).extract_result[0] } catch (e) { if (e instanceof AgentError && ['network', 'rate_limit'].includes(e.code)) continue; throw e }
    if (r?.state === 'failed') throw new AgentError('unknown', tx`MinerU 解析失败：${r.err_msg ?? tx`未说明原因`}`)
    if (r?.state === 'done') zip = r.full_zip_url
    else onProgress(r?.extract_progress ? tx`MinerU 正在识别（${r.extract_progress.extracted_pages}/${r.extract_progress.total_pages} 页）` : tx`MinerU 排队处理中`)
  }
  onProgress(tx`正在下载识别结果`)
  const res = await net.fetch(zip, { signal }); if (!res.ok) throw new AgentError('network', tx`下载 MinerU 结果失败（HTTP ${res.status}）`)
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
  fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(path.join(dest, 'images'), { recursive: true })
  for (const [n, data] of Object.entries(files)) {
    const f = path.posix.basename(n); if (!f || n.endsWith('/')) continue
    if (/(^|\/)images\/[^/]+\.(png|jpe?g|webp)$/i.test(n)) fs.writeFileSync(path.join(dest, 'images', f), data)
    else if (/content_list\.json$/.test(f)) fs.writeFileSync(path.join(dest, 'content_list.json'), data)
    else if (f === 'layout.json' || f === 'full.md') fs.writeFileSync(path.join(dest, f), data)
  }
  if (!fs.existsSync(path.join(dest, 'content_list.json')) && !fs.existsSync(path.join(dest, 'full.md'))) throw new AgentError('bad_output', tx`MinerU 的返回结果中没有正文`)
  fs.writeFileSync(path.join(dest, 'done'), '')
}

const text = (v: unknown): string => (Array.isArray(v) ? v.join(' ') : v == null ? '' : String(v))
const img = (p: unknown, cap: string) => (p ? `![${cap.replace(/[[\]\n]/g, ' ').trim() || tx`图`}](images/${path.posix.basename(String(p))})` : '')
/** 把识别出的段落按顺序拼成 Markdown；有页码时加上页标记。from/to 为 0 表示全部 */
export function mineruMarkdown(dir: string, from: number, to: number): string {
  const f = path.join(dir, 'content_list.json')
  if (!fs.existsSync(f)) return fs.readFileSync(path.join(dir, 'full.md'), 'utf8')
  const out: string[] = []; let cur = 0
  for (const b of JSON.parse(fs.readFileSync(f, 'utf8')) as Record<string, any>[]) {
    const page = Number(b.page_idx ?? -1) + 1
    if (from && (page < from || page > to)) continue
    if (['header', 'footer', 'page_number', 'aside_text'].includes(b.type)) continue
    if (from) while (cur < page) { cur = Math.max(cur + 1, from); out.push(`<!-- page:${cur} -->`) }
    const cap = text(b.image_caption ?? b.img_caption ?? b.table_caption ?? b.chart_caption)
    const md = b.type === 'table' ? [cap, text(b.table_body) || img(b.img_path, cap), text(b.table_footnote)].filter(Boolean).join('\n\n')
      : b.type === 'image' || b.type === 'chart' ? img(b.img_path, cap)
      : b.type === 'list' ? (Array.isArray(b.list_items) ? b.list_items.map(text).join('\n\n') : text(b.text))
      : b.type === 'code' ? '```\n' + text(b.code_body) + '\n```'
      : b.type === 'equation' ? (/^\s*\$\$/.test(text(b.text)) ? text(b.text) : `$$\n${text(b.text)}\n$$`) : text(b.text)
    if (md.trim()) out.push(`${b.text_level && b.type === 'text' ? '#'.repeat(Math.min(3, b.text_level + 1)) + ' ' : ''}${md.trim()}`)
  }
  if (from) while (cur < to) { cur = Math.max(cur + 1, from); out.push(`<!-- page:${cur} -->`) }
  return out.join('\n\n') + '\n'
}
