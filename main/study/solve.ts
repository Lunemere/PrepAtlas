import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { checkSolutionPrompt, solvePrompt } from '@prompts'
import { tx } from '@shared/i18n'
import { parseSections } from '@shared/markdown'
import type { Job } from '@shared/types'
import { ask } from '../agent/ask'
import { AgentError } from '../agent/types'
import { registerJob, startJob } from '../core/jobs'
import { log } from '../core/log'
import { getSettings, profileFor } from '../core/settings'
import { changed, vault } from '../core/state'
import { sectionTexts } from './context'
import { labelProblems, LABEL_BATCH } from './label'
import { copyAssets, fromVaultImages } from './problems'

/**
 * 为没有解答的题写参考答案。label 为真时，先给没有知识点的题挂知识点并检查原卷答案，解题时就能用上课程内容。
 * 没有事可做或没有可用的 agent 时返回 null。
 */
export function startSolve(subjectId: string, ids: string[], o: { label?: boolean; solve?: boolean; title?: string } = {}): Job | null {
  const v = vault(), ps = v.list(subjectId, 'problem').filter(p => ids.includes(p.id)), docs = v.list(subjectId, 'doc').length > 0, solve = o.solve === false ? [] : ps.filter(p => !p.solution.trim())
  const label = o.label ? ps.filter(p => (docs && !p.sections.length) || p.solutionSource === 'raw_paired') : [], items: { label: string; target: string }[] = []
  for (let a = 0; a < label.length; a += LABEL_BATCH) { const b = label.slice(a, a + LABEL_BATCH); items.push({ label: tx`标注知识点、检查答案：${b.length > 1 ? `${b[0]!.displayNo}–${b.at(-1)!.displayNo}` : b[0]!.displayNo}`, target: `label|${b.map(p => p.id).join(',')}` }) }
  items.push(...solve.map(p => ({ label: tx`解答 ${p.displayNo}`, target: p.id }))); if (!items.length) return null
  try { if (solve.length) profileFor('solve'); if (label.length) profileFor('organize') } catch { return null }
  return startJob(subjectId, 'solve', o.title ? tx`处理 ${o.title} 的 ${ps.length} 道题` : ps.length === 1 ? tx`解答 ${ps[0]!.displayNo}` : tx`为 ${ps.length} 道题生成参考解答`, items)
}
const part = (target: string) => { const [kind, ids] = target.split('|'); return ids === undefined ? { kind: 'solve' as const, ids: [kind!] } : { kind: kind as 'label' | 'links', ids: ids.split(',') } }
registerJob('solve', {
  phase: i => ({ label: 0, solve: 1, links: 2 })[part(i.target).kind],
  async run(j, i, ctx) {
    const v = vault(), t = part(i.target)
    if (t.kind === 'links') return // 0.2.0 及更早版本留下的步骤，已经取消
    if (t.kind === 'label') {
      const ps = v.list(j.subjectId, 'problem').filter(p => t.ids.includes(p.id)); if (!ps.length) return
      try {
        const got = await labelProblems(j.subjectId, v.list(j.subjectId, 'doc').map((d, n) => ({ name: `doc-${n + 1}`, title: d.title, body: d.body, ids: parseSections(d.body).map(s => s.id) })), ps.map(p => ({ key: p.id, stem: p.stem, answer: p.solutionSource === 'raw_paired' ? p.solution : '' })), ctx)
        for (const m of got) { const p = ps.find(x => x.id === m.key); if (p) v.update(j.subjectId, 'problem', p.id, x => {
          if (!x.sections.length) x.sections = [...new Set(m.sections)]
          if (x.solutionSource === 'raw_paired' && x.solution === p.solution) x.solutionNote = m.answer_match === false ? tx`原卷答案看起来不属于这道题：${m.note}` : m.answer_correct === false ? tx`原卷答案可能有误：${m.note}` : undefined
        }) }
        changed(j.subjectId)
      } catch (e) {
        // 标注不成功不影响解题；登录、额度这类问题会让后面同样失败，仍然报错
        if (ctx.signal.aborted || (e instanceof AgentError && ['auth', 'quota', 'not_found', 'network', 'rate_limit', 'canceled'].includes(e.code))) throw e
        log('warn', 'label.failed', { error: (e as Error).name })
      }
      return
    }
    const p = v.get(j.subjectId, 'problem', t.ids[0]!); if (p.solution.trim()) return
    const dir = path.join(ctx.dir, 'work'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true })
    // 没有图片时 agent 不需要打开任何文件，也就不给它工具
    const know = sectionTexts(j.subjectId, p.sections), problem = fromVaultImages(p.stem), opt = (md: string) => ({ signal: ctx.signal, onProgress: ctx.progress, timeoutMs: 15 * 60_000, access: /!\[/.test(md) ? 'read' as const : 'none' as const }); copyAssets(j.subjectId, p.stem + know, dir)
    // 还没有知识点的题，在解题时顺便挂上
    const secs = p.sections.length ? [] : v.list(j.subjectId, 'doc').flatMap(d => d.sections.map(x => ({ id: x.id, title: `${d.title} › ${x.title}` })))
    const s = await ask('solve', dir, solvePrompt({ problem, knowledge: fromVaultImages(know) || '（无）', sections: secs.map(x => `${x.id}｜${x.title}`).join('\n'), images: /!\[/.test(p.stem + know) }), z.object({ solution: z.string().min(1), note: z.string(), ...(secs.length > 0 && { sections: z.array(z.string()) }) }), opt(p.stem + know)); ctx.cost(s.costUsd)
    let note = s.value.note
    if (getSettings().modelVerify) {
      ctx.progress(tx`正在独立检查解答`)
      const c = await ask('verify', dir, checkSolutionPrompt({ problem, solution: s.value.solution, images: /!\[/.test(p.stem) }), z.object({ correct: z.boolean(), note: z.string() }), opt(p.stem)); ctx.cost(c.costUsd)
      if (!c.value.correct) note = [note, tx`检查时发现问题：${c.value.note}`].filter(Boolean).join('\n\n')
    }
    // 解答期间用户可能已经自己写了答案，不覆盖
    v.update(j.subjectId, 'problem', p.id, x => { const got = (s.value as { sections?: string[] }).sections; if (got && !x.sections.length) x.sections = got.filter(y => secs.some(z => z.id === y)); if (x.solution.trim()) return; x.solution = s.value.solution; x.solutionSource = 'ai_generated'; x.solutionNote = note || undefined }); changed(j.subjectId)
  }
})
