import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, session, shell } from 'electron'
import { tx } from '@shared/i18n'
import { killAll } from './agent'
import { closeVault, handlers, openVault } from './api'
import { isBusy } from './core/jobs'
import { cleanLogs, log } from './core/log'
import { closeRender, initRender } from './materials/render'
import { getSettings } from './core/settings'
import { state } from './core/state'
import { cleanTemp, inside } from './core/util'

const DEV = process.env.ELECTRON_RENDERER_URL, RENDERER = path.join(import.meta.dirname, '../renderer')
if (process.env.PREPATLAS_USER_DATA) app.setPath('userData', process.env.PREPATLAS_USER_DATA)
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }])
let main: BrowserWindow | null = null

/** app://prepatlas/ 是界面文件；app://vault/<科目>/ 只读提供原件与配图 */
async function serve(req: Request): Promise<Response> {
  const u = new URL(req.url), deny = (s: number) => new Response(null, { status: s })
  try {
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '')
    if (u.host === 'prepatlas') return net.fetch(`file://${encodeURI(inside(RENDERER, rel || 'index.html').replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')).replace(/#/g, '%23').replace(/\?/g, '%3F')}`)
    if (u.host !== 'vault' || !state.vault) return deny(404)
    const [subject, ...rest] = rel.split('/'), p = rest.join('/')
    if (!/^(00_raw|01_transcripts\/assets)\//.test(p)) return deny(403)
    const data = await fs.promises.readFile(inside(state.vault.dir(subject!), p)), ext = path.extname(p).toLowerCase()
    const type = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.pdf': 'application/pdf' } as Record<string, string>)[ext] ?? 'application/octet-stream'
    return new Response(new Uint8Array(data), { headers: { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' } })
  } catch { return deny(404) }
}
const trusted = (url: string) => (DEV ? url.startsWith(DEV) : url.startsWith('app://prepatlas/'))

/** 顶栏由界面自己画，系统只提供右上角的最小化、最大化、关闭按钮 */
const overlay = (): Electron.TitleBarOverlay => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#b1b6be' : '#525964', height: 47 })
function createWindow(): void {
  main = new BrowserWindow({ width: 1440, height: 900, minWidth: 1000, minHeight: 640, show: false, title: 'PrepAtlas', titleBarStyle: 'hidden', titleBarOverlay: overlay(), ...(process.platform === 'darwin' && { trafficLightPosition: { x: 14, y: 16 } }), backgroundColor: nativeTheme.shouldUseDarkColors ? '#121316' : '#f4f5f7', webPreferences: { preload: path.join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } })
  main.once('ready-to-show', () => main?.show())
  main.on('close', e => { if (!isBusy()) return; if (dialog.showMessageBoxSync(main!, { type: 'question', message: tx`有任务正在运行`, detail: tx`退出后任务会中断，下次打开可以继续，已完成的部分不会丢失。`, buttons: [tx`继续运行`, tx`退出`], defaultId: 0, cancelId: 0 }) === 0) e.preventDefault() })
  main.on('closed', () => { main = null; closeRender() })
  void main.loadURL(`${DEV ?? 'app://prepatlas'}/index.html?lang=${getSettings().language}`)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (main) { if (main.isMinimized()) main.restore(); main.focus() } })
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//.test(url)) void shell.openExternal(url); return { action: 'deny' } })
    wc.on('will-navigate', (e, url) => { if (!trusted(url)) { e.preventDefault(); if (/^https?:\/\//.test(url)) void shell.openExternal(url) } })
    wc.on('will-attach-webview', e => e.preventDefault())
  })
  void app.whenReady().then(() => {
    app.setAppUserModelId('app.prepatlas.desktop')
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
    protocol.handle('app', serve); session.defaultSession.setPermissionRequestHandler((_w, p, cb) => cb(p === 'clipboard-sanitized-write'))
    state.emit = e => { if (main && !main.isDestroyed()) main.webContents.send('event', e) }
    ipcMain.handle('api', async (e, name: string, args: unknown[]) => {
      if (!e.senderFrame || !trusted(e.senderFrame.url) || !Object.hasOwn(handlers, name)) return { error: tx`不允许的调用` }
      try { return { value: await (handlers as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!(...args) } }
      catch (x) { log('warn', 'api.error', { name, error: (x as Error).name, code: (x as { code?: string }).code }); return { error: (x as Error).message || String(x) } }
    })
    initRender(); cleanLogs(); void cleanTemp(app.getPath('temp')); const v = getSettings().vaultPath
    if (v) try { openVault(v) } catch (x) { log('warn', 'vault.open.failed', { error: (x as Error).name }) }
    createWindow(); if (process.platform !== 'darwin') nativeTheme.on('updated', () => main?.setTitleBarOverlay(overlay()))
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', () => { killAll(); closeVault() })
}
process.on('unhandledRejection', e => log('error', 'unhandled', { error: (e as Error)?.name ?? 'unknown' }))
