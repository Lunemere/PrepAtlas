import path from 'node:path'
import { BrowserWindow, ipcMain, nativeImage } from 'electron'
import { getLang, tx } from '@shared/i18n'

export interface PageImage { page: number; png: Buffer; text: string }
let win: Promise<BrowserWindow> | null = null, seq = 0
const waits = new Map<number, { onPage(p: PageImage): void; ok(n: number): void; bad(e: Error): void }>()

export function initRender(): void {
  ipcMain.on('worker:page', (e, id: number, page: number, png: Uint8Array, text: string) => { void win?.then(w => { if (e.sender === w.webContents) waits.get(id)?.onPage({ page, png: Buffer.from(png), text }) }) })
  ipcMain.on('worker:done', (e, id: number, count: number, error?: string) => { void win?.then(w => { if (e.sender !== w.webContents) return; const x = waits.get(id); waits.delete(id); if (error) x?.bad(new Error(error)); else x?.ok(count) }) })
}
function worker(): Promise<BrowserWindow> {
  return (win ??= (async () => {
    const w = new BrowserWindow({ show: false, webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } })
    const fail = () => { win = null; for (const x of waits.values()) x.bad(new Error(tx`页面渲染进程意外退出`)); waits.clear() }
    w.on('closed', fail); w.webContents.on('render-process-gone', () => { if (!w.isDestroyed()) w.destroy() })
    await w.loadURL(`${process.env.ELECTRON_RENDERER_URL ?? 'app://prepatlas'}/worker.html?lang=${getLang()}`)
    return w
  })().catch(e => { win = null; throw e }))
}
export function closeRender(): void { void win?.then(w => { if (!w.isDestroyed()) w.destroy() }).catch(() => {}) }

/** 用 Chromium 与 pdf.js 渲染页面。to 为 0 时只返回页数 */
export async function renderPdf(data: Uint8Array, from: number, to: number, onPage: (p: PageImage) => void): Promise<number> {
  const w = await worker(), id = ++seq
  return new Promise((ok, bad) => { waits.set(id, { onPage, ok, bad: e => bad(new Error(/password/i.test(e.message) ? tx`PDF 有密码保护，请先解除密码` : tx`PDF 无法打开：${e.message}`)) }); w.webContents.send('worker:render', id, data, from, to) })
}
/** 坐标以整页宽高各为 1000 计；四周留少量余量 */
export function cropPng(png: Buffer, [x1, y1, x2, y2]: [number, number, number, number]): Buffer | null {
  const img = nativeImage.createFromBuffer(png), { width: W, height: H } = img.getSize(), pad = 8, c = (v: number) => Math.min(1000, Math.max(0, v))
  const l = c(Math.min(x1, x2) - pad), t = c(Math.min(y1, y2) - pad), r = c(Math.max(x1, x2) + pad), b = c(Math.max(y1, y2) + pad)
  const rect = { x: Math.round((l / 1000) * W), y: Math.round((t / 1000) * H), width: Math.round(((r - l) / 1000) * W), height: Math.round(((b - t) / 1000) * H) }
  if (img.isEmpty() || rect.width < 12 || rect.height < 12) return null
  return img.crop(rect).toPNG()
}
