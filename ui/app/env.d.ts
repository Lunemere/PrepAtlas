/// <reference types="vite/client" />
import type { AppEvent } from '@shared/types'
declare global {
  interface Window {
    bridge: { call(name: string, args: unknown[]): Promise<{ value?: unknown; error?: string }>; onEvent(fn: (e: AppEvent) => void): () => void; pathOf(f: File): string }
    worker?: { onRender(fn: (id: number, data: Uint8Array, from: number, to: number) => void): void; page(id: number, n: number, png: Uint8Array, text: string): void; done(id: number, count: number, error?: string): void }
  }
}
