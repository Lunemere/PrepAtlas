import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Job, LinkSuggestion, OrganizeState } from '@shared/types'

const VERSION = 1
/** 可重建的索引，加上只存在本机的任务进度与关联推荐。结构变化时直接删除重建。 */
export class Db {
  private db: DatabaseSync
  constructor(file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    try { this.db = this.open(file) } catch { for (const s of ['', '-wal', '-shm']) fs.rmSync(file + s, { force: true }); this.db = this.open(file) }
  }
  private open(file: string): DatabaseSync {
    let db = new DatabaseSync(file)
    const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (v && v !== VERSION) { db.close(); for (const s of ['', '-wal', '-shm']) fs.rmSync(file + s, { force: true }); db = new DatabaseSync(file) }
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS entities(path TEXT PRIMARY KEY, id TEXT NOT NULL, type TEXT NOT NULL, subject_id TEXT NOT NULL, content_hash TEXT NOT NULL, mtime REAL NOT NULL, size INTEGER NOT NULL, json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS entities_subject ON entities(subject_id, type);
      CREATE TABLE IF NOT EXISTS links(src TEXT NOT NULL, rel TEXT NOT NULL, dst TEXT NOT NULL, subject_id TEXT NOT NULL, note TEXT, PRIMARY KEY(src, rel, dst)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS links_dst ON links(dst, rel);
      CREATE TABLE IF NOT EXISTS suggestions(subject_id TEXT, card_id TEXT, target_type TEXT, target_id TEXT, reason TEXT, status TEXT NOT NULL, PRIMARY KEY(card_id, target_type, target_id));
      CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, subject_id TEXT, created_at TEXT, json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS organize(id TEXT PRIMARY KEY, subject_id TEXT, created_at TEXT, json TEXT NOT NULL);
      PRAGMA user_version=${VERSION};`)
    return db
  }
  close(): void { this.db.close() }
  tx<T>(fn: () => T): T { this.db.exec('BEGIN'); try { const r = fn(); this.db.exec('COMMIT'); return r } catch (e) { this.db.exec('ROLLBACK'); throw e } }

  cached(path: string): { content_hash: string; mtime: number; size: number; json: string; type: string } | undefined { return this.db.prepare('SELECT content_hash, mtime, size, json, type FROM entities WHERE path=?').get(path) as never }
  putEntity(subjectId: string, type: string, e: { id: string; path: string; hash: string }, mtime: number, size: number, links: [string, string, string?][]): void {
    this.db.prepare('DELETE FROM links WHERE src=?').run(e.id)
    this.db.prepare('INSERT OR REPLACE INTO entities VALUES(?,?,?,?,?,?,?,?)').run(e.path, e.id, type, subjectId, e.hash, mtime, size, JSON.stringify(e))
    const st = this.db.prepare('INSERT OR REPLACE INTO links VALUES(?,?,?,?,?)')
    for (const [rel, dst, note] of links) st.run(e.id, rel, dst, subjectId, note ?? null)
  }
  pruneEntities(subjectId: string, keep: Set<string>): void {
    for (const r of this.db.prepare('SELECT path, id FROM entities WHERE subject_id=?').all(subjectId) as { path: string; id: string }[])
      if (!keep.has(r.path)) { this.db.prepare('DELETE FROM entities WHERE path=?').run(r.path); this.db.prepare('DELETE FROM links WHERE src=? AND NOT EXISTS(SELECT 1 FROM entities WHERE id=?)').run(r.id, r.id) }
  }
  clearIndex(): void { this.db.exec('DELETE FROM entities; DELETE FROM links;') }
  counts(): { entities: number; links: number } { const q = (t: string) => (this.db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n; return { entities: q('entities'), links: q('links') } }

  saveJob(j: Job): void { this.db.prepare('INSERT OR REPLACE INTO jobs VALUES(?,?,?,?)').run(j.id, j.subjectId, j.createdAt, JSON.stringify(j)) }
  jobs(): Job[] { return (this.db.prepare('SELECT json FROM jobs ORDER BY created_at DESC LIMIT 100').all() as { json: string }[]).map(r => JSON.parse(r.json) as Job) }
  deleteJob(id: string): void { this.db.prepare('DELETE FROM jobs WHERE id=?').run(id) }
  saveOrganize(o: OrganizeState): void { this.db.prepare('INSERT OR REPLACE INTO organize VALUES(?,?,?,?)').run(o.id, o.subjectId, o.createdAt, JSON.stringify(o)) }
  organizes(): OrganizeState[] { return (this.db.prepare('SELECT json FROM organize ORDER BY created_at DESC').all() as { json: string }[]).map(r => JSON.parse(r.json) as OrganizeState) }
  deleteOrganize(id: string): void { this.db.prepare('DELETE FROM organize WHERE id=?').run(id) }

  suggest(subjectId: string, s: LinkSuggestion): void { this.db.prepare(`INSERT INTO suggestions VALUES(?,?,?,?,?,'pending') ON CONFLICT DO NOTHING`).run(subjectId, s.cardId, s.targetType, s.targetId, s.reason) }
  suggestions(subjectId: string): LinkSuggestion[] { return this.db.prepare(`SELECT card_id cardId, target_type targetType, target_id targetId, reason FROM suggestions WHERE subject_id=? AND status='pending'`).all(subjectId).map(r => ({ ...r })) as never }
  resolveSuggestion(s: LinkSuggestion, accepted: boolean): void {
    if (accepted) this.db.prepare('DELETE FROM suggestions WHERE card_id=? AND target_type=? AND target_id=?').run(s.cardId, s.targetType, s.targetId)
    else this.db.prepare(`UPDATE suggestions SET status='rejected' WHERE card_id=? AND target_type=? AND target_id=?`).run(s.cardId, s.targetType, s.targetId)
  }
}
