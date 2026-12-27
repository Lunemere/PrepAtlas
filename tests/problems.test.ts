import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getPreferredSystemLanguages: () => ['zh-CN'] }, net: {}, nativeImage: {}, session: {}, safeStorage: {}, BrowserWindow: class {}, ipcMain: {} }))
import { problemFormat } from '@shared/format'
import { excerpt, subQuestionsOf } from '@shared/markdown'
import type { RawFile } from '@shared/types'
import * as prompts from '@prompts'
import { state } from '../main/core/state'
import { Db } from '../main/library/db'
import { Vault } from '../main/library/vault'
import { toDrafts } from '../main/study/cards'
import { cardLines } from '../main/study/context'
import { createProblem, followTranscript, importProblems, readPaper, setAnswerOf } from '../main/study/problems'

let dir: string, sid: string, v: Vault
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-')); fs.mkdirSync(path.join(dir, 'v')); state.db = new Db(path.join(dir, 'i.sqlite')); v = state.vault = new Vault(path.join(dir, 'v'), state.db, () => {}, path.join(dir, 'b')); sid = v.createSubject('概率论').id })
afterEach(() => { v.close(); state.db!.close(); state.vault = state.db = undefined; fs.rmSync(dir, { recursive: true, force: true }) })
const raw = (name: string, partition: RawFile['partition'] = 'past_exam', answerOf?: string) => { const f = path.join(dir, name); fs.writeFileSync(f, name); return v.addRaw(sid, f, partition, answerOf).file.id }
const transcript = (rawFileId: string, id: string, body: string, checked = true) => { v.create(sid, 'transcript', { id, rawFileId, engine: 'agent', pageCount: 1, checked, body }, id); v.updateSubject(sid, m => { m.rawFiles.find(r => r.id === rawFileId)!.activeTranscriptId = id }) }
const list = () => v.list(sid, 'problem').map(p => [p.displayNo, p.source.no, p.solutionSource, p.solution])
const ONE = '设随机变量 $X$ 服从参数为 2 的泊松分布，求 $E(X^2)$ 的值。', TWO = '袋中有 3 个红球和 5 个白球，不放回地取两次，求两次都是红球的概率。'
const EXAM = `# 卷\n<!-- page:1 -->\n## 第1题（5分）\n${ONE}\n## 第2题\n${TWO}\n### (1)\n先求第一次取到红球的概率\n### (2)\n再求所求概率\n`

describe('转写后生成题目', () => {
  it('逐题放进题库，重复执行不会重复添加', () => {
    const r = raw('13-14.pdf'); transcript(r, 'tr_a', EXAM)
    expect(importProblems(sid, r, false)).toEqual({ created: 2, updated: 0, skipped: 0, waiting: false }); expect(importProblems(sid, r, false)).toMatchObject({ created: 0, updated: 0 })
    const [a, b] = v.list(sid, 'problem'); expect(a!.source).toMatchObject({ kind: 'raw', rawFileId: r, no: 1, pages: [1] }); expect(path.basename(a!.path)).toBe('P001_13-14_Q1.md')
    expect(b!.subQuestions.map(q => [q.id, q.label, q.summary])).toEqual([['q1', '(1)', '先求第一次取到红球的概率'], ['q2', '(2)', '再求所求概率']]); expect(v.subject(sid).rawFiles[0]!.organized).toBe(true)
    v.undo(v.changesets()[0]!.id); expect(list()).toEqual([])
  })
  it('答案卷先到后到都能配上，并替换 AI 写的解答，不动自己写的', () => {
    const q = raw('卷.pdf'), a = raw('卷答案.pdf', 'past_exam', q); transcript(q, 'tr_q', EXAM)
    expect(importProblems(sid, q, false)).toMatchObject({ created: 2, waiting: true })
    v.update(sid, 'problem', v.list(sid, 'problem')[0]!.id, p => { p.solution = 'AI'; p.solutionSource = 'ai_generated' }); v.update(sid, 'problem', v.list(sid, 'problem')[1]!.id, p => { p.solution = '我写的'; p.solutionSource = 'user_written' })
    transcript(a, 'tr_a', '# 答案\n## 第1题\n6\n## 第2题\n3/28\n'); expect(importProblems(sid, a, false)).toEqual({ created: 0, updated: 1, skipped: 0, waiting: false })
    expect(list()).toEqual([['P001', 1, 'raw_paired', '6'], ['P002', 2, 'user_written', '我写的']])
  })
  it('手动录过的同一道题归到这份资料，其他资料里的重复题不再添加', () => {
    createProblem(sid, { stem: ONE, solution: '', solutionSource: 'none', source: { kind: 'manual' } }); const r = raw('a.pdf'), s = raw('b.pdf'); transcript(r, 'tr_a', EXAM); transcript(s, 'tr_b', EXAM)
    expect(importProblems(sid, r, false)).toMatchObject({ created: 1, updated: 1 }); expect(v.list(sid, 'problem')[0]!.source).toMatchObject({ kind: 'raw', no: 1, rawFileId: r }); expect(importProblems(sid, s, false)).toMatchObject({ created: 0, skipped: 2 })
  })
  it('课件和标题不合约定的转写稿不生成题目', () => { const p = raw('a.pdf', 'ppt'), q = raw('b.pdf'); transcript(p, 'tr_a', EXAM); transcript(q, 'tr_b', '# 卷\n## 一、选择题\n'); expect(importProblems(sid, p, false)).toBeNull(); expect(importProblems(sid, q, false)).toBeNull(); expect(list()).toEqual([]) })
  it('改转写稿后题目跟着更新，用户改过的题干保留', () => {
    const r = raw('a.pdf'); transcript(r, 'tr_a', EXAM); importProblems(sid, r, false); const [, b] = v.list(sid, 'problem'); v.update(sid, 'problem', b!.id, p => { p.stem = `${p.stem}（自己加的）` })
    const before = readPaper(sid, r); v.update(sid, 'transcript', 'tr_a', t => { t.body = t.body.replace('参数为 2', '参数为 3').replace('3 个红球', '4 个红球') }); followTranscript(sid, before)
    const [x, y] = v.list(sid, 'problem'); expect(x!.stem).toContain('参数为 3'); expect(y!.stem).toContain('3 个红球'); expect(y!.stem).toContain('自己加的')
  })
  it('把题目卷改成答案，再改回来', () => {
    const q = raw('卷.pdf'), a = raw('卷二.pdf'); transcript(q, 'tr_q', EXAM); transcript(a, 'tr_a', `# 答案\n## 第1题\n${ONE.replace('求', '解：')}\n## 第2题\n概率是 3/28\n`); importProblems(sid, q, false); importProblems(sid, a, false)
    expect(list()).toHaveLength(4); setAnswerOf(sid, a, q, false); expect(list().map(x => x.slice(0, 3))).toEqual([['P001', 1, 'raw_paired'], ['P002', 2, 'raw_paired']])
    setAnswerOf(sid, a, undefined, false); expect(list().filter(x => x[2] === 'raw_paired')).toEqual([]); expect(list()).toHaveLength(4)
  })
})
it('旧版本保存的题目仍能读出', () => {
  const p = problemFormat.parse('---\nid: p1\ntype: problem\ndisplay_no: P001\ntitle: 旧标题\nsolution_source: ai_generated\nverification_status: user_verified\nsource:\n  kind: manual\n---\n\n## 题干\n\n题\n\n## 解答\n\n答\n\n## 我的解法\n\n想法\n')
  expect(p).toMatchObject({ stem: '题', solution: '答', myMethod: '想法' }); const s = problemFormat.stringify(p); expect(s).toContain('## 我的想法'); expect(s).not.toMatch(/title|verification/)
  expect(problemFormat.parse(s.replace('## 我的想法', '## My approach').replace('## 题干', '## Problem').replace('## 解答', '## Solution')).myMethod).toBe('想法')
})
it('题干开头不在公式中间截断，小问由标记得到', () => {
  expect(excerpt('**设** $X\\sim N(\\mu,\\sigma^2)$，求\n$$\\int_0^1 x\\,dx$$\n的值', 200)).toBe('设 $X\\sim N(\\mu,\\sigma^2)$，求 $\\int_0^1 x\\,dx$ 的值'); expect(excerpt('已知 $a+b+c+d+e=1$ 时', 10)).toBe('已知…'); expect(excerpt('![图](assets/a.png)', 20)).toBe(''); expect(excerpt('则 $E|X-\\mu|^3=$ **多少** | 表格', 80)).toBe('则 $E|X-\\mu|^3=$ 多少 表格'); expect(excerpt('（此题学 A 的学生做，学 B 的不做）\n设随机过程', 40)).toBe('设随机过程'); expect(excerpt('（多选）下列正确的是', 40)).toBe('（多选）下列正确的是')
  expect(subQuestionsOf('题干\n\n**(1)** 求 $a$\n\n**(2)** 求 $b$').map(q => q.label)).toEqual(['(1)', '(2)']); expect(subQuestionsOf('(1) 选项')).toEqual([])
})
it('提示词没有漏填的位置', () => {
  const all = [prompts.transcribePrompt('ppt', { office: true, from: 1, to: 2, hasText: false }), prompts.transcribePrompt('homework', { office: false, from: 1, to: 2, hasText: true }), prompts.transcribePartPrompt('ppt', 1, 2), prompts.normalizePrompt('homework', true), prompts.normalizePrompt('ppt', false), prompts.verifyTranscriptPrompt(), prompts.outlinePrompt(), prompts.docPrompt(true), prompts.docPrompt(false), prompts.labelPrompt(), prompts.solvePrompt({ problem: '甲', knowledge: '乙', sections: '丙', images: true }), prompts.solvePrompt({ problem: '甲', knowledge: '乙', sections: '', images: false }), prompts.checkSolutionPrompt({ problem: '甲', solution: '乙', images: true }), prompts.chatPrompt(true, true), prompts.chatPrompt(false, false), prompts.cardPrompt({ source: '甲', cards: '乙', images: false }), prompts.cardPrompt({ source: '甲', cards: '乙', images: true }), prompts.distillPrompt({ problem: '甲', chat: '乙', tags: '丙' }), prompts.playbookPrompt([]), prompts.playbookPrompt(['极大似然', '无偏性']), prompts.linksPrompt(true), prompts.linksPrompt(false), prompts.edgesPrompt()]
  for (const p of all) { expect(p).not.toMatch(/\{\{|\}\}|undefined/); expect(p.length).toBeGreaterThan(40) }
  expect(prompts.playbookPrompt([])).not.toContain('按标签“'); expect(prompts.playbookPrompt(['极大似然', '无偏性'])).toContain('按标签“极大似然、无偏性”')
})
it('建卡时已有卡片很多只附上最相近的，且只关联当前题目', () => {
  const cs = Array.from({ length: 200 }, (_, i) => ({ id: `c${i}`, title: i === 150 ? '样本方差的无偏性' : `古典概型 ${i}`, summaryFormula: '$x$', body: i === 150 ? '样本方差是总体方差的无偏估计量' : '袋中取球' })) as never[]
  const ids = cardLines(cs, '无偏估计量：样本方差是总体方差的无偏估计').split('\n').map(l => l.split('｜')[0]); expect(ids).toHaveLength(120); expect(ids).toContain('c150'); expect(cardLines([], '甲')).toBe('（无）'); expect(cardLines(cs.slice(0, 3), '无关').split('\n')).toHaveLength(3)
  const c = { title: '甲', summary_formula: '', body: '乙', merge_into: '', edges: [{ to: '不存在', relation: 'related' as const, direction: 'out' as const }] }
  expect(toDrafts(sid, [c], { kind: 'problem_chat', problemId: 'prob_1' })[0]).toMatchObject({ edges: [], links: [{ type: 'problem', id: 'prob_1', origin: 'problem_chat' }] }); expect(toDrafts(sid, [c], { kind: 'general_chat' })[0]!.links).toEqual([])
})
it('没有图片时不提打开文件，知识点列表只在需要时出现', () => {
  const v = { problem: '题干甲', knowledge: '课程乙', sections: '', images: false }, a = prompts.solvePrompt(v), b = prompts.solvePrompt({ ...v, sections: 'sec_1｜期望', images: true })
  expect(a).toContain('## 题目\n\n题干甲\n\n## 相关的课程内容\n\n课程乙'); expect(a).not.toMatch(/\.md|\.json|可选的小节|当前目录/); expect(b).toContain('## 可选的小节（id｜标题）\n\nsec_1｜期望\n\n## 相关的课程内容'); expect(b).toContain('引用的图片在当前目录')
  expect(prompts.checkSolutionPrompt({ problem: '甲', solution: '乙 $\\frac12$ {{x}}', images: false })).toMatch(/## 题目\n\n甲\n\n## 待检查的解答\n\n乙 \$\\frac12\$ \{\{x\}\}$/)
})
