import { create } from 'zustand'
import { getLang, tx, type Lang } from '@shared/i18n'
import type { AgentProfile, AgentStatus, Archetype, Card, CardDraft, ChatMessage, FileBacked, Job, KnowledgeDoc, OrganizeState, Problem, Settings, Subject, SubjectData, TaskKind, Transcript } from '@shared/types'
import { api } from './api'

export type Sel = { kind: 'home' } | { kind: 'doc'; id: string; sec?: string } | { kind: 'problem'; id: string } | { kind: 'raw'; id: string; page?: number } | { kind: 'organize'; id: string }
export type Tab = 'study' | 'graph' | 'arch'
interface EntityMap { transcript: Transcript; doc: KnowledgeDoc; problem: Problem; card: Card; archetype: Archetype }
const KEY = { transcript: 'transcripts', doc: 'docs', problem: 'problems', card: 'cards', archetype: 'archetypes' } as const
export type EntityType = keyof typeof KEY
export interface Conflict { type: EntityType; mine: FileBacked; disk: string; resolve(keep: 'mine' | 'disk'): void }
export type Modal = { kind: 'settings'; page?: string } | { kind: 'import'; files?: string[] } | { kind: 'capture'; image?: Uint8Array } | { kind: 'history' } | { kind: 'draft'; draft: CardDraft; from?: { sessionId: string; messageId: string; index: number } } | { kind: 'card'; id: string; append?: CardDraft } | { kind: 'consent'; what: string; resolve(r: { ok: boolean; always: boolean }): void } | { kind: 'conflict'; c: Conflict } | { kind: 'confirm'; title: string; body?: string; ok: string; danger?: boolean; resolve(ok: boolean): void } | { kind: 'pages'; rawId?: string; capture?: string; page?: number } | { kind: 'redo'; rawId: string }
export interface Stream { text: string; status?: string }

interface State {
  ready: boolean; platform: string; version: string; defaultVault: string
  settings: Settings; vault: { root: string; readonly?: string } | null; subjects: Subject[]; agents: AgentStatus[] | null
  data: SubjectData | null; jobs: Job[]; organizes: OrganizeState[]
  tab: Tab; sel: Sel; card: string | null; arch: string | null; focusChain: boolean
  modals: Modal[]; toasts: { id: number; text: string; bad?: boolean }[]
  streams: Record<string, Stream>; chatDone: { sessionId: string; m?: ChatMessage; error?: string; n: number } | null; captureStatus: string
  install: { message: string; percent?: number; error?: string; done?: boolean } | null; login: { output: string; ok?: boolean; done?: boolean } | null
}
const get = () => useStore.getState(), set = (p: Partial<State>) => useStore.setState(p)
export const useStore = create<State>(() => ({
  ready: false, platform: '', version: '', defaultVault: '', settings: null as never, vault: null, subjects: [], agents: null, data: null, jobs: [], organizes: [],
  tab: 'study', sel: { kind: 'home' }, card: null, arch: null, focusChain: false, modals: [], toasts: [], streams: {}, chatDone: null, captureStatus: '', install: null, login: null
}))

let tid = 0
export function toast(text: string, bad = false): void { const id = ++tid; set({ toasts: [...get().toasts.slice(-3), { id, text, bad }] }); setTimeout(() => dropToast(id), bad ? 9000 : 3500) }
export const dropToast = (id: number): void => set({ toasts: get().toasts.filter(t => t.id !== id) })
/** 执行一个操作，失败时提示原因 */
export async function run<T>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> { try { const r = await fn(); if (ok) toast(ok); return r } catch (e) { toast((e as Error).message, true); return undefined } }
export const open = (m: Modal): void => set({ modals: [...get().modals, m] })
export const close = (m?: Modal): void => set({ modals: m ? get().modals.filter(x => x !== m) : get().modals.slice(0, -1) })
export const confirm = (title: string, ok: string, body?: string, danger = false): Promise<boolean> => new Promise(resolve => open({ kind: 'confirm', title, ok, body, danger, resolve }))
export const patch = set

let seq = 0
export async function reload(): Promise<void> {
  const id = get().data?.subject.id ?? get().subjects[0]?.id; if (!id) return
  const n = ++seq, [data, organizes] = await Promise.all([api.subjectData(id), api.organizes(id)]); if (n === seq) set({ data, organizes })
}
export async function openSubject(id: string): Promise<void> { seq++; const [data, organizes] = await Promise.all([api.subjectData(id), api.organizes(id)]); set({ data, organizes, sel: { kind: 'home' }, card: null, arch: null }); try { localStorage.setItem('subject', id) } catch { /* 仅为方便 */ } }
export async function boot(): Promise<void> {
  const i = await api.init(); set({ settings: i.settings, vault: i.vault, subjects: i.subjects, platform: i.platform, version: i.version, defaultVault: i.defaultVault, data: null, organizes: [], jobs: i.vault ? await api.jobs() : [] })
  let last: string | null = null; try { last = localStorage.getItem('subject') } catch { /* 忽略 */ }
  const s = i.subjects.find(x => x.id === last) ?? i.subjects[0]; if (s) await openSubject(s.id); set({ ready: true })
  if (s && new URLSearchParams(location.search).has('settings')) { history.replaceState(null, '', `?lang=${getLang()}`); open({ kind: 'settings' }) }
  void refreshAgents()
}
export async function refreshAgents(): Promise<AgentStatus[]> { const agents = await api.detectAgents().catch(() => []); set({ agents }); return agents }
export async function saveSettings(p: Partial<Settings>): Promise<void> { set({ settings: { ...get().settings, ...p } }); set({ settings: await api.patchSettings(p) }) }

let timer: ReturnType<typeof setTimeout> | undefined
export function listen(): () => void {
  return window.bridge.onEvent(e => {
    const s = get()
    if (e.type === 'subject-changed') { void api.subjects().then(subjects => set({ subjects })).catch(() => {}); if (e.subjectId === s.data?.subject.id) { clearTimeout(timer); timer = setTimeout(() => void reload().catch(() => {}), 60) } }
    else if (e.type === 'job') {
      const old = s.jobs.find(j => j.id === e.job.id); set({ jobs: old ? s.jobs.map(j => (j.id === e.job.id ? e.job : j)) : [e.job, ...s.jobs] })
      if (old && old.status !== e.job.status && ['succeeded', 'failed'].includes(e.job.status)) toast(e.job.status === 'succeeded' ? tx`完成：${e.job.title}` : tx`没有完成：${e.job.title}`, e.job.status === 'failed')
    } else if (e.type === 'organize') {
      const rest = s.organizes.filter(o => o.id !== e.state.id); if (e.state.subjectId === s.data?.subject.id) set({ organizes: e.state.stage === 'done' ? rest : [e.state, ...rest] })
      if (e.state.stage === 'done' && s.sel.kind === 'organize' && s.sel.id === e.state.id) set({ sel: { kind: 'home' } })
    } else if (e.type === 'chat') {
      if (e.sessionId === 'capture') return set({ captureStatus: e.status ?? '' })
      const cur = s.streams[e.sessionId] ?? { text: '' }
      if (e.done || e.error) { const { [e.sessionId]: _, ...rest } = s.streams; set({ streams: rest, chatDone: { sessionId: e.sessionId, m: e.done, error: e.error, n: (s.chatDone?.n ?? 0) + 1 } }) }
      else set({ streams: { ...s.streams, [e.sessionId]: { text: cur.text + (e.delta ?? ''), status: e.delta ? undefined : (e.status ?? cur.status) } } })
    } else if (e.type === 'install') { set({ install: e }); if (e.done) void refreshAgents() }
    else if (e.type === 'login') { set({ login: { output: (s.login?.output ?? '') + e.output, done: e.done, ok: e.ok } }); if (e.done) void refreshAgents() }
  })
}

// ---------- 保存内容 ----------
const queue = new Map<string, Promise<unknown>>()
const TEXT = ['title', 'summaryFormula', 'body', 'stem', 'solution', 'myMethod', 'trigger', 'method', 'canonicalSolution']
export const entityText = (e: FileBacked): string => { const x = e as unknown as Record<string, string>; return TEXT.filter(k => x[k]).map(k => x[k]).join('\n\n') }
/**
 * 修改一项内容。始终基于最新版本，同一项的多次保存依次执行；文件被外部改过时由用户决定。
 * base 是开始编辑时的内容：没改动的字段沿用最新值，双方都改过的正文交给用户选择。
 */
export function update<T extends EntityType>(type: T, id: string, p: Partial<EntityMap[T]>, base?: Partial<EntityMap[T]>): Promise<void> {
  const next = (queue.get(id) ?? Promise.resolve()).then(async () => {
    const d = get().data; if (!d) return
    const cur = (d[KEY[type]] as unknown as EntityMap[T][]).find(x => x.id === id); if (!cur) return
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), was = base as Record<string, unknown> | undefined, now = cur as unknown as Record<string, unknown>
    const changes = Object.entries(p).filter(([k, v]) => !was || !(k in was) || !same(v, was[k])); if (!changes.length) return
    const mine = { ...cur, ...Object.fromEntries(changes) } as EntityMap[T], put = (e: EntityMap[T]) => { seq++; const x = get().data; if (x?.subject.id === d.subject.id) set({ data: { ...x, [KEY[type]]: (x[KEY[type]] as FileBacked[]).map(o => (o.id === id ? e : o)) } }) }
    if (was && changes.some(([k, v]) => TEXT.includes(k) && k in was && !same(now[k], was[k]) && !same(now[k], v)) && (await new Promise<'mine' | 'disk'>(resolve => open({ kind: 'conflict', c: { type, mine, disk: entityText(cur), resolve } }))) === 'disk') return
    const r = await api.save(d.subject.id, type, mine); if ('entity' in r) return put(r.entity as EntityMap[T])
    const keep = await new Promise<'mine' | 'disk'>(resolve => open({ kind: 'conflict', c: { type, mine, disk: r.conflict, resolve } }))
    if (keep === 'mine') { const f = await api.save(d.subject.id, type, mine, true); if ('entity' in f) put(f.entity as EntityMap[T]) } else await reload()
  }).catch(e => { toast(tx`没有保存：${(e as Error).message}`, true) })
  queue.set(id, next); return next
}

/** 切换语言后重新载入界面；后台任务在主进程里，不受影响 */
export async function switchLanguage(language: Lang): Promise<void> {
  if (language === getLang()) return
  const typing = [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input[type=password]')].some(x => !x.readOnly && x.value.trim())
  if (typing && !(await confirm(tx`切换界面语言？`, tx`切换`, tx`界面会重新载入，正在填写但还没有保存的内容会丢失。`))) return
  await Promise.all(queue.values()); await api.patchSettings({ language }); location.search = `?lang=${language}&settings=1`
}

// ---------- 导航 ----------
export const go = (sel: Sel): void => set({ tab: 'study', sel })
export const showCard = (id: string, chain = true): void => set({ tab: 'graph', card: id, focusChain: chain })
export const showArch = (id: string): void => set({ tab: 'arch', arch: id })

// ---------- agent 可用性与数据外发确认 ----------
export function profileOf(task: TaskKind): AgentProfile | undefined { const s = get().settings, id = s.taskProfiles[task] ?? s.defaultProfileId; return s.profiles.find(p => p.id === id) ?? s.profiles.find(p => p.id === s.defaultProfileId) }
/** 内容发给谁。id 用来记录授权，不随界面语言变化 */
function receiver(p: AgentProfile): { id: string; who: string } { if (p.auth === 'api_key' && p.baseUrl) { let who = p.baseUrl; try { who = new URL(p.baseUrl).host } catch { /* 原样显示 */ } return { id: who, who } } const who = p.agent === 'claude-code' ? 'Anthropic' : 'OpenAI'; const name = p.agent === 'claude-code' ? 'Claude Code' : 'Codex'
  return p.auth === 'agent_login' && p.install === 'system' ? { id: `${who}（或你在 ${name} 中配置的服务商）`, who: tx`${who}（或你在 ${name} 中配置的服务商）` } : { id: who, who } }
async function consent(key: string, what: string): Promise<boolean> {
  if (get().settings.consents.includes(key)) return true
  const { ok, always } = await new Promise<{ ok: boolean; always: boolean }>(resolve => open({ kind: 'consent', what, resolve })); if (ok && always) await saveSettings({ consents: [...get().settings.consents, key] }); return ok
}
/** 使用 AI 功能前调用：没有配置时打开设置；用户没有勾选“不再询问”时，每次发送前征求同意 */
export async function needAgent(...tasks: TaskKind[]): Promise<boolean> {
  const asked = new Set<string>() // 一次操作会用到多项任务，同一个接收方只问一遍
  for (const t of tasks) {
    const p = profileOf(t); if (!p) { toast(tx`还没有可用的 agent，请先设置一个`, true); open({ kind: 'settings', page: 'agent' }); return false }
    const { id, who } = receiver(p), key = `agent:${p.agent}:${id}`; if (asked.has(key)) continue; asked.add(key); if (!(await consent(key, tx`${p.agent === 'claude-code' ? 'Claude Code' : 'Codex'} 会在你的电脑上运行，读取任务所需的资料、题目和对话，并把内容发送给 ${who} 处理。处理资料时它可以执行命令，会在单独的临时文件夹中运行。`))) return false
  }
  return true
}
/** 没有配置 agent 时直接返回 false，不打扰用户 */
export const mayUseAgent = async (...tasks: TaskKind[]): Promise<boolean> => get().settings.profiles.length > 0 && needAgent(...tasks)
/** 生成题目之后会用到的任务：挂知识点、检查原卷答案、解答 */
export const problemTasks = (): TaskKind[] => { const s = get().settings; return ['organize', ...(s.autoSolve ? ['solve' as const, ...(s.modelVerify ? ['verify' as const] : [])] : [])] }
export async function needMineru(): Promise<boolean> {
  if (!get().settings.mineru.hasToken) { toast(tx`还没有填写 MinerU Token`, true); open({ kind: 'settings', page: 'transcribe' }); return false }
  let who = 'MinerU'; try { who = new URL(get().settings.mineru.baseUrl).host } catch { /* 使用默认名称 */ }
  return consent(`mineru:${who}`, tx`所选的资料文件会完整上传到 ${who} 识别，结果再下载回来。`)
}
/** 题目标签按别名归并后显示 */
export const tagOf = (t: string): string => get().data?.subject.tagAliases[t] ?? t
