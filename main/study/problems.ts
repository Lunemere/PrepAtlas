import fs from 'node:fs'
import path from 'node:path'
import { tx } from '@shared/i18n'
import { joinStem, pairAnswer, similarity, splitProblems, subQuestionsOf } from '@shared/markdown'
import type { ImportResult, Problem, RawFile, SolutionSource } from '@shared/types'
import { getSettings } from '../core/settings'
import { changed, vault } from '../core/state'
import { newId } from '../core/util'
import { startSolve } from './solve'

/** 题目里引用的图片都放在转写稿目录，存盘时改成从所在目录出发的相对路径；交给 agent 时改回来 */
export const toVaultImages = (md: string): string => md.replace(/\]\((?:\.\.\/01_transcripts\/)?assets\//g, '](../01_transcripts/assets/')
export const fromVaultImages = (md: string): string => md.replace(/\]\(\.\.\/01_transcripts\/assets\//g, '](assets/')
export function copyAssets(subjectId: string, md: string, dir: string): void {
  for (const m of md.matchAll(/\]\((?:\.\.\/01_transcripts\/)?assets\/([\w.-]+)\)/g)) { const f = path.join(vault().dir(subjectId), '01_transcripts/assets', m[1]!); if (fs.existsSync(f)) { fs.mkdirSync(path.join(dir, 'assets'), { recursive: true }); fs.copyFileSync(f, path.join(dir, 'assets', m[1]!)) } }
}

export interface NewProblem { stem: string; sections?: string[]; solution: string; solutionSource: SolutionSource; solutionNote?: string; source: Problem['source'] }
export function createProblem(subjectId: string, p: NewProblem): Problem {
  const v = vault(), no = `P${String(v.nextNo(subjectId, 'problem')).padStart(3, '0')}`, raw = v.subject(subjectId).rawFiles.find(r => r.id === p.source.rawFileId)
  return v.create(subjectId, 'problem', { id: newId('prob'), displayNo: no, tags: [], sections: p.sections ?? [], subQuestions: subQuestionsOf(p.stem), solutionSource: p.solutionSource, solutionNote: p.solutionNote, source: p.source, reviewed: false, stem: p.stem, solution: p.solution, myMethod: '' }, raw ? `${no}_${path.parse(raw.name).name.slice(0, 40)}_Q${p.source.no}` : no)
}
export function findDuplicate(subjectId: string, text: string): string | undefined { return vault().list(subjectId, 'problem').map(p => ({ id: p.id, s: similarity(p.stem, text) })).filter(x => x.s >= .85).sort((a, b) => b.s - a.s)[0]?.id }

// ---------- 作业与往年题：从转写稿到题库 ----------
interface PaperProblem { no: number; stem: string; solution: string; pages: number[]; transcriptId: string }
interface Paper { raw: RawFile; problems: PaperProblem[]; /** 题目和答案的转写稿都已确认 */ checked: boolean }

const questionOf = (subjectId: string, rawId: string): RawFile | undefined => { const raws = vault().subject(subjectId).rawFiles, r = raws.find(x => x.id === rawId); return r?.answerOf ? raws.find(x => x.id === r.answerOf) : r }
/** 按当前使用的转写稿切出一份资料的题目，并配上同一份资料或答案卷里的答案。标题不合约定时返回 null */
export function readPaper(subjectId: string, rawId: string): Paper | null {
  const v = vault(), raw = questionOf(subjectId, rawId); if (!raw || raw.partition === 'ppt') return null
  const all = v.list(subjectId, 'transcript'), active = (r: RawFile) => all.find(t => t.id === r.activeTranscriptId), t = active(raw), sheets = v.subject(subjectId).rawFiles.filter(r => r.answerOf === raw.id); if (!t) return null
  try {
    const answers = sheets.flatMap(r => { const a = active(r); return a ? splitProblems(a.body) : [] })
    return { raw, checked: t.checked && sheets.every(r => active(r)?.checked), problems: splitProblems(t.body).map(p => ({ no: p.no, stem: toVaultImages(joinStem(p.stem, p.subs)), solution: toVaultImages(pairAnswer(p, answers)), pages: p.pages, transcriptId: t.id })) }
  } catch { return null }
}
/** 把题目放进题库，可以重复执行：已有的题只补上缺少的答案，不改动用户写过的内容 */
export function importProblems(subjectId: string, rawId: string, ai: boolean): ImportResult | null {
  const v = vault(), paper = readPaper(subjectId, rawId); if (!paper?.problems.length) return null
  const r: ImportResult = { created: 0, updated: 0, skipped: 0, waiting: !paper.checked }, { raw } = paper, touched: string[] = []
  v.changeset(tx`从 ${raw.name} 生成题目`, () => {
    const have = v.list(subjectId, 'problem'), mine = have.filter(p => p.source.rawFileId === raw.id)
    for (const q of paper.problems) {
      const source: Problem['source'] = { kind: 'raw', rawFileId: raw.id, transcriptId: q.transcriptId, pages: q.pages, no: q.no }
      const others = have.filter(p => p.source.rawFileId !== raw.id).map(p => ({ p, s: similarity(p.stem, q.stem) })).sort((a, b) => b.s - a.s)[0]
      // 之前手动录入过的同一道题，改为归到这份资料名下
      const old = mine.find(p => p.source.no === q.no && similarity(p.stem, q.stem) > .6) ?? mine.find(p => similarity(p.stem, q.stem) >= .9) ?? (others && others.s >= .97 && others.p.source.kind !== 'raw' ? others.p : undefined)
      if (old) {
        const n: Problem = { ...old, source: { ...source, capture: old.source.capture } }
        if (q.solution && ['none', 'ai_generated'].includes(old.solutionSource)) Object.assign(n, { solution: q.solution, solutionSource: 'raw_paired', solutionNote: undefined })
        if (JSON.stringify(n) !== JSON.stringify(old)) { v.save('problem', n); r.updated++ }
        touched.push(old.id); continue
      }
      if (others && others.s >= .97) { r.skipped++; continue }
      touched.push(createProblem(subjectId, { stem: q.stem, solution: q.solution, solutionSource: q.solution ? 'raw_paired' : 'none', source }).id); r.created++
    }
    if (!raw.organized) v.updateSubject(subjectId, m => { m.rawFiles.find(x => x.id === raw.id)!.organized = true })
  })
  changed(subjectId); if (ai && paper.checked) startSolve(subjectId, touched, { label: true, title: raw.name, solve: getSettings().autoSolve })
  return r
}
/** 转写稿改动后，让没有被用户改过的题干和原卷答案跟着更新 */
export function followTranscript(subjectId: string, before: Paper | null): void {
  const v = vault(), after = before && readPaper(subjectId, before.raw.id); if (!after) return
  for (const p of v.list(subjectId, 'problem')) {
    if (p.source.rawFileId !== before.raw.id) continue
    const b = before.problems.find(x => x.no === p.source.no), a = after.problems.find(x => x.no === p.source.no); if (!b || !a || similarity(a.stem, b.stem) < .6) continue
    const n: Problem = { ...p, source: { ...p.source, transcriptId: a.transcriptId, pages: a.pages } }
    if (p.stem === b.stem) Object.assign(n, { stem: a.stem, subQuestions: subQuestionsOf(a.stem) })
    if (p.solutionSource === 'raw_paired' && p.solution === b.solution && a.solution !== b.solution) Object.assign(n, { solution: a.solution, solutionSource: a.solution ? 'raw_paired' : 'none', solutionNote: undefined })
    if (JSON.stringify(n) !== JSON.stringify(p)) v.save('problem', n)
  }
}
/** 改变一份资料是题目还是答案。改成答案时，由它生成的题目会删除，再把答案配到对应的题上 */
export function setAnswerOf(subjectId: string, rawId: string, target: string | undefined, ai: boolean): void {
  const v = vault(), raw = v.subject(subjectId).rawFiles.find(r => r.id === rawId); if (!raw || raw.answerOf === target) return
  if (target && v.subject(subjectId).rawFiles.some(r => r.answerOf === rawId)) throw new Error(tx`这份资料自己还有答案卷，请先把那份答案改掉`)
  v.changeset(tx`更改 ${raw.name} 的内容`, () => {
    const before = raw.answerOf ? readPaper(subjectId, rawId) : null
    if (target) for (const p of v.list(subjectId, 'problem')) if (p.source.rawFileId === rawId) v.remove(subjectId, 'problem', p.id)
    v.updateSubject(subjectId, m => { const r = m.rawFiles.find(x => x.id === rawId)!; delete r.organized; if (target) r.answerOf = target; else delete r.answerOf })
    followTranscript(subjectId, before)
  })
  changed(subjectId)
  const q = questionOf(subjectId, rawId); if (!target || q?.organized) importProblems(subjectId, rawId, ai)
}
