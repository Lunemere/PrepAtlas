import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { tx } from '@shared/i18n'
import type { Job, JobItem, JobKind } from '@shared/types'
import { AgentError } from '../agent/types'
import { log } from './log'
import { getSettings } from './settings'
import { db, emit } from './state'
import { newId, now } from './util'

export interface ItemCtx { signal: AbortSignal; dir: string; progress(m: string): void; cost(usd: number): void }
export interface JobHandler {
  /** 数字小的先做，同一阶段并行；前一阶段有失败时不进入下一阶段 */
  phase?(item: JobItem): number
  run(job: Job, item: JobItem, ctx: ItemCtx): Promise<void>
  /** 一个阶段内的每项结束后调用，用于合并已完成的分块 */
  settled?(job: Job, item: JobItem): void
  finish?(job: Job): void | Promise<void>
  failed?(job: Job): void
}
const handlers: Partial<Record<JobKind, JobHandler>> = {}
export const registerJob = (kind: JobKind, h: JobHandler): void => { handlers[kind] = h }
const active = new Map<string, { ac: AbortController; items: Map<string, AbortController> }>()

// 所有后台任务共用一个并发上限
let used = 0; const queue: (() => void)[] = []
async function slot(signal: AbortSignal): Promise<() => void> {
  if (used >= Math.max(1, getSettings().concurrency)) await new Promise<void>((ok, bad) => {
    const go = () => { signal.removeEventListener('abort', off); ok() }, off = () => { const i = queue.indexOf(go); if (i >= 0) queue.splice(i, 1); bad(new AgentError('canceled', tx`已取消`)) }
    queue.push(go); signal.addEventListener('abort', off, { once: true })
  })
  if (signal.aborted) throw new AgentError('canceled', tx`已取消`)
  used++; let done = false
  return () => { if (!done) { done = true; used--; queue.shift()?.() } }
}

const save = (j: Job): void => { db().saveJob(j); emit({ type: 'job', job: j }) }
export const stagingRoot = (): string => path.join(app.getPath('userData'), 'staging')
export const jobDir = (j: Job): string => j.stagingDir
export const itemDir = (j: Job, i: JobItem): string => path.join(j.stagingDir, i.id)
export const getJob = (id: string): Job => { const j = db().jobs().find(x => x.id === id); if (!j) throw new Error(tx`任务不存在`); return j }
export const isBusy = (): boolean => active.size > 0

export function startJob(subjectId: string, kind: JobKind, title: string, items: Pick<JobItem, 'label' | 'target'>[]): Job {
  const id = newId('job'), j: Job = { id, subjectId, kind, title, status: 'pending', createdAt: now(), stagingDir: path.join(stagingRoot(), id), items: items.map((x, i) => ({ ...x, id: `i${i}`, status: 'pending', attempts: 0 })) }
  fs.mkdirSync(j.stagingDir, { recursive: true }); save(j); void drive(j); return j
}
async function drive(j: Job): Promise<void> {
  const h = handlers[j.kind]!, ac = new AbortController(), me = { ac, items: new Map<string, AbortController>() }; active.set(j.id, me)
  j.status = 'running'; save(j)
  try {
    const phase = (i: JobItem) => h.phase?.(i) ?? 0
    for (const ph of [...new Set(j.items.map(phase))].sort((a, b) => a - b)) {
      const todo = j.items.filter(i => phase(i) === ph && i.status !== 'succeeded')
      await Promise.all(todo.map(i => one(j, i, h, me)))
      if (j.items.some(i => phase(i) === ph && i.status !== 'succeeded')) break
    }
    const ok = j.items.every(i => i.status === 'succeeded')
    if (ok) await h.finish?.(j)
    j.status = ok ? 'succeeded' : j.items.some(i => i.status === 'failed') ? 'failed' : 'canceled'
  } catch (e) { j.status = 'failed'; const last = j.items.at(-1); if (last) { last.status = 'failed'; last.error = (e as Error).message } log('error', 'job.finish', { kind: j.kind, error: (e as Error).name }) }
  active.delete(j.id)
  if (j.status !== 'succeeded') h.failed?.(j)
  // 软件退出或切换资料库时数据库可能已关闭
  try { save(j) } catch { /* 下次启动时会标记为中断 */ }
}
async function one(j: Job, i: JobItem, h: JobHandler, me: { ac: AbortController; items: Map<string, AbortController> }): Promise<void> {
  const ac = new AbortController(), off = () => ac.abort(); me.ac.signal.addEventListener('abort', off); me.items.set(i.id, ac); if (me.ac.signal.aborted) ac.abort()
  i.status = 'pending'; i.error = undefined; i.progress = tx`等待中`; let release: (() => void) | undefined, last = 0
  try {
    release = await slot(ac.signal)
    i.status = 'running'; i.attempts++; i.progress = tx`正在准备`; save(j)
    const dir = itemDir(j, i); fs.mkdirSync(dir, { recursive: true })
    await h.run(j, i, { signal: ac.signal, dir, progress: m => { i.progress = m; if (Date.now() - last > 250) { last = Date.now(); emit({ type: 'job', job: j }) } }, cost: c => { i.costUsd = (i.costUsd ?? 0) + c } })
    i.status = 'succeeded'; i.progress = undefined; h.settled?.(j, i)
  } catch (e) {
    const canceled = ac.signal.aborted || (e instanceof AgentError && e.code === 'canceled')
    i.status = canceled ? 'canceled' : 'failed'; i.progress = undefined; i.error = canceled ? undefined : (e as Error).message
    if (e instanceof AgentError && e.raw && !canceled) try { fs.writeFileSync(path.join(itemDir(j, i), 'raw-output.txt'), e.raw) } catch { /* 仅供排查 */ }
    // 密钥、额度问题会让其余各项同样失败，直接停下
    if (e instanceof AgentError && ['auth', 'quota', 'not_found'].includes(e.code)) me.ac.abort()
    if (!canceled) log('warn', 'job.item', { kind: j.kind, code: e instanceof AgentError ? e.code : (e as Error).name })
  } finally { release?.(); me.ac.signal.removeEventListener('abort', off); try { save(j) } catch { /* 已关闭 */ } }
}
export function cancelJob(id: string, itemId?: string): void { const a = active.get(id); if (!a) return; if (itemId) a.items.get(itemId)?.abort(); else a.ac.abort() }
export function cancelAll(): void { for (const a of active.values()) a.ac.abort() }
/** 只重跑没有成功的项 */
export function retryJob(id: string): Job {
  if (active.has(id)) throw new Error(tx`任务正在运行`)
  const j = getJob(id); if (j.status === 'succeeded') return j
  fs.mkdirSync(j.stagingDir, { recursive: true }); void drive(j); return j
}
export function deleteJob(id: string): void { if (active.has(id)) throw new Error(tx`请先取消正在运行的任务`); const j = getJob(id); db().deleteJob(id); if (path.dirname(j.stagingDir) === stagingRoot()) fs.rmSync(j.stagingDir, { recursive: true, force: true }) }
/** 上次退出时没做完的任务标记为中断，由用户决定是否继续 */
export function recoverJobs(): void {
  for (const j of db().jobs()) {
    if (j.status !== 'running' && j.status !== 'pending') continue
    for (const i of j.items) if (i.status !== 'succeeded') { i.status = i.status === 'running' ? 'failed' : 'canceled'; i.progress = undefined; if (i.status === 'failed') i.error = tx`软件退出时中断，可以继续` }
    j.status = 'failed'; db().saveJob(j); handlers[j.kind]?.failed?.(j)
  }
}
