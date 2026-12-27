import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Db } from '../main/library/db'
import { inside, safeName } from '../main/core/util'
import { ConflictError, Vault, wouldCycle } from '../main/library/vault'

let dir: string, db: Db, v: Vault, sid: string
const open = () => { db = new Db(path.join(dir, 'i.sqlite')); v = new Vault(path.join(dir, 'v'), db, () => {}, path.join(dir, 'b')) }
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-')); fs.mkdirSync(path.join(dir, 'v')); open(); sid = v.createSubject('概率论').id })
afterEach(() => { v.close(); db.close(); fs.rmSync(dir, { recursive: true, force: true }) })
const prob = (id: string, x: object = {}) => v.create(sid, 'problem', { id, displayNo: 'P001', tags: ['a'], sections: ['sec_1'], subQuestions: [{ id: 'q1', label: '(1)', summary: '$x$' }], solutionSource: 'none', source: { kind: 'manual' }, reviewed: false, stem: '题干 $\\alpha$\n\n## 不是分隔', solution: '', myMethod: '手记', ...x }, `P001_${id}`)
const card = (id: string, x: object = {}) => v.create(sid, 'card', { id, title: id, summaryFormula: '$P(A\\mid B)$', source: { kind: 'manual' }, edges: [], links: [], body: '正文', ...x }, id)

describe('Vault', () => {
  it('写入后能原样读回', () => { const p = prob('prob_1'); expect(v.get(sid, 'problem', 'prob_1')).toEqual(p) })
  it('删除索引后重建，内容与关系不变', () => {
    prob('prob_1'); card('card_1', { links: [{ type: 'problem', id: 'prob_1', origin: 'manual' }] }); const before = v.data(sid), n = db.counts()
    v.close(); db.close(); fs.rmSync(path.join(dir, 'i.sqlite')); open(); v.rebuild(); expect(v.data(sid)).toEqual(before); expect(db.counts()).toEqual(n)
  })
  it('磁盘内容被改过时不覆盖', () => {
    const p = prob('prob_1'), f = path.join(v.root, p.path); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('手记', '外部修改'))
    expect(() => v.save('problem', { ...p, myMethod: '软件里的修改' })).toThrow(ConflictError); expect(v.get(sid, 'problem', 'prob_1').myMethod).toBe('外部修改')
  })
  it('格式损坏的文件列出原因，不影响其他文件', () => { prob('prob_1'); fs.writeFileSync(path.join(v.dir(sid), '03_problems/bad.md'), '没有信息区'); const d = v.data(sid); expect(d.problems).toHaveLength(1); expect(d.broken[0]!.path).toContain('bad.md') })
  it('变更集可整体撤销；之后又改过时先提示冲突', () => {
    const p = prob('prob_1'); v.changeset('批量', () => { v.update(sid, 'problem', 'prob_1', x => { x.tags = ['b'] }); card('card_1') })
    const id = v.changesets()[0]!.id; expect(v.undo(id).conflicts).toEqual([]); expect(v.get(sid, 'problem', 'prob_1').tags).toEqual(['a']); expect(v.list(sid, 'card')).toHaveLength(0); expect(() => v.undo(id)).toThrow()
    v.changeset('再改', () => { v.update(sid, 'problem', 'prob_1', x => { x.tags = ['c'] }) }); const id2 = v.changesets()[0]!.id; v.update(sid, 'problem', 'prob_1', x => { x.myMethod = '新' })
    expect(v.undo(id2).conflicts).toEqual([p.path]); expect(v.get(sid, 'problem', 'prob_1').tags).toEqual(['c'])
  })
  it('变更集中途出错时全部还原', () => { prob('prob_1'); expect(() => v.changeset('x', () => { v.update(sid, 'problem', 'prob_1', x => { x.tags = [] }); card('card_1'); throw new Error('中断') })).toThrow('中断'); expect(v.get(sid, 'problem', 'prob_1').tags).toEqual(['a']); expect(v.list(sid, 'card')).toHaveLength(0) })
  it('对话列表按最近聊过的排，不列出没有消息的对话', () => {
    const a = v.createChat(sid, 'general', '甲'), b = v.createChat(sid, 'problem', '乙', 'prob_1'); v.createChat(sid, 'general', '空的'); const say = (id: string, at: string) => v.appendChat(sid, id, { id: `m${at}`, role: 'user', content: 'x', at })
    say(a.id, '2030-01-01T00:00:00Z'); say(b.id, '2030-01-02T00:00:00Z'); expect(v.chats(sid).map(c => c.title)).toEqual(['乙', '甲']); say(a.id, '2030-01-03T00:00:00Z')
    expect(v.chats(sid)).toEqual([{ id: a.id, kind: 'general', title: '甲', createdAt: a.createdAt, updatedAt: '2030-01-03T00:00:00Z' }, { id: b.id, kind: 'problem', title: '乙', problemId: 'prob_1', createdAt: b.createdAt, updatedAt: '2030-01-02T00:00:00Z' }])
    fs.appendFileSync(path.join(v.dir(sid), '06_workspace/chats', `${b.id}.jsonl`), '{"id":"写到一半'); expect(v.chats(sid)).toHaveLength(2); expect(v.chat(sid, b.id).messages).toHaveLength(1)
  })
  it('示例题不能直接删除；删除题目会清理关联', () => {
    prob('prob_1'); prob('prob_2'); card('card_1', { links: [{ type: 'problem', id: 'prob_2', origin: 'manual' }] })
    v.create(sid, 'archetype', { id: 'arch_1', title: 'a', order: 1, canonical: { problemId: 'prob_1', subQuestionIds: [] }, problems: [{ problemId: 'prob_2', subQuestionIds: ['q1'], variationNote: '变式' }], trigger: 't', method: 'm', canonicalSolution: 's' }, 'a')
    expect(() => v.remove(sid, 'problem', 'prob_1')).toThrow('示例题'); v.remove(sid, 'problem', 'prob_2'); expect(v.list(sid, 'card')[0]!.links).toEqual([]); expect(v.list(sid, 'archetype')[0]!.problems).toEqual([])
    expect(v.undo(v.changesets()[0]!.id).conflicts).toEqual([]); expect(v.list(sid, 'archetype')[0]!.problems).toHaveLength(1)
  })
  it('重复打开时只读；相同原件不重复导入', () => {
    const f = path.join(dir, 'a.pdf'); fs.writeFileSync(f, 'x'); const a = v.addRaw(sid, f, 'ppt'); fs.copyFileSync(f, path.join(dir, 'b.pdf')); expect(v.addRaw(sid, path.join(dir, 'b.pdf'), 'ppt')).toMatchObject({ duplicate: true, file: { id: a.file.id } })
    const lock = path.join(v.root, '.prepatlas/lock.json'); fs.writeFileSync(lock, JSON.stringify({ ...JSON.parse(fs.readFileSync(lock, 'utf8')), pid: process.ppid })); const w = new Vault(v.root, db, () => {}, dir); expect(w.readonly).toBeTruthy(); expect(() => w.createSubject('x')).toThrow()
  })
  it('备份与恢复', () => { prob('prob_1'); v.backupTo(path.join(dir, 'b/manual')); v.update(sid, 'problem', 'prob_1', x => { x.myMethod = '改坏' }); v.restore('manual'); expect(v.get(sid, 'problem', 'prob_1').myMethod).toBe('手记') })
  it('更新版本创建的资料库只读打开', () => { fs.writeFileSync(path.join(v.root, '.prepatlas/vault.json'), '{"version":99}'); expect(new Vault(v.root, db, () => {}, dir).readonly).toContain('更新版本') })
  it('对话记录忽略写到一半的末行', () => { const c = v.createChat(sid, 'general', 't'); v.appendChat(sid, c.id, { id: 'm1', role: 'user', content: '问', at: '' }); fs.appendFileSync(path.join(v.dir(sid), '06_workspace/chats', `${c.id}.jsonl`), '{"id":"m2","ro'); expect(v.chat(sid, c.id).messages).toHaveLength(1) })
})
it('检测循环', () => { const e = (to: string) => ({ to, relation: 'derives' as const, label: '' }), cs = [{ id: 'a', edges: [e('b')] }, { id: 'b', edges: [e('c')] }, { id: 'c', edges: [] }] as never; expect(wouldCycle(cs, 'c', 'a')).toBe(true); expect(wouldCycle(cs, 'a', 'c')).toBe(false) })
it('文件名与越界路径', () => { expect(safeName('a/b:c*?.')).toBe('a b c'); expect(safeName('CON')).toBe('_CON'); expect(safeName('...')).toBe('未命名'); expect(() => inside('/tmp', '../etc/passwd')).toThrow() })
