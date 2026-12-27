import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { playbookPrompt } from '@prompts'
import { tx } from '@shared/i18n'
import { excerpt } from '@shared/markdown'
import type { Archetype, ArchetypeChange, ArchetypeDraft, Job, Problem } from '@shared/types'
import { ask } from '../agent/ask'
import { registerJob, startJob } from '../core/jobs'
import { profileFor } from '../core/settings'
import { changed, db, vault } from '../core/state'
import { newId, readJson, writeJson } from '../core/util'
import { problemMd, sectionTexts, write } from './context'
import { copyAssets, fromVaultImages } from './problems'

export function createArchetype(subjectId: string, d: ArchetypeDraft): Archetype {
  if (!d.title.trim()) throw new Error(tx`请填写题型名称`); if (!d.method.trim()) throw new Error(tx`通用解法是必填项`); if (!d.canonicalSolution.trim()) throw new Error(tx`示例题的解答是必填项`)
  const v = vault(); v.get(subjectId, 'problem', d.canonicalProblemId)
  const n = v.nextNo(subjectId, 'archetype'), problems = d.problems.some(p => p.problemId === d.canonicalProblemId) ? d.problems : [{ problemId: d.canonicalProblemId, subQuestionIds: d.canonicalSubIds, variationNote: '示例题' }, ...d.problems]
  const a = v.changeset(tx`新建题型「${d.title}」`, () => v.create(subjectId, 'archetype', { id: newId('arch'), title: d.title.trim(), order: n, canonical: { problemId: d.canonicalProblemId, subQuestionIds: d.canonicalSubIds }, problems, trigger: d.trigger, method: d.method, canonicalSolution: d.canonicalSolution }, `A${String(n).padStart(3, '0')}_${d.title}`))
  inheritLinks(subjectId, a); changed(subjectId); return a
}
/** 题目上已确认的卡片，推荐给它所属的题型 */
export function inheritLinks(subjectId: string, a: Archetype): void {
  const ps = new Set(a.problems.map(p => p.problemId)); for (const c of vault().list(subjectId, 'card')) if (!c.links.some(l => l.id === a.id)) { const n = c.links.filter(l => l.type === 'problem' && ps.has(l.id)).length; if (n) db().suggest(subjectId, { cardId: c.id, targetType: 'archetype', targetId: a.id, reason: tx`这个题型下有 ${n} 道题关联了这张卡` }) }
}
const Result = z.object({
  create: z.array(z.object({ title: z.string().min(1), trigger: z.string().min(1), method: z.string().min(1), canonical_problem_id: z.string(), canonical_sub_ids: z.array(z.string()), canonical_solution: z.string().min(1), problems: z.array(z.object({ problem_id: z.string(), sub_ids: z.array(z.string()), variation_note: z.string() })), reason: z.string() })),
  attach: z.array(z.object({ archetype_id: z.string(), problem_id: z.string(), sub_ids: z.array(z.string()), variation_note: z.string(), reason: z.string() })),
  alias: z.array(z.object({ from: z.string(), to: z.string(), reason: z.string() })),
  left_out: z.array(z.object({ problem_id: z.string(), reason: z.string() }))
})
/** 比较学生挑出来的几道题，归纳共同的解法。tags 是挑题时选的标签 */
export function startArchetypes(subjectId: string, problemIds: string[], tags: string[]): Job {
  profileFor('archetype'); const ids = vault().list(subjectId, 'problem').filter(p => problemIds.includes(p.id)).map(p => p.id); if (ids.length < 2) throw new Error(tx`至少选两道题，才能比较出共同的解法`)
  return startJob(subjectId, 'archetype', tags.length ? tx`归纳题型：${tags.join(tx`、`)}` : tx`从 ${ids.length} 道题归纳题型`, [{ label: tx`比较 ${ids.length} 道题的解法`, target: JSON.stringify({ ids, tags }) }])
}
/** 0.1.3 及更早的任务没有记录选了哪些题，重试时使用所有打过标签或写过想法的题 */
export function pickedOf(target: string, all: Problem[]): { ps: Problem[]; tags: string[] } {
  if (!target.startsWith('{')) return { ps: all.filter(p => p.tags.length || p.myMethod.trim()), tags: [] }
  const { ids, tags } = JSON.parse(target) as { ids: string[]; tags: string[] }; return { ps: all.filter(p => ids.includes(p.id)), tags }
}
registerJob('archetype', {
  async run(j, i, ctx) {
    const v = vault(), { ps, tags } = pickedOf(i.target, v.list(j.subjectId, 'problem')), as = v.list(j.subjectId, 'archetype'), dir = path.join(ctx.dir, 'work'), count = new Map<string, number>(); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true })
    for (const p of ps) { write(dir, `problems/${p.id}.md`, problemMd(p)); copyAssets(j.subjectId, p.stem + p.solution, path.join(dir, 'problems')); p.tags.forEach(t => count.set(t, (count.get(t) ?? 0) + 1)) }
    const know = sectionTexts(j.subjectId, [...new Set(ps.flatMap(p => p.sections))]); write(dir, 'knowledge.md', fromVaultImages(know)); copyAssets(j.subjectId, know, dir)
    writeJson(path.join(dir, 'problems.json'), ps.map(p => ({ id: p.id, no: p.displayNo, stem: excerpt(p.stem, 100), tags: p.tags, subs: p.subQuestions }))); writeJson(path.join(dir, 'tags.json'), { counts: Object.fromEntries(count), aliases: v.subject(j.subjectId).tagAliases })
    writeJson(path.join(dir, 'archetypes.json'), as.map(a => ({ id: a.id, title: a.title, trigger: a.trigger, method: a.method, problems: a.problems })))
    const pid = new Map(ps.map(p => [p.id, p])), aid = new Map(as.map(a => [a.id, a])), okSubs = (id: string, s: string[]) => s.filter(x => pid.get(id)?.subQuestions.some(q => q.id === x))
    const { value: r, costUsd } = await ask('archetype', dir, playbookPrompt(tags), Result, { signal: ctx.signal, onProgress: ctx.progress, timeoutMs: 30 * 60_000, check: x => {
      const bad = [...x.create.flatMap(c => [c.canonical_problem_id, ...c.problems.map(p => p.problem_id)]), ...x.attach.map(a => a.problem_id), ...x.left_out.map(l => l.problem_id)].filter(i => !pid.has(i)).concat(x.attach.map(a => a.archetype_id).filter(i => !aid.has(i))); if (bad.length) return tx`这些 id 不存在：${[...new Set(bad)].join(tx`、`)}`
      const alone = x.create.find(c => new Set([c.canonical_problem_id, ...c.problems.map(p => p.problem_id)]).size < 2); return alone ? tx`题型「${alone.title}」只有一道题。与做法相同的题合并，或把这道题放进 left_out` : null
    } }); ctx.cost(costUsd)
    const out: ArchetypeChange[] = [
      ...r.alias.filter(a => count.has(a.from) && a.from !== a.to).map(a => ({ type: 'alias' as const, id: newId('ch'), ...a })),
      ...r.create.map(c => ({ type: 'create' as const, id: newId('ch'), reason: c.reason, draft: { title: c.title, trigger: c.trigger, method: c.method, canonicalProblemId: c.canonical_problem_id, canonicalSubIds: okSubs(c.canonical_problem_id, c.canonical_sub_ids), canonicalSolution: c.canonical_solution, problems: c.problems.filter(p => p.problem_id !== c.canonical_problem_id).map(p => ({ problemId: p.problem_id, subQuestionIds: okSubs(p.problem_id, p.sub_ids), variationNote: p.variation_note })) } })),
      ...r.attach.filter(a => !aid.get(a.archetype_id)!.problems.some(p => p.problemId === a.problem_id)).map(a => ({ type: 'attach' as const, id: newId('ch'), archetypeId: a.archetype_id, reason: a.reason, link: { problemId: a.problem_id, subQuestionIds: okSubs(a.problem_id, a.sub_ids), variationNote: a.variation_note } })),
      ...r.left_out.map(l => ({ type: 'skip' as const, id: newId('ch'), problemId: l.problem_id, reason: l.reason }))
    ]
    writeJson(path.join(j.stagingDir, 'changes.json'), out)
  }
})
/** 把 from 并入 to；已经指向 from 的别名一起改指向 */
export function mergeAlias(aliases: Record<string, string>, from: string, to: string): void {
  const root = aliases[to] ?? to; if (root === from) return
  for (const k of Object.keys(aliases)) if (aliases[k] === from) aliases[k] = root
  aliases[from] = root; delete aliases[root]
}
export const archetypeChanges = (j: Job): ArchetypeChange[] => readJson(path.join(j.stagingDir, 'changes.json'), [])
export function applyArchetypeChanges(subjectId: string, j: Job, changes: ArchetypeChange[]): void {
  const v = vault(), made: Archetype[] = [], n = changes.filter(c => c.type !== 'skip').length
  if (n) v.changeset(tx`归纳题型：${n} 项修改`, () => {
    for (const c of changes) if (c.type === 'create') made.push(createArchetype(subjectId, c.draft))
    for (const c of changes) if (c.type === 'attach') { v.get(subjectId, 'problem', c.link.problemId); made.push(v.update(subjectId, 'archetype', c.archetypeId, a => { if (!a.problems.some(p => p.problemId === c.link.problemId)) a.problems.push(c.link) })) }
    const alias = changes.filter(c => c.type === 'alias'); if (alias.length) v.updateSubject(subjectId, m => { for (const a of alias) mergeAlias(m.tagAliases, a.from, a.to) })
  })
  for (const a of made) inheritLinks(subjectId, v.get(subjectId, 'archetype', a.id))
  fs.rmSync(path.join(j.stagingDir, 'changes.json'), { force: true }); changed(subjectId)
}
