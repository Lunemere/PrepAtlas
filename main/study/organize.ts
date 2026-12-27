import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { docPrompt, outlinePrompt } from '@prompts'
import { tx } from '@shared/i18n'
import { badFormulas, joinStem, pageNumbers, pageText, parseSections, similarity, splitProblems } from '@shared/markdown'
import type { DocSection, Job, KnowledgeDoc, OrganizeState, Outline, OutlineChapter, Problem, SectionSource, Staged, StagedDoc, StagedProblem, Transcript } from '@shared/types'
import { runToEnd } from '../agent'
import { cancelJob, registerJob, stagingRoot, startJob, type ItemCtx } from '../core/jobs'
import { getSettings, profileFor } from '../core/settings'
import { changed, db, emit, vault } from '../core/state'
import { atomicWrite, newId, now, readJson, readText, writeJson } from '../core/util'
import { labelProblems, LABEL_BATCH, type Label } from './label'
import { createProblem, fromVaultImages, toVaultImages } from './problems'
import { startSolve } from './solve'

const get = (id: string): OrganizeState => { const s = db().organizes().find(o => o.id === id); if (!s) throw new Error(tx`这次整理已不存在`); return s }
const save = (s: OrganizeState): OrganizeState => { db().saveOrganize(s); emit({ type: 'organize', state: s }); return s }
export const organizes = (subjectId: string): OrganizeState[] => db().organizes().filter(o => o.subjectId === subjectId && o.stage !== 'done')

const partitionOf = (subjectId: string) => { const m = new Map(vault().subject(subjectId).rawFiles.map(r => [r.id, r])); return (t: Transcript) => m.get(t.rawFileId) }
const chosen = (s: OrganizeState): Transcript[] => vault().list(s.subjectId, 'transcript').filter(t => s.transcriptIds.includes(t.id))

export function startOrganize(subjectId: string, transcriptIds: string[]): OrganizeState {
  profileFor('organize')
  const part = partitionOf(subjectId), ts = vault().list(subjectId, 'transcript').filter(t => transcriptIds.includes(t.id) && part(t)?.partition === 'ppt'); if (!ts.length) throw new Error(tx`请先选择课件的转写稿`)
  const s: OrganizeState = { id: newId('org'), subjectId, stage: 'outline_running', transcriptIds: ts.map(t => t.id), createdAt: now() }
  save(s); startJob(subjectId, 'outline', tx`拟定知识文档提纲`, [{ label: tx`阅读课件并划分章节`, target: s.id }]); return s
}

// ---------- 提纲 ----------
const Pages = z.array(z.number().int())
const OutlineSchema = z.object({ chapters: z.array(z.object({ title: z.string().min(1), summary: z.string().default(''), sources: z.array(z.object({ transcript: z.string(), pages: Pages })).min(1) })).min(1), skipped: z.array(z.object({ transcript: z.string(), page: z.number().int(), reason: z.string() })).default([]) })

export function checkOutline(raw: unknown, ts: Pick<Transcript, 'id' | 'body'>[]): string | null {
  const p = OutlineSchema.safeParse(raw); if (!p.success) return z.prettifyError(p.error).slice(0, 800)
  const errs: string[] = [], seen = new Set([...p.data.chapters.flatMap(c => c.sources.flatMap(s => s.pages.map(n => `${s.transcript}#${n}`))), ...p.data.skipped.map(s => `${s.transcript}#${s.page}`)])
  const ids = new Set(ts.map(t => t.id)); for (const c of p.data.chapters) for (const s of c.sources) if (!ids.has(s.transcript)) errs.push(tx`章节「${c.title}」引用了不存在的文件 ${s.transcript}`)
  for (const t of ts) { const miss = pageNumbers(t.body).filter(n => !seen.has(`${t.id}#${n}`)); if (miss.length) errs.push(tx`${t.id} 的第 ${miss.join(tx`、`)} 页既没有归入任何一章，也没有写明舍弃理由`); else if (!pageNumbers(t.body).length && !p.data.chapters.some(c => c.sources.some(s => s.transcript === t.id))) errs.push(tx`${t.id} 没有归入任何一章`) }
  return errs.length ? errs.slice(0, 20).join('\n') : null
}
registerJob('outline', {
  async run(j, i, ctx) {
    const s = get(i.target), part = partitionOf(j.subjectId), ts = chosen(s).filter(t => part(t)?.partition === 'ppt'), input = path.join(ctx.dir, 'input'), out = path.join(ctx.dir, 'output')
    for (const d of [input, path.join(out, 'exercises')]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }) }
    for (const t of ts) fs.writeFileSync(path.join(input, `${t.id}.md`), t.body)
    writeJson(path.join(input, 'existing.json'), vault().list(j.subjectId, 'doc').map(d => ({ id: d.id, title: d.title, sections: d.sections.map(x => x.title) })))
    const f = path.join(out, 'outline.json')
    const r = await runToEnd({ kind: 'organize', workDir: ctx.dir, prompt: outlinePrompt(), access: 'write', timeoutMs: 30 * 60_000 }, { signal: ctx.signal, onProgress: ctx.progress, check: () => {
      let raw: unknown; try { raw = JSON.parse(readText(f)) } catch (e) { return tx`output/outline.json 不存在或不是有效的 JSON：${(e as Error).message}` }
      const errs = [checkOutline(raw, ts)]
      for (const x of fs.existsSync(path.join(out, 'exercises')) ? fs.readdirSync(path.join(out, 'exercises')) : []) try { splitProblems(readText(path.join(out, 'exercises', x))) } catch (e) { errs.push(tx`output/exercises/${x}：${(e as Error).message}`) }
      return errs.filter(Boolean).join('\n') || null
    } })
    ctx.cost(r.costUsd ?? 0)
    const o = OutlineSchema.parse(JSON.parse(readText(f)))
    s.outline = { chapters: o.chapters.map((c, n) => ({ key: `c${n + 1}`, title: c.title, summary: c.summary, sources: c.sources.map(x => ({ transcriptId: x.transcript, pages: x.pages })) })), skipped: o.skipped.map(x => ({ transcriptId: x.transcript, page: x.page, reason: x.reason })) }
    const ex = path.join(out, 'exercises'); for (const t of ts) { const e = path.join(ex, `${t.id}.md`); if (fs.existsSync(e)) atomicWrite(path.join(orgDir(s.id), 'exercises', `${t.id}.md`), readText(e)) }
    s.stage = 'outline_review'; s.error = undefined; save(s)
  },
  failed: j => fail(j.items[0]!.target, j)
})
const orgDir = (id: string): string => path.join(path.dirname(stagingRoot()), 'organize', id)
function fail(id: string, j: Job): void { const s = db().organizes().find(o => o.id === id); if (!s || s.stage === 'done') return; s.error = j.items.find(i => i.error)?.error ?? tx`已取消`; save(s) }

export function confirmOutline(id: string, outline: Outline): OrganizeState {
  const s = get(id); if (s.stage !== 'outline_review') throw new Error(tx`提纲已经确认过了`)
  s.outline = outline; s.stage = 'organizing'; s.error = undefined; s.staged = undefined
  const problems = collectProblems(s), items = outline.chapters.map(c => ({ label: tx`整理「${c.title}」`, target: `${s.id}|doc|${c.key}` }))
  for (let a = 0; a < problems.length; a += LABEL_BATCH) items.push({ label: tx`标注题目 ${a + 1}–${Math.min(problems.length, a + LABEL_BATCH)}`, target: `${s.id}|map|${a}` })
  if (!items.length) throw new Error(tx`没有可以整理的内容`)
  s.staged = { jobId: '', docs: [], problems, sectionMap: {}, skipped: outline.skipped }; save(s)
  const j = startJob(s.subjectId, 'organize', tx`整理知识文档与题目`, items); s.staged.jobId = j.id; return save(s)
}

// ---------- 课件里的例题与习题 ----------
export function collectProblems(s: OrganizeState): StagedProblem[] {
  const v = vault(), raws = v.subject(s.subjectId).rawFiles, have = v.list(s.subjectId, 'problem'), out: StagedProblem[] = []
  for (const t of v.list(s.subjectId, 'transcript').filter(x => s.transcriptIds.includes(x.id))) {
    const raw = raws.find(r => r.id === t.rawFileId), f = path.join(orgDir(s.id), 'exercises', `${t.id}.md`); if (raw?.partition !== 'ppt' || !fs.existsSync(f)) continue
    for (const p of splitProblems(readText(f))) {
      const text = joinStem(p.stem, p.subs), near = [...have.map(h => ({ id: h.id, s: h.source.transcriptId === t.id && h.source.no === p.no && similarity(h.stem, text) > .6 ? 1 : similarity(h.stem, text) })), ...out.map(o => ({ id: o.key, s: similarity(joinStem(o.stem, o.subs), text) }))].sort((a, b) => b.s - a.s)[0], dup = near && near.s >= .85 ? near : undefined
      out.push({ key: `p${out.length + 1}`, include: true, no: p.no, score: p.score, stem: p.stem, subs: p.subs, pages: p.pages, rawFileId: t.rawFileId, transcriptId: t.id, solution: p.answer, answerMatch: null, answerCorrect: null, note: '', sections: [], ...(dup && { duplicateOf: dup.id, duplicateAction: dup.s >= .97 ? 'skip' as const : 'keep' as const }) })
    }
  }
  return out
}

// ---------- 知识文档 ----------
/** `tr_a#1,2 tr_b#3` → 来源列表 */
export function parseSource(s: string | undefined): SectionSource[] { return (s ?? '').split(/\s+/).filter(Boolean).map(x => { const [id, pages] = x.split('#'); return { transcriptId: id!, pages: (pages ?? '').split(',').flatMap(p => { const m = p.match(/^(\d+)-(\d+)$/); return m ? Array.from({ length: Number(m[2]) - Number(m[1]) + 1 }, (_, i) => Number(m[1]) + i) : p ? [Number(p)] : [] }).filter(Number.isInteger) } }) }
export function checkDoc(md: string, chapter: OutlineChapter, existing?: Pick<KnowledgeDoc, 'sections'>): string | null {
  const secs = parseSections(md), errs: string[] = []; if (!secs.length) return tx`没有任何带标记的小节。每个 ## 标题前一行必须是 <!-- sec:标识; source:文件id#页码 -->`
  const heads = md.split('\n').filter(l => /^##\s/.test(l)).length; if (heads !== secs.length) errs.push(tx`有 ${heads} 个 ## 标题，但只有 ${secs.length} 个小节标记`)
  if (/^#\s/m.test(md.replace(/```[\s\S]*?```/g, ''))) errs.push(tx`不要写一级标题`)
  const ids = secs.map(s => s.id); if (new Set(ids).size !== ids.length) errs.push(tx`小节标识有重复`)
  const old = new Set(existing?.sections.map(s => s.id)), files = new Set(chapter.sources.map(s => s.transcriptId)), got = new Set<string>()
  for (const s of secs) {
    if (s.id.startsWith('sec_') && !old.has(s.id)) errs.push(tx`小节「${s.title}」的标识 ${s.id} 不是已有小节，新小节不要以 sec_ 开头`)
    const src = parseSource(s.attrs.source); if (!src.length && !old.has(s.id) && !s.attrs.from) errs.push(tx`小节「${s.title}」没有写来源`)
    for (const x of src) { if (!files.has(x.transcriptId) && !existing) errs.push(tx`小节「${s.title}」的来源 ${x.transcriptId} 不存在`); for (const p of x.pages) got.add(`${x.transcriptId}#${p}`) }
  }
  for (const s of chapter.sources) { const miss = s.pages.filter(p => !got.has(`${s.transcriptId}#${p}`)); if (miss.length) errs.push(tx`${s.transcriptId} 的第 ${miss.join(tx`、`)} 页没有出现在任何小节的来源中`) }
  for (const b of badFormulas(md).slice(0, 8)) errs.push(tx`公式无法解析：${b.tex.slice(0, 80)}（${b.error}）`)
  return errs.length ? errs.join('\n') : null
}
async function runDoc(s: OrganizeState, c: OutlineChapter, ctx: ItemCtx): Promise<StagedDoc> {
  const v = vault(), input = path.join(ctx.dir, 'input'), out = path.join(ctx.dir, 'output'), old = c.mergeInto ? v.get(s.subjectId, 'doc', c.mergeInto) : undefined, all = v.list(s.subjectId, 'transcript')
  for (const d of [input, out]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }) }
  writeJson(path.join(input, 'chapter.json'), { title: c.title, summary: c.summary, sources: c.sources.map(x => ({ transcript: x.transcriptId, pages: x.pages })) })
  for (const x of c.sources) { const t = all.find(y => y.id === x.transcriptId); if (!t) throw new Error(tx`转写稿已被删除`); fs.writeFileSync(path.join(input, `${t.id}.md`), x.pages.length ? x.pages.map(p => `<!-- page:${p} -->\n${pageText(t.body, p)}`).join('\n\n') : t.body) }
  if (old) fs.writeFileSync(path.join(input, 'existing.md'), fromVaultImages(old.body))
  const f = path.join(out, 'doc.md'); let tries = 0
  const r = await runToEnd({ kind: 'organize', workDir: ctx.dir, prompt: docPrompt(!!old), access: 'write', timeoutMs: 30 * 60_000 }, { signal: ctx.signal, onProgress: ctx.progress, check: () => {
    if (!fs.existsSync(f)) return tx`没有生成 output/doc.md`
    const md = readText(f), e = checkDoc(md, c, old); if (!e) return null
    if (tries++ === 0) return `请直接修改 output/doc.md 中的这些问题：\n${e}`
    return parseSections(md).length ? null : e
  } })
  ctx.cost(r.costUsd ?? 0)
  const body = readText(f).replace(/\r\n/g, '\n').replace(/^\s*<!--\s*page:\d+\s*-->\s*$/gm, '')
  return { chapterKey: c.key, title: c.title, ...(old && { mergeInto: old.id }), body, sections: parseSections(body).map(x => {
    const keep = old?.sections.find(o => o.id === x.id), src = parseSource(x.attrs.source), from = (x.attrs.from ?? '').split(',').map(y => y.trim()).filter(y => old?.sections.some(o => o.id === y))
    return { key: keep ? x.id : `${c.key}/${x.id}`, title: x.title, sources: mergeSources(keep?.sources ?? from.flatMap(y => old!.sections.find(o => o.id === y)!.sources), src), ...(from.length && { from }) }
  }) }
}
const mergeSources = (a: SectionSource[], b: SectionSource[]): SectionSource[] => { const m = new Map<string, Set<number>>(); for (const x of [...a, ...b]) { const s = m.get(x.transcriptId) ?? new Set(); x.pages.forEach(p => s.add(p)); m.set(x.transcriptId, s) } return [...m].map(([transcriptId, p]) => ({ transcriptId, pages: [...p].sort((x, y) => x - y) })) }

async function runMap(s: OrganizeState, start: number, docs: StagedDoc[], ctx: ItemCtx): Promise<Label[]> {
  const merged = new Set(docs.map(d => d.mergeInto)), old = vault().list(s.subjectId, 'doc').filter(d => !merged.has(d.id))
  return labelProblems(s.subjectId, [...docs.map((d, i) => ({ name: `new-${i + 1}`, title: d.title, body: d.body, ids: d.sections.map(x => x.key) })), ...old.map((d, i) => ({ name: `old-${i + 1}`, title: d.title, body: d.body, ids: parseSections(d.body).map(x => x.id) }))], s.staged!.problems.slice(start, start + LABEL_BATCH).map(p => ({ key: p.key, stem: joinStem(p.stem, p.subs), answer: p.solution })), ctx)
}

const part = (target: string) => { const [id, kind, arg] = target.split('|'); return { id: id!, kind: kind as 'doc' | 'map', arg: arg! } }
const result = (j: Job, itemId: string) => path.join(j.stagingDir, itemId, 'result.json')
const docsOf = (j: Job): StagedDoc[] => j.items.filter(i => part(i.target).kind === 'doc' && fs.existsSync(result(j, i.id))).map(i => readJson<StagedDoc>(result(j, i.id), null as never))
registerJob('organize', {
  phase: i => (part(i.target).kind === 'doc' ? 0 : 1),
  async run(j, i, ctx) {
    const t = part(i.target), s = get(t.id)
    writeJson(result(j, i.id), t.kind === 'doc' ? await runDoc(s, s.outline!.chapters.find(c => c.key === t.arg)!, ctx) : await runMap(s, Number(t.arg), docsOf(j), ctx))
  },
  finish(j) {
    const s = get(part(j.items[0]!.target).id), st = s.staged!, docs = docsOf(j), maps = j.items.filter(i => part(i.target).kind === 'map').flatMap(i => readJson<Label[]>(result(j, i.id), []))
    st.docs = docs
    for (const m of maps) { const p = st.problems.find(x => x.key === m.key); if (p) Object.assign(p, { sections: [...new Set(m.sections)], answerMatch: p.solution ? m.answer_match : null, answerCorrect: p.solution ? m.answer_correct : null, note: m.note }) }
    // 旧小节没有出现在合并结果中时，先按 agent 给出的 from 猜测去处，由用户确认
    for (const d of docs) if (d.mergeInto) for (const o of vault().get(s.subjectId, 'doc', d.mergeInto).sections) if (!d.sections.some(x => x.key === o.id)) st.sectionMap[o.id] = d.sections.find(x => x.from?.includes(o.id))?.key ?? ''
    s.stage = 'review'; s.error = undefined; save(s)
  },
  failed: j => fail(part(j.items[0]!.target).id, j)
})
export function updateStaged(id: string, staged: Staged): void { const s = get(id); if (s.stage !== 'review') throw new Error(tx`当前阶段不能修改`); s.staged = staged; db().saveOrganize(s) }
export function discardOrganize(id: string): void {
  const s = get(id); for (const j of db().jobs()) if ((j.kind === 'outline' || j.kind === 'organize') && j.items[0]?.target.startsWith(id)) cancelJob(j.id)
  db().deleteOrganize(id); fs.rmSync(orgDir(id), { recursive: true, force: true }); emit({ type: 'organize', state: { ...s, stage: 'done' } })
}

// ---------- 落盘 ----------
export interface CommitResult { docs: number; problems: number; unsolved: string[]; detached: string[] }
/** 由软件分配 ID，全部写入同一个变更集，可以整体撤销 */
export function commitOrganize(id: string): CommitResult {
  const s = get(id), st = s.staged, v = vault(), sid = s.subjectId; if (s.stage !== 'review' || !st) throw new Error(tx`当前没有可以确认的内容`)
  const r: CommitResult = { docs: 0, problems: 0, unsolved: [], detached: [] }
  const loose = v.list(sid, 'problem').filter(p => p.source.kind === 'raw' && !p.sections.length).map(p => p.id)
  v.changeset(tx`整理入库：${st.docs.length} 份文档，${st.problems.filter(p => p.include).length} 道题`, () => {
    const secId = new Map<string, string>(); for (const d of st.docs) for (const x of d.sections) secId.set(x.key, x.key.startsWith('sec_') ? x.key : newId('sec'))
    for (const d of st.docs) {
      const local = new Map(d.sections.map(x => [x.key.startsWith('sec_') ? x.key : x.key.slice(d.chapterKey.length + 1), secId.get(x.key)!]))
      const body = toVaultImages(d.body.replace(/^\s*<!--\s*sec:\s*([\w-]+)[^>]*-->\s*$/gm, (m, k: string) => (local.has(k) ? `<!-- sec:${local.get(k)} -->` : m))), sections: DocSection[] = d.sections.map(x => ({ id: secId.get(x.key)!, title: x.title, sources: x.sources }))
      if (d.mergeInto) v.update(sid, 'doc', d.mergeInto, o => { o.body = body; o.sections = sections; o.title = d.title })
      else { const n = v.nextNo(sid, 'doc'); v.create(sid, 'doc', { id: newId('doc'), title: d.title, order: n, sections, body }, `${String(n).padStart(2, '0')}_${d.title}`) }
      r.docs++
    }
    // 旧小节改了去处：题目与卡片来源跟着迁移；没有去处的题目留待用户重新挂载
    const moved = new Map(Object.entries(st.sectionMap).map(([o, k]) => [o, k ? secId.get(k) ?? '' : '']))
    if (moved.size) {
      for (const p of v.list(sid, 'problem')) if (p.sections.some(x => moved.has(x))) { const n: Problem = { ...p, sections: [...new Set(p.sections.map(x => moved.get(x) ?? x).filter(Boolean))] }; if (!n.sections.length) r.detached.push(p.id); v.save('problem', n) }
      for (const c of v.list(sid, 'card')) if (c.source.sectionId && moved.has(c.source.sectionId)) v.save('card', { ...c, source: { ...c.source, sectionId: moved.get(c.source.sectionId) || undefined } })
    }
    for (const p of st.problems) {
      if (!p.include || (p.duplicateOf && p.duplicateAction === 'skip')) continue
      const solution = p.answerMatch === false ? '' : toVaultImages(p.solution)
      const made = createProblem(sid, { stem: toVaultImages(joinStem(p.stem, p.subs)), sections: p.sections.map(x => secId.get(x) ?? x), solution, solutionSource: solution ? 'raw_paired' : 'none', solutionNote: p.note || undefined, source: { kind: 'raw', rawFileId: p.rawFileId, transcriptId: p.transcriptId, pages: p.pages, no: p.no } })
      if (!solution) r.unsolved.push(made.id); r.problems++
    }
    v.updateSubject(sid, m => { for (const x of m.rawFiles) if (v.list(sid, 'transcript').some(t => s.transcriptIds.includes(t.id) && t.rawFileId === x.id)) x.organized = true })
  })
  s.stage = 'done'; save(s); db().deleteOrganize(id); fs.rmSync(orgDir(id), { recursive: true, force: true }); changed(sid)
  // 先于课件生成的题目现在可以挂到知识点下了
  startSolve(sid, [...new Set([...r.unsolved, ...loose])], { label: true, solve: getSettings().autoSolve })
  return r
}
