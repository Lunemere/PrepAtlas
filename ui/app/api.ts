import type { Handlers } from '../../main/api'

type Api = { [K in keyof Handlers]: (...a: Parameters<Handlers[K]>) => Promise<Awaited<ReturnType<Handlers[K]>>> }
export const api = new Proxy({} as Api, { get: (_t, name: string) => async (...args: unknown[]) => { const r = await window.bridge.call(name, args); if (r.error) throw new Error(r.error); return r.value } })
