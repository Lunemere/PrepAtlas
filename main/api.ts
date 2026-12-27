import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, dialog, Menu, shell, type MenuItemConstructorOptions, type OpenDialogOptions } from 'electron'
import { tx } from '@shared/i18n'
import type { AgentProfile, ArchetypeChange, ArchetypeDraft, CapturedProblem, Card, CardDraft, CardSource, Engine, FileBacked, ImportResult, Job, LinkSuggestion, MenuItem, Outline, Partition, Problem, RawFile, Relation, Settings, Staged, SubjectData, Transcript } from '@shared/types'
import * as agent from './agent'
import { builtinClaude, installClaude, uninstallClaude } from './agent/install'
import { Db } from './library/db'
import { getIssues, inspect, saveIssues, startTranscribe } from './materials/transcribe'
import * as jobs from './core/jobs'
import { exportLogs, log } from './core/log'
import { testMineru } from './materials/mineru'
import { getSecret, getSettings, patchSettings, setSecret } from './core/settings'
import { addProblem, capture } from './study/capture'
import { addCard, connectCards, makeCards, resolveSuggestion, suggestEdges, suggestLinks } from './study/cards'
import { activeChats, distill, sendChat, stopChat } from './study/chat'
import * as org from './study/organize'
import * as playbooks from './study/playbooks'
import { findDuplicate, followTranscript, importProblems, readPaper, setAnswerOf } from './study/problems'
import { startSolve } from './study/solve'
import { changed, db, emit, state, vault } from './core/state'
import { now, sha } from './core/util'
import { ConflictError, Vault, type EntityType } from './library/vault'

const win = () => BrowserWindow.getAllWindows().find(w => w.isVisible()) ?? BrowserWindow.getAllWindows()[0]!
const pick = async (o: OpenDialogOptions): Promise<string[]> => { const r = await dialog.showOpenDialog(win(), o); return r.canceled ? [] : r.filePaths }
const publicSettings = (): Settings => { const s = getSettings(); return { ...s, profiles: s.profiles.map(p => ({ ...p, hasKey: !!getSecret(`profile:${p.id}`) })), mineru: { ...s.mineru, hasToken: !!getSecret('mineru') } } }

export function closeVault(): void { jobs.cancelAll(); state.vault?.close(); state.db?.close(); state.vault = undefined; state.db = undefined }
export function openVault(root: string): void {
  if (!fs.existsSync(root)) throw new Error(tx`找不到这个文件夹，可能已被移动或所在磁盘未连接`)
  if (state.vault?.root === root) return
  if (jobs.isBusy()) throw new Error(tx`有任务正在运行，请先等待完成或取消`)
  closeVault(); const id = sha(path.resolve(root)).slice(0, 16)
  const d = new Db(path.join(app.getPath('userData'), 'index', `${id}.sqlite`))
  try { state.vault = new Vault(root, d, changed, path.join(app.getPath('userData'), 'backups', id)); state.db = d } catch (e) { d.close(); throw e }
  state.vault.startWatching(); jobs.recoverJobs(); patchSettings({ vaultPath: root }); log('info', 'vault.open', { readonly: !!state.vault.readonly })
}
const vaultInfo = () => (state.vault ? { root: state.vault.root, readonly: state.vault.readonly } : null)
let installing: AbortController | null = null

type Saved<T> = { entity: T } | { conflict: string }
/** 渲染进程只能调用这里列出的方法 */
export const handlers = {
  // ---------- 启动与资料库 ----------
  init: () => ({ settings: publicSettings(), vault: vaultInfo(), subjects: state.vault?.subjects() ?? [], version: app.getVersion(), platform: process.platform, defaultVault: path.join(app.getPath('documents'), 'PrepAtlas') }),
  chooseFolder: async () => (await pick({ title: tx`选择资料库文件夹`, properties: ['openDirectory', 'createDirectory'] }))[0] ?? null,
  openVault: (root: string, create = false) => { if (create) fs.mkdirSync(root, { recursive: true }); openVault(root); return vaultInfo() },
  subjects: () => vault().subjects(),
  createSubject: (name: string) => vault().createSubject(name),
  renameSubject: (id: string, name: string) => { if (!name.trim()) throw new Error(tx`请填写科目名称`); vault().updateSubject(id, m => { m.name = name.trim() }); changed(id) },
  subjectData: (id: string): SubjectData => vault().data(id),
  rebuildIndex: () => { vault().rebuild(); return db().counts() },
  changesets: () => vault().changesets(),
  undo: (id: string, force: boolean) => { const r = vault().undo(id, force); if (!r.conflicts.length) for (const s of vault().subjects()) changed(s.id); return r },
  backups: () => vault().backups(),
  restoreBackup: (name: string) => { vault().restore(name); for (const s of vault().subjects()) changed(s.id) },
  exportVault: async () => { const d = (await pick({ title: tx`选择导出位置`, properties: ['openDirectory', 'createDirectory'] }))[0]; if (!d) return null; const dest = path.join(d, `PrepAtlas-${now().slice(0, 19).replace(/[:T]/g, '-')}`); if (dest.startsWith(vault().root + path.sep)) throw new Error(tx`请选择资料库以外的位置`); await fs.promises.cp(vault().root, dest, { recursive: true, filter: f => path.basename(f) !== 'lock.json' }); return dest },
  exportLogs: async () => { const r = await dialog.showSaveDialog(win(), { defaultPath: 'prepatlas-log.txt' }); if (r.canceled || !r.filePath) return null; exportLogs(r.filePath); return r.filePath },
  /** 在鼠标位置弹出右键菜单，返回选中项的 id，没有选则返回 null */
  menu: (items: MenuItem[]) => new Promise<string | null>(resolve => {
    const build = (list: MenuItem[]): MenuItemConstructorOptions[] => list.map(i => (i.separator ? { type: 'separator' } : { label: i.label!.replace(/&/g, '&&'), ...(i.checked !== undefined && { type: 'radio', checked: i.checked }), ...(i.submenu ? { submenu: build(i.submenu) } : { click: () => resolve(i.id!) }) }))
    // 有的系统先通知菜单关闭，再通知选中了哪一项
    Menu.buildFromTemplate(build(items)).popup({ window: win(), callback: () => setTimeout(() => resolve(null), 200) })
  }),
  reveal: (rel: string) => { const f = path.join(vault().root, rel); if (path.relative(vault().root, f).startsWith('..')) throw new Error(tx`无效路径`); shell.showItemInFolder(f) },

  // ---------- 设置与 agent ----------
  patchSettings: (p: Partial<Settings>) => {
    const { vaultPath: _v, profiles, mineru, ...rest } = p
    patchSettings({ ...rest, ...(profiles && { profiles: profiles.map(({ hasKey: _, ...x }) => x) }), ...(mineru && { mineru: { ...mineru, hasToken: false } }) })
    if (profiles) for (const id of Object.values(getSettings().taskProfiles)) if (!profiles.some(x => x.id === id)) patchSettings({ taskProfiles: Object.fromEntries(Object.entries(getSettings().taskProfiles).filter(([, v]) => v !== id)) })
    return publicSettings()
  },
  setProfileKey: (id: string, key: string | null) => { setSecret(`profile:${id}`, key?.trim() || null); return publicSettings() },
  setMineruToken: (t: string | null) => { setSecret('mineru', t?.trim() || null); return publicSettings() },
  testMineru: (baseUrl: string, t?: string) => testMineru(baseUrl, t?.trim() || undefined),
  detectAgents: () => agent.detectAgents(),
  chooseAgentPath: async () => (await pick({ title: tx`选择 agent 程序`, properties: ['openFile'] }))[0] ?? null,
  testProfile: (p: AgentProfile, key?: string) => agent.testProfile(p, key?.trim() || undefined),
  installAgent: () => {
    if (installing) throw new Error(tx`正在安装`); const ac = (installing = new AbortController())
    void installClaude((message, percent) => emit({ type: 'install', message, percent }), ac.signal).then(() => emit({ type: 'install', message: tx`安装完成`, percent: 100, done: true }), e => emit({ type: 'install', message: tx`安装没有完成`, done: true, error: (e as Error).message })).finally(() => { installing = null })
  },
  cancelInstall: () => installing?.abort(),
  uninstallAgent: () => { if (jobs.isBusy() || activeChats().length) throw new Error(tx`有任务正在使用 agent，请先等待完成`); uninstallClaude(); return !builtinClaude() },
  login: (install: 'builtin' | 'system', kind: 'claudeai' | 'console') => agent.startLogin(install, kind, output => emit({ type: 'login', output }), ok => emit({ type: 'login', output: '', done: true, ok })),
  loginInput: (code: string) => agent.loginInput(code),
  cancelLogin: () => agent.cancelLogin(),

  // ---------- 导入与转写 ----------
  pickFiles: () => pick({ title: tx`选择资料`, properties: ['openFile', 'multiSelections'], filters: [{ name: tx`资料`, extensions: ['pdf', 'docx', 'pptx', 'png', 'jpg', 'jpeg'] }] }),
  inspectFiles: (files: string[]) => Promise.all(files.map(async f => ({ path: f, name: path.basename(f), ...(await inspect(f)) }))),
  importFiles: (subjectId: string, files: { path: string; partition: Partition; answerOf?: string }[]) => {
    // answerOf 可以是已有原件的 id，也可以是同一批里另一个文件的路径
    const ids = new Map<string, string>(), out: { file: RawFile; duplicate: boolean }[] = []
    for (const f of [...files].sort((a, b) => Number(!!a.answerOf) - Number(!!b.answerOf))) { const r = vault().addRaw(subjectId, f.path, f.partition, f.answerOf && (ids.get(f.answerOf) ?? f.answerOf)); ids.set(f.path, r.file.id); out.push(r) }
    changed(subjectId); return out
  },
  /** 换用另一个版本的转写稿 */
  useTranscript: (subjectId: string, rawId: string, transcriptId: string) => { const v = vault(), before = readPaper(subjectId, rawId); v.changeset(tx`更换转写版本`, () => { v.updateSubject(subjectId, m => { const r = m.rawFiles.find(x => x.id === rawId); if (r) r.activeTranscriptId = transcriptId }); followTranscript(subjectId, before) }); changed(subjectId) },
  setAnswerOf: (subjectId: string, rawId: string, target: string | null, ai: boolean) => setAnswerOf(subjectId, rawId, target ?? undefined, ai),
  removeRaw: (subjectId: string, id: string) => { const v = vault(), r = v.subject(subjectId).rawFiles.find(x => x.id === id); if (!r) return; v.updateSubject(subjectId, m => { m.rawFiles = m.rawFiles.filter(x => x.id !== id); for (const x of m.rawFiles) if (x.answerOf === id) delete x.answerOf }); return shell.trashItem(path.join(v.dir(subjectId), r.path)).catch(() => {}).then(() => changed(subjectId)) },
  transcribe: (subjectId: string, rawIds: string[], engine: Engine) => startTranscribe(subjectId, rawIds, engine),
  issues: (transcriptId: string) => getIssues(transcriptId),
  setIssues: (transcriptId: string, v: ReturnType<typeof getIssues>) => saveIssues(transcriptId, v),
  /** 确认转写稿。作业和试卷同时生成题目；ai 表示可以接着让 AI 标注和解答 */
  checkTranscript: (subjectId: string, id: string, ai: boolean): ImportResult | null => { const v = vault(), t = v.get(subjectId, 'transcript', id); if (!t.checked) v.changeset(tx`确认转写稿`, () => v.update(subjectId, 'transcript', id, x => { x.checked = true })); changed(subjectId); return importProblems(subjectId, t.rawFileId, ai) },

  // ---------- 整理 ----------
  organizes: (subjectId: string) => org.organizes(subjectId),
  startOrganize: (subjectId: string, ids: string[]) => org.startOrganize(subjectId, ids),
  confirmOutline: (id: string, o: Outline) => org.confirmOutline(id, o),
  updateStaged: (id: string, s: Staged) => org.updateStaged(id, s),
  commitOrganize: (id: string) => org.commitOrganize(id),
  discardOrganize: (id: string) => org.discardOrganize(id),
  jobs: () => db().jobs(),
  cancelJob: (id: string, itemId?: string) => jobs.cancelJob(id, itemId),
  retryJob: (id: string) => jobs.retryJob(id),
  deleteJob: (id: string) => jobs.deleteJob(id),

  // ---------- 内容 ----------
  save: <T extends FileBacked>(subjectId: string, type: EntityType, e: T, force = false): Saved<T> => { try { const rawId = type === 'transcript' ? (e as unknown as Transcript).rawFileId : '', before = rawId ? readPaper(subjectId, rawId) : null, r = vault().save(type, e as never, force) as unknown as T; if (before) vault().changeset(tx`题目跟随转写稿更新`, () => followTranscript(subjectId, before)); changed(subjectId); return { entity: r } } catch (x) { if (x instanceof ConflictError) return { conflict: x.disk }; throw x } },
  remove: (subjectId: string, type: 'problem' | 'card' | 'archetype' | 'doc', id: string) => { vault().remove(subjectId, type, id); changed(subjectId) },
  capture: (subjectId: string, png: Uint8Array, engine: Engine) => capture(subjectId, png, engine, m => emit({ type: 'chat', sessionId: 'capture', status: m })),
  findDuplicate: (subjectId: string, text: string) => findDuplicate(subjectId, text) ?? null,
  addProblem: (subjectId: string, c: CapturedProblem): Problem => addProblem(subjectId, c),
  solve: (subjectId: string, ids: string[]): Job | null => startSolve(subjectId, ids),

  // ---------- 对话 ----------
  createChat: (subjectId: string, kind: 'general' | 'problem', title: string, problemId?: string) => { const c = vault().createChat(subjectId, kind, title, problemId); changed(subjectId); return c },
  chat: (subjectId: string, id: string) => ({ ...vault().chat(subjectId, id), busy: activeChats().includes(id) }),
  sendChat: (subjectId: string, id: string, text: string) => sendChat(subjectId, id, text),
  stopChat: (id: string) => stopChat(id),
  distill: (subjectId: string, id: string) => distill(subjectId, id),

  // ---------- 卡片与图谱 ----------
  makeCards: (subjectId: string, text: string, source: CardSource) => makeCards(subjectId, text, source),
  addCard: (subjectId: string, d: CardDraft, from?: { sessionId: string; messageId: string; index: number }): { card: Card; warnings: string[] } => addCard(subjectId, d, from),
  connect: (subjectId: string, from: string, to: string, relation: Relation, label: string) => { connectCards(subjectId, from, to, relation, label); changed(subjectId) },
  disconnect: (subjectId: string, from: string, to: string) => { vault().update(subjectId, 'card', from, c => { c.edges = c.edges.filter(e => e.to !== to) }); changed(subjectId) },
  saveBoard: (subjectId: string, b: SubjectData['board']) => vault().saveBoard(subjectId, b),
  suggestEdges: (subjectId: string) => suggestEdges(subjectId),
  findLinks: (subjectId: string, scope: { cardId?: string; problemIds?: string[]; archetypeId?: string }) => suggestLinks(subjectId, scope).then(() => {}),
  resolveSuggestion: (subjectId: string, s: LinkSuggestion, accept: boolean) => resolveSuggestion(subjectId, s, accept),
  linkCard: (subjectId: string, cardId: string, type: 'problem' | 'archetype', id: string, on: boolean) => { vault().update(subjectId, 'card', cardId, c => { c.links = c.links.filter(l => l.id !== id); if (on) c.links.push({ type, id, origin: 'manual' }) }); changed(subjectId) },

  // ---------- 题型 ----------
  createArchetype: (subjectId: string, d: ArchetypeDraft) => playbooks.createArchetype(subjectId, d),
  attach: (subjectId: string, archetypeId: string, problemId: string, subIds: string[], note: string) => { const a = vault().update(subjectId, 'archetype', archetypeId, x => { x.problems = [...x.problems.filter(p => p.problemId !== problemId), { problemId, subQuestionIds: subIds, variationNote: note }] }); playbooks.inheritLinks(subjectId, a); changed(subjectId) },
  detach: (subjectId: string, archetypeId: string, problemId: string) => { vault().update(subjectId, 'archetype', archetypeId, x => { if (x.canonical.problemId === problemId) throw new Error(tx`这是示例题，请先改选示例题`); x.problems = x.problems.filter(p => p.problemId !== problemId) }); changed(subjectId) },
  startArchetypes: (subjectId: string, problemIds: string[], tags: string[]) => playbooks.startArchetypes(subjectId, problemIds, tags),
  archetypeChanges: (jobId: string) => playbooks.archetypeChanges(jobs.getJob(jobId)),
  applyArchetypeChanges: (subjectId: string, jobId: string, c: ArchetypeChange[]) => playbooks.applyArchetypeChanges(subjectId, jobs.getJob(jobId), c),
  setTagAlias: (subjectId: string, from: string, to: string | null) => { vault().updateSubject(subjectId, m => { if (to) playbooks.mergeAlias(m.tagAliases, from, to); else delete m.tagAliases[from] }); changed(subjectId) }
}
export type Handlers = typeof handlers
