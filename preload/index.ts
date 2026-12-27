import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AppEvent } from '@shared/types'

if (location.pathname.endsWith('/worker.html')) {
  contextBridge.exposeInMainWorld('worker', {
    onRender: (fn: (id: number, data: Uint8Array, from: number, to: number) => void) => { ipcRenderer.on('worker:render', (_e, id, data, from, to) => fn(id, data, from, to)) },
    page: (id: number, n: number, png: Uint8Array, text: string) => ipcRenderer.send('worker:page', id, n, png, text),
    done: (id: number, count: number, error?: string) => ipcRenderer.send('worker:done', id, count, error)
  })
} else {
  contextBridge.exposeInMainWorld('bridge', {
    call: (name: string, args: unknown[]) => ipcRenderer.invoke('api', name, args),
    onEvent: (fn: (e: AppEvent) => void) => { const h = (_: unknown, e: AppEvent) => fn(e); ipcRenderer.on('event', h); return () => ipcRenderer.off('event', h) },
    pathOf: (f: File) => webUtils.getPathForFile(f)
  })
}
