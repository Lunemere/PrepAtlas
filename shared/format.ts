import { parse, stringify } from 'yaml'
import { getLang, tx, type Lang } from './i18n'
import type { Archetype, Card, KnowledgeDoc, Problem, Transcript } from './types'

type NoFile<T> = Omit<T, 'path' | 'hash'>
export class FormatError extends Error {}

function split(text: string): { fm: Record<string, any>; body: string } {
  const m = text.replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!m) throw new FormatError(tx`缺少开头的 YAML 信息区（--- 包围的部分）`)
  let fm: unknown
  try { fm = parse(m[1]!) } catch (e) { throw new FormatError(tx`YAML 信息区格式错误：${(e as Error).message.split('\n')[0]}`) }
  if (!fm || typeof fm !== 'object') throw new FormatError(tx`YAML 信息区为空`)
  return { fm: fm as Record<string, any>, body: m[2]!.replace(/\r\n/g, '\n').trim() }
}
/** extra 保留用户自己加的字段，写回时不丢失 */
function join(fm: Record<string, unknown>, body: string): string {
  const clean = Object.fromEntries(Object.entries(fm).filter(([, v]) => v !== undefined))
  return `---\n${stringify(clean, { lineWidth: 0 })}---\n\n${body.trim()}\n`
}
const need = (fm: Record<string, any>, type: string) => {
  if (typeof fm.id !== 'string' || !fm.id) throw new FormatError(tx`缺少 id`)
  if (fm.type !== type) throw new FormatError(tx`类型应为 ${type}，实际为 ${fm.type}`)
}
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])
const str = (v: unknown, d = ''): string => (v == null ? d : String(v))

/** 只按指定的二级标题切分，正文里的其他二级标题保留在所属部分中 */
function parts(body: string, all: Record<Lang, string[]>): string[] {
  // 文件可能是在另一种界面语言下保存的，按最先出现的约定标题判断
  body = body.replace(/^## (.+?)\s*$/gm, (m, h: string) => (RENAMED[h] ? `## ${RENAMED[h]}` : m))
  const first = body.match(new RegExp(`^## (${[...all.zh, ...all.en].join('|')})\\s*$`, 'm'))?.[1], names = first && all.en.includes(first) ? all.en : all.zh
  const out: Record<string, string> = Object.fromEntries(names.map(n => [n, ''])); let cur: string | null = null, fence = false
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    const h = !fence && line.match(/^## (.+?)\s*$/)
    if (h && names.includes(h[1]!)) { cur = h[1]!; continue }
    if (cur) out[cur] += line + '\n'
  }
  return names.map(n => out[n]!.trim())
}
const unparts = (all: Record<Lang, string[]>, values: string[]) => values.map((v, i) => `## ${all[getLang()][i]}\n\n${v.trim()}`).join('\n\n')
const PROBLEM = { zh: ['题干', '解答', '我的想法'], en: ['Problem', 'Solution', 'My notes'] }
/** 0.1.2 及更早版本用过的标题 */
const RENAMED: Record<string, string> = { 我的解法: '我的想法', 'My approach': 'My notes' }
const ARCHETYPE = { zh: ['触发题眼', '通用解法', '示例解答'], en: ['When to use', 'General method', 'Worked solution'] }

export const transcriptFormat = {
  parse(t: string): NoFile<Transcript> { const { fm, body } = split(t); need(fm, 'transcript'); return { id: fm.id, rawFileId: str(fm.raw_file_id), engine: fm.engine === 'mineru' ? 'mineru' : 'agent', pageCount: Number(fm.page_count) || 0, checked: !!fm.checked, body } },
  stringify: (t: NoFile<Transcript>) => join({ id: t.id, type: 'transcript', raw_file_id: t.rawFileId, engine: t.engine, page_count: t.pageCount, checked: t.checked }, t.body)
}
export const docFormat = {
  parse(t: string): NoFile<KnowledgeDoc> {
    const { fm, body } = split(t); need(fm, 'knowledge_doc')
    return { id: fm.id, title: str(fm.title, tx`未命名`), order: Number(fm.order) || 0, body,
      sections: arr<any>(fm.sections).map(s => ({ id: str(s.id), title: str(s.title), sources: arr<any>(s.sources).map(x => ({ transcriptId: str(x.transcript_id), pages: arr<number>(x.pages) })) })) }
  },
  stringify: (d: NoFile<KnowledgeDoc>) => join({ id: d.id, type: 'knowledge_doc', title: d.title, order: d.order, sections: d.sections.map(s => ({ id: s.id, title: s.title, sources: s.sources.map(x => ({ transcript_id: x.transcriptId, pages: x.pages })) })) }, d.body)
}
export const problemFormat = {
  parse(t: string): NoFile<Problem> {
    const { fm, body } = split(t); need(fm, 'problem'); const [stem, solution, myMethod] = parts(body, PROBLEM), s = fm.source ?? {}
    if (!stem) throw new FormatError(tx`缺少「## 题干」部分`)
    return { id: fm.id, displayNo: str(fm.display_no), tags: arr<unknown>(fm.tags).map(x => str(x)), sections: arr<unknown>(fm.sections).map(x => str(x)),
      subQuestions: arr<any>(fm.sub_questions).map(q => ({ id: str(q.id), label: str(q.label), summary: str(q.summary) })),
      solutionSource: ['raw_paired', 'ai_generated', 'user_written'].includes(fm.solution_source) ? fm.solution_source : 'none',
      solutionNote: fm.solution_note ? str(fm.solution_note) : undefined,
      source: { kind: ['clipboard', 'manual'].includes(s.kind) ? s.kind : 'raw', rawFileId: s.raw_file_id, transcriptId: s.transcript_id, pages: s.pages, no: s.no, capture: s.capture },
      reviewed: !!fm.is_reviewed, stem, solution: solution!, myMethod: myMethod! }
  },
  stringify: (p: NoFile<Problem>) => join({ id: p.id, type: 'problem', display_no: p.displayNo, tags: p.tags, sections: p.sections, sub_questions: p.subQuestions,
    solution_source: p.solutionSource, solution_note: p.solutionNote || undefined,
    source: Object.fromEntries(Object.entries({ kind: p.source.kind, raw_file_id: p.source.rawFileId, transcript_id: p.source.transcriptId, pages: p.source.pages, no: p.source.no, capture: p.source.capture }).filter(([, v]) => v !== undefined)),
    is_reviewed: p.reviewed }, unparts(PROBLEM, [p.stem, p.solution, p.myMethod]))
}
export const cardFormat = {
  parse(t: string): NoFile<Card> {
    const { fm, body } = split(t); need(fm, 'card'); const s = fm.source ?? {}
    return { id: fm.id, title: str(fm.title, tx`未命名`), summaryFormula: str(fm.summary_formula), body,
      source: { kind: s.kind ?? 'manual', sessionId: s.session_id, problemId: s.problem_id, sectionId: s.section_id },
      edges: arr<any>(fm.edges).filter(e => e?.to && ['prerequisite', 'derives', 'contrast', 'related'].includes(e.relation)).map(e => ({ to: str(e.to), relation: e.relation, label: str(e.label) })),
      links: arr<any>(fm.links).filter(l => l?.id && ['problem', 'archetype'].includes(l.type)).map(l => ({ type: l.type, id: str(l.id), origin: l.origin ?? 'manual' })) }
  },
  stringify: (c: NoFile<Card>) => join({ id: c.id, type: 'card', title: c.title, summary_formula: c.summaryFormula,
    source: Object.fromEntries(Object.entries({ kind: c.source.kind, session_id: c.source.sessionId, problem_id: c.source.problemId, section_id: c.source.sectionId }).filter(([, v]) => v !== undefined)),
    edges: c.edges, links: c.links }, c.body)
}
const subIds = (v: unknown) => arr<unknown>(v).map(x => str(x))
export const archetypeFormat = {
  parse(t: string): NoFile<Archetype> {
    const { fm, body } = split(t); need(fm, 'archetype'); const [trigger, method, canonicalSolution] = parts(body, ARCHETYPE)
    if (!fm.canonical?.problem_id) throw new FormatError(tx`缺少示例题目（canonical.problem_id）`)
    return { id: fm.id, title: str(fm.title, tx`未命名`), order: Number(fm.order) || 0, canonical: { problemId: str(fm.canonical.problem_id), subQuestionIds: subIds(fm.canonical.sub_question_ids) },
      problems: arr<any>(fm.problems).filter(x => x?.problem_id).map(x => ({ problemId: str(x.problem_id), subQuestionIds: subIds(x.sub_question_ids), variationNote: str(x.variation_note) })),
      trigger: trigger!, method: method!, canonicalSolution: canonicalSolution! }
  },
  stringify: (a: NoFile<Archetype>) => join({ id: a.id, type: 'archetype', title: a.title, order: a.order, canonical: { problem_id: a.canonical.problemId, sub_question_ids: a.canonical.subQuestionIds },
    problems: a.problems.map(x => ({ problem_id: x.problemId, sub_question_ids: x.subQuestionIds, variation_note: x.variationNote })) },
    unparts(ARCHETYPE, [a.trigger, a.method, a.canonicalSolution]))
}
