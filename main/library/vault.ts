import fs from 'node:fs'
import path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import { tx } from '@shared/i18n'
import { archetypeFormat, cardFormat, docFormat, problemFormat, transcriptFormat } from '@shared/format'
import type { Archetype, BackupInfo, BoardNode, Card, ChangesetInfo, ChatInfo, ChatMessage, ChatSession, FileBacked, KnowledgeDoc, Problem, RawFile, Subject, SubjectData, SubjectMeta, Transcript } from '@shared/types'
import { DIRECTED } from '@shared/types'
import type { Db } from './db'
import { atomicWrite, inside, newId, now, posix, readJson, readText, safeName, sha, uniquePath, writeJson } from '../core/util'

export const VAULT_VERSION = 1
const DIRS = { transcript: '01_transcripts', doc: '02_knowledge_docs', problem: '03_problems', card: '04_cards', archetype: '05_archetypes' } as const
export type EntityType = keyof typeof DIRS
interface EntityMap { transcript: Transcript; doc: KnowledgeDoc; problem: Problem; card: Card; archetype: Archetype }
type New<T extends EntityType> = Omit<EntityMap[T], 'path' | 'hash'>
const FORMAT = { transcript: transcriptFormat, doc: docFormat, problem: problemFormat, card: cardFormat, archetype: archetypeFormat } as unknown as { [K in EntityType]: { parse(t: string): New<K>; stringify(e: New<K>): string } }

/** 磁盘上的文件在打开后被其他程序改过 */
export class ConflictError extends Error { constructor(public path: string, public disk: string) { super(tx`文件已被其他程序修改`) } }
interface Change { path: string; before: string | null; afterHash: string | null }
interface Changeset { id: string; label: string; at: string; files: Change[]; undone?: boolean }

export class Vault {
  readonly?: string
  private watcher?: FSWatcher
  private selfWrites = new Map<string, string | null>()
  private recording: Changeset | null = null
  private broken = new Map<string, { path: string; error: string }[]>()

  constructor(readonly root: string, private db: Db, private onChange: (subjectId: string) => void, private backupDir: string) {
    if (!fs.statSync(root).isDirectory()) throw new Error(tx`所选位置不是文件夹`)
    const meta = path.join(root, '.prepatlas', 'vault.json'), info = readJson<{ version: number } | null>(meta, null)
    if (!info) writeJson(meta, { version: VAULT_VERSION, createdAt: now() })
    else if (info.version > VAULT_VERSION) this.readonly = tx`这个资料库由更新版本的 PrepAtlas 创建，当前只能查看。请升级软件。`
    if (!this.readonly) this.lock()
  }

  // ---------- 单实例锁 ----------
  private get lockFile() { return path.join(this.root, '.prepatlas', 'lock.json') }
  private lock(): void {
    const l = readJson<{ pid: number; host: string } | null>(this.lockFile, null), host = process.env.COMPUTERNAME ?? process.env.HOSTNAME ?? ''
    if (l && l.pid !== process.pid && l.host === host) {
      let alive = true; try { process.kill(l.pid, 0) } catch (e) { alive = (e as NodeJS.ErrnoException).code === 'EPERM' }
      if (alive) { this.readonly = tx`这个资料库已在另一个窗口中打开，这里只能查看。`; return }
    }
    writeJson(this.lockFile, { pid: process.pid, host, at: now() })
  }
  close(): void { void this.watcher?.close(); if (!this.readonly) fs.rmSync(this.lockFile, { force: true }) }

  startWatching(): void {
    const timers = new Map<string, NodeJS.Timeout>()
    const hit = (f: string) => {
      const rel = posix(path.relative(this.root, f)), base = path.basename(f)
      if (base.startsWith('.~') || rel.startsWith('.prepatlas') || !/\.(md|json)$/.test(base)) return
      if (this.selfWrites.has(rel)) {
        const h = fs.existsSync(f) ? sha(readText(f)) : null
        if (this.selfWrites.get(rel) === h) return
        this.selfWrites.delete(rel)
      }
      const folder = rel.split('/')[0]!, id = this.subjects().find(s => s.folder === folder)?.id
      if (!id) return
      clearTimeout(timers.get(id)); timers.set(id, setTimeout(() => this.onChange(id), 250))
    }
    this.watcher = watch(this.root, { ignoreInitial: true, depth: 4, ignored: p => /[\\/](\.prepatlas|\.git|00_raw)([\\/]|$)/.test(p), awaitWriteFinish: { stabilityThreshold: 200 } })
    this.watcher.on('add', hit).on('change', hit).on('unlink', hit).on('error', () => {})
  }

  // ---------- 底层写入：全部经过这里，才能记录变更集 ----------
  private writable(): void { if (this.readonly) throw new Error(this.readonly) }
  private put(rel: string, text: string): string {
    this.writable(); this.dailyBackup()
    const f = inside(this.root, rel), h = sha(text)
    this.record(rel, h); this.selfWrites.set(rel, h); atomicWrite(f, text); return h
  }
  private del(rel: string): void { this.writable(); this.dailyBackup(); const f = inside(this.root, rel); if (!fs.existsSync(f)) return; this.record(rel, null); this.selfWrites.set(rel, null); fs.rmSync(f) }
  private record(rel: string, afterHash: string | null): void {
    if (!this.recording) return
    const prev = this.recording.files.find(c => c.path === rel)
    if (prev) { prev.afterHash = afterHash; return }
    const f = inside(this.root, rel)
    this.recording.files.push({ path: rel, before: fs.existsSync(f) ? readText(f) : null, afterHash })
  }

  // ---------- 变更集与撤销 ----------
  private historyDir() { return path.join(this.root, '.prepatlas', 'history') }
  /** fn 必须是同步的；中途出错会恢复已写的文件 */
  changeset<T>(label: string, fn: () => T): T {
    if (this.recording) return fn()
    const cs: Changeset = (this.recording = { id: newId('cs'), label, at: now(), files: [] })
    try { const r = fn(); this.recording = null; if (cs.files.length) { writeJson(path.join(this.historyDir(), `${cs.id}.json`), cs); this.trimHistory() } return r }
    catch (e) { this.recording = null; for (const c of cs.files) if (c.before == null) this.del(c.path); else this.put(c.path, c.before); throw e }
  }
  private trimHistory(): void { const fsList = fs.readdirSync(this.historyDir()).filter(f => f.endsWith('.json')).sort(); for (const f of fsList.slice(0, -100)) fs.rmSync(path.join(this.historyDir(), f)) }
  changesets(): ChangesetInfo[] {
    if (!fs.existsSync(this.historyDir())) return []
    return fs.readdirSync(this.historyDir()).filter(f => f.endsWith('.json')).sort().reverse().slice(0, 50).map(f => { const c = readJson<Changeset>(path.join(this.historyDir(), f), null as never); return { id: c.id, label: c.label, at: c.at, files: c.files.length, undone: c.undone } })
  }
  undo(id: string, force = false): { conflicts: string[] } {
    this.writable()
    if (!/^cs_\w+$/.test(id)) throw new Error(tx`无效的变更记录`)
    const file = path.join(this.historyDir(), `${id}.json`), cs = readJson<Changeset | null>(file, null)
    if (!cs || cs.undone) throw new Error(tx`这次修改已经撤销过了`)
    const conflicts = cs.files.filter(c => { const f = inside(this.root, c.path); return (fs.existsSync(f) ? sha(readText(f)) : null) !== c.afterHash }).map(c => c.path)
    if (conflicts.length && !force) return { conflicts }
    this.changeset(tx`撤销：${cs.label}`, () => { for (const c of cs.files) if (c.before == null) this.del(c.path); else this.put(c.path, c.before) })
    writeJson(file, { ...cs, undone: true }); return { conflicts: [] }
  }

  // ---------- 科目 ----------
  subjects(): Subject[] {
    const out: Subject[] = []
    for (const d of fs.readdirSync(this.root, { withFileTypes: true })) {
      if (!d.isDirectory() || d.name.startsWith('.')) continue
      try { const m = readJson<SubjectMeta | null>(path.join(this.root, d.name, 'subject.json'), null); if (m?.id) out.push({ ...m, rawFiles: m.rawFiles ?? [], tagAliases: m.tagAliases ?? {}, folder: d.name }) } catch { /* 损坏的 subject.json 不影响其他科目 */ }
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }
  subject(id: string): Subject { const s = this.subjects().find(x => x.id === id); if (!s) throw new Error(tx`找不到这个科目，可能已被移动或删除`); return s }
  createSubject(name: string): Subject {
    this.writable(); name = name.trim(); if (!name) throw new Error(tx`请填写科目名称`)
    if (this.subjects().some(s => s.name === name)) throw new Error(tx`已有同名科目`)
    const folder = path.basename(uniquePath(this.root, safeName(name)))
    for (const d of ['00_raw/ppt', '00_raw/homework', '00_raw/past_exams', '00_raw/captures', '01_transcripts/assets', ...Object.values(DIRS), '06_workspace/chats']) fs.mkdirSync(path.join(this.root, folder, d), { recursive: true })
    const m: SubjectMeta = { id: newId('sub'), name, createdAt: now(), rawFiles: [], tagAliases: {} }
    this.put(`${folder}/subject.json`, JSON.stringify(m, null, 2) + '\n'); return { ...m, folder }
  }
  updateSubject(id: string, fn: (m: SubjectMeta) => void): Subject {
    const s = this.subject(id), { folder, ...m } = s; fn(m); this.put(`${folder}/subject.json`, JSON.stringify(m, null, 2) + '\n'); return { ...m, folder }
  }
  dir(id: string): string { return path.join(this.root, this.subject(id).folder) }

  // ---------- 实体 ----------
  list<T extends EntityType>(subjectId: string, type: T): EntityMap[T][] {
    const s = this.subject(subjectId), rel = `${s.folder}/${DIRS[type]}`, abs = path.join(this.root, rel), out: EntityMap[T][] = [], bad: { path: string; error: string }[] = [], seen = new Map<string, string>()
    if (fs.existsSync(abs)) for (const f of fs.readdirSync(abs).sort()) {
      if (!f.endsWith('.md') || f.startsWith('.')) continue
      const p = `${rel}/${f}`, st = fs.statSync(path.join(abs, f)), c = this.db.cached(p)
      let e: EntityMap[T]
      if (c && c.type === type && c.mtime === st.mtimeMs && c.size === st.size) e = JSON.parse(c.json) as EntityMap[T]
      else {
        try { const text = readText(path.join(abs, f)); e = { ...FORMAT[type].parse(text), path: p, hash: sha(text) } as unknown as EntityMap[T] } catch (err) { bad.push({ path: p, error: (err as Error).message }); continue }
        this.db.putEntity(subjectId, type, e, st.mtimeMs, st.size, linksOf(type, e))
      }
      if (seen.has(e.id)) { bad.push({ path: p, error: tx`id 与 ${seen.get(e.id)} 重复，已忽略此文件` }); continue }
      seen.set(e.id, f); out.push(e)
    }
    this.broken.set(`${subjectId}/${type}`, bad); return out
  }
  get<T extends EntityType>(subjectId: string, type: T, id: string): EntityMap[T] { const e = this.list(subjectId, type).find(x => x.id === id); if (!e) throw new Error(tx`内容不存在，可能已被删除或移动`); return e }
  create<T extends EntityType>(subjectId: string, type: T, e: New<T>, fileName: string): EntityMap[T] {
    const rel = `${this.subject(subjectId).folder}/${DIRS[type]}`, f = uniquePath(path.join(this.root, rel), `${safeName(fileName)}.md`), p = posix(path.relative(this.root, f))
    const hash = this.put(p, FORMAT[type].stringify(e)); return { ...e, path: p, hash } as unknown as EntityMap[T]
  }
  /** e.hash 是读取时的哈希；磁盘内容已变则抛出冲突，由用户决定 */
  save<T extends EntityType>(type: T, e: EntityMap[T], force = false): EntityMap[T] {
    const f = inside(this.root, e.path)
    if (!force) { if (!fs.existsSync(f)) throw new Error(tx`文件已被移动或删除`); const disk = readText(f); if (sha(disk) !== e.hash) throw new ConflictError(e.path, disk) }
    const text = FORMAT[type].stringify(e as never); FORMAT[type].parse(text)
    return { ...e, hash: this.put(e.path, text) }
  }
  update<T extends EntityType>(subjectId: string, type: T, id: string, fn: (e: EntityMap[T]) => void): EntityMap[T] { const e = structuredClone(this.get(subjectId, type, id)); fn(e); return this.save(type, e) }
  nextNo(subjectId: string, type: 'problem' | 'card' | 'archetype' | 'doc'): number {
    const re = { problem: /^P(\d+)/, card: /^C(\d+)/, archetype: /^A(\d+)/, doc: /^(\d+)/ }[type], d = path.join(this.dir(subjectId), DIRS[type])
    return 1 + Math.max(0, ...(fs.existsSync(d) ? fs.readdirSync(d) : []).map(f => Number(f.match(re)?.[1] ?? 0)))
  }
  remove(subjectId: string, type: 'problem' | 'card' | 'archetype' | 'doc', id: string): void {
    const e = this.get(subjectId, type, id)
    this.changeset(tx`删除${{ problem: tx`题目`, card: tx`知识卡`, archetype: tx`题型`, doc: tx`知识文档` }[type]}「${(e as { title: string }).title || (e as Problem).displayNo}」`, () => {
      if (type === 'problem') {
        const used = this.list(subjectId, 'archetype').filter(a => a.canonical.problemId === id)
        if (used.length) throw new Error(tx`这道题是题型「${used.map(a => a.title).join(tx`」「`)}」的示例题，请先为题型改选示例题`)
        for (const a of this.list(subjectId, 'archetype')) if (a.problems.some(p => p.problemId === id)) this.save('archetype', { ...a, problems: a.problems.filter(p => p.problemId !== id) })
      }
      if (type === 'doc') { const ids = new Set((e as KnowledgeDoc).sections.map(s => s.id)); for (const p of this.list(subjectId, 'problem')) if (p.sections.some(s => ids.has(s))) this.save('problem', { ...p, sections: p.sections.filter(s => !ids.has(s)) }) }
      for (const c of this.list(subjectId, 'card')) {
        if (c.id === id) continue
        const edges = c.edges.filter(x => x.to !== id), links = c.links.filter(x => x.id !== id)
        if (edges.length !== c.edges.length || links.length !== c.links.length) this.save('card', { ...c, edges, links })
      }
      this.del(e.path)
    })
  }

  data(subjectId: string): SubjectData {
    const r = this.db.tx(() => ({ transcripts: this.list(subjectId, 'transcript'), docs: this.list(subjectId, 'doc').sort((a, b) => a.order - b.order), problems: this.list(subjectId, 'problem').sort((a, b) => a.displayNo.localeCompare(b.displayNo, 'zh', { numeric: true })), cards: this.list(subjectId, 'card'), archetypes: this.list(subjectId, 'archetype').sort((a, b) => a.order - b.order) }))
    this.db.pruneEntities(subjectId, new Set(Object.values(r).flat().map((e: FileBacked) => e.path)))
    return { subject: this.subject(subjectId), ...r, board: this.board(subjectId), chats: this.chats(subjectId), suggestions: this.db.suggestions(subjectId), broken: Object.keys(DIRS).flatMap(t => this.broken.get(`${subjectId}/${t}`) ?? []) }
  }
  rebuild(): void { this.db.clearIndex(); for (const s of this.subjects()) this.data(s.id) }

  // ---------- 原件 ----------
  addRaw(subjectId: string, source: string, partition: RawFile['partition'], answerOf?: string): { file: RawFile; duplicate: boolean } {
    const s = this.subject(subjectId), buf = fs.readFileSync(source), hash = sha(buf), dup = s.rawFiles.find(f => f.hash === hash)
    if (dup) return { file: dup, duplicate: true }
    this.writable()
    const dest = uniquePath(path.join(this.root, s.folder, '00_raw', { ppt: 'ppt', homework: 'homework', past_exam: 'past_exams' }[partition]), safeName(path.basename(source), 100))
    atomicWrite(dest, buf)
    const file: RawFile = { id: newId('raw'), partition, name: path.basename(dest), path: posix(path.relative(path.join(this.root, s.folder), dest)), hash, addedAt: now(), ...(answerOf && { answerOf }) }
    this.updateSubject(subjectId, m => { m.rawFiles.push(file) }); return { file, duplicate: false }
  }
  writeBinary(subjectId: string, rel: string, data: Uint8Array): string { this.writable(); const f = inside(this.dir(subjectId), rel); atomicWrite(f, data); return posix(path.relative(this.dir(subjectId), f)) }

  // ---------- 白板 ----------
  board(subjectId: string): Record<string, BoardNode> { return readJson(path.join(this.dir(subjectId), '06_workspace/board.json'), {}) }
  saveBoard(subjectId: string, b: Record<string, BoardNode>): void { this.put(`${this.subject(subjectId).folder}/06_workspace/board.json`, JSON.stringify(b, null, 1) + '\n') }

  // ---------- 对话 ----------
  private chatFile(subjectId: string, id: string): string { if (!/^chat_\w+$/.test(id)) throw new Error(tx`无效的对话`); return path.join(this.dir(subjectId), '06_workspace/chats', `${id}.jsonl`) }
  /** 最近聊过的在前；还没有发出消息的不列出 */
  chats(subjectId: string): ChatInfo[] {
    const d = path.join(this.dir(subjectId), '06_workspace/chats'); if (!fs.existsSync(d)) return []
    return fs.readdirSync(d).filter(f => f.endsWith('.jsonl')).flatMap(f => {
      const [head, ...rest] = readText(path.join(d, f)).split('\n').filter(Boolean); if (!head || !rest.length) return []
      try { const c = JSON.parse(head) as Omit<ChatInfo, 'updatedAt'>; let at = c.createdAt; try { at = (JSON.parse(rest.at(-1)!) as ChatMessage).at ?? at } catch { /* 末行不完整 */ } return [{ ...c, updatedAt: at }] } catch { return [] }
    }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
  createChat(subjectId: string, kind: ChatSession['kind'], title: string, problemId?: string): ChatSession {
    this.writable(); const c = { id: newId('chat'), kind, title, createdAt: now(), ...(problemId && { problemId }) }
    atomicWrite(this.chatFile(subjectId, c.id), JSON.stringify(c) + '\n'); return { ...c, messages: [] }
  }
  chat(subjectId: string, id: string): ChatSession {
    const [head, ...rest] = readText(this.chatFile(subjectId, id)).split('\n').filter(Boolean), messages = new Map<string, ChatMessage>()
    // 同一条消息可能追加了更新后的版本，以最后一条为准；忽略写到一半的末行
    for (const l of rest) try { const m = JSON.parse(l) as ChatMessage; messages.set(m.id, m) } catch { /* 不完整的行 */ }
    return { ...(JSON.parse(head!) as Omit<ChatSession, 'messages'>), messages: [...messages.values()] }
  }
  appendChat(subjectId: string, id: string, m: ChatMessage): void { this.writable(); fs.appendFileSync(this.chatFile(subjectId, id), JSON.stringify(m) + '\n') }

  // ---------- 备份 ----------
  private lastBackup = ''
  private dailyBackup(): void {
    const day = now().slice(0, 10); if (this.lastBackup === day) return
    this.lastBackup = day; const dest = path.join(this.backupDir, day); if (fs.existsSync(dest)) return
    this.backupTo(dest)
    const all = fs.readdirSync(this.backupDir).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)).sort(); for (const d of all.slice(0, -7)) fs.rmSync(path.join(this.backupDir, d), { recursive: true })
  }
  backupTo(dest: string): void {
    const tmp = `${dest}.tmp`; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true })
    for (const s of this.subjects()) {
      const walk = (rel: string) => { for (const d of fs.readdirSync(path.join(this.root, rel), { withFileTypes: true })) { const r = `${rel}/${d.name}`; if (d.isDirectory()) { if (d.name !== '00_raw' && d.name !== 'assets') walk(r) } else if (/\.(md|json|jsonl)$/.test(d.name) && !d.name.startsWith('.~')) { fs.mkdirSync(path.join(tmp, rel), { recursive: true }); fs.copyFileSync(path.join(this.root, r), path.join(tmp, r)) } } }
      walk(s.folder)
    }
    fs.renameSync(tmp, dest)
  }
  backups(): BackupInfo[] {
    if (!fs.existsSync(this.backupDir)) return []
    const size = (d: string): number => fs.readdirSync(d, { withFileTypes: true }).reduce((n, x) => n + (x.isDirectory() ? size(path.join(d, x.name)) : fs.statSync(path.join(d, x.name)).size), 0)
    return fs.readdirSync(this.backupDir).filter(d => !d.endsWith('.tmp')).sort().reverse().map(n => ({ name: n, at: fs.statSync(path.join(this.backupDir, n)).mtime.toISOString(), bytes: size(path.join(this.backupDir, n)) }))
  }
  /** 恢复前先备份当前状态。备份之后新增的文件会保留，不删除。 */
  restore(name: string): void {
    this.writable(); if (!/^[\w-]+$/.test(name)) throw new Error(tx`无效的备份`)
    const src = path.join(this.backupDir, name); if (!fs.existsSync(src)) throw new Error(tx`备份不存在`)
    this.backupTo(path.join(this.backupDir, `before-restore-${Date.now()}`))
    const walk = (rel: string) => { for (const d of fs.readdirSync(path.join(src, rel), { withFileTypes: true })) { const r = rel ? `${rel}/${d.name}` : d.name; if (d.isDirectory()) walk(r); else atomicWrite(inside(this.root, r), fs.readFileSync(path.join(src, r))) } }
    walk(''); this.rebuild()
  }
}

function linksOf(type: EntityType, e: unknown): [string, string, string?][] {
  switch (type) {
    case 'transcript': return [['raw', (e as Transcript).rawFileId]]
    case 'doc': return (e as KnowledgeDoc).sections.flatMap(s => [['section', s.id, s.title] as [string, string, string], ...s.sources.map(x => ['source', x.transcriptId] as [string, string])])
    case 'problem': return (e as Problem).sections.map(s => ['in_section', s])
    case 'card': return [...(e as Card).edges.map(x => [`edge:${x.relation}`, x.to, x.label] as [string, string, string]), ...(e as Card).links.map(x => [`link:${x.type}`, x.id] as [string, string])]
    case 'archetype': return [['canonical', (e as Archetype).canonical.problemId], ...(e as Archetype).problems.map(p => ['attached', p.problemId, p.variationNote] as [string, string, string])]
  }
}

/** 加入一条有方向的连线后是否形成循环 */
export function wouldCycle(cards: Card[], from: string, to: string): boolean {
  const next = new Map(cards.map(c => [c.id, c.edges.filter(e => DIRECTED.includes(e.relation)).map(e => e.to)])), seen = new Set<string>(), stack = [to]
  while (stack.length) { const x = stack.pop()!; if (x === from) return true; if (seen.has(x)) continue; seen.add(x); stack.push(...(next.get(x) ?? [])) }
  return false
}
