import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { labelPrompt } from '@prompts'
import { tx } from '@shared/i18n'
import { parseSections } from '@shared/markdown'
import { ask } from '../agent/ask'
import type { ItemCtx } from '../core/jobs'
import { writeJson } from '../core/util'
import { copyAssets, fromVaultImages } from './problems'

export const LABEL_BATCH = 8
export interface LabelDoc { name: string; title: string; body: string; /** 与正文中的小节一一对应 */ ids: string[] }
export interface LabelTarget { key: string; stem: string; answer: string }
const LabelZ = z.object({ items: z.array(z.object({ key: z.string(), sections: z.array(z.string()), answer_match: z.boolean().nullable(), answer_correct: z.boolean().nullable(), note: z.string() })) })
export type Label = z.infer<typeof LabelZ>['items'][number]

/** 给一批题目挂知识点，并检查原卷答案 */
export async function labelProblems(subjectId: string, docs: LabelDoc[], targets: LabelTarget[], ctx: ItemCtx): Promise<Label[]> {
  const dir = path.join(ctx.dir, 'work'), secs: { id: string; title: string; doc: string; excerpt: string }[] = []; fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(path.join(dir, 'docs'), { recursive: true })
  for (const d of docs) { fs.writeFileSync(path.join(dir, 'docs', `${d.name}.md`), `# ${d.title}\n\n${d.body}`); const ls = d.body.split('\n'); parseSections(d.body).forEach((x, i) => secs.push({ id: d.ids[i]!, title: x.title, doc: d.title, excerpt: ls.slice(x.start + 2, x.end).join(' ').replace(/\s+/g, ' ').trim().slice(0, 160) })) }
  writeJson(path.join(dir, 'sections.json'), secs); writeJson(path.join(dir, 'problems.json'), targets.map(t => ({ key: t.key, stem: fromVaultImages(t.stem), answer: fromVaultImages(t.answer) || null }))); copyAssets(subjectId, targets.map(t => t.stem + t.answer).join('\n'), dir)
  const ids = new Set(secs.map(x => x.id)), r = await ask('organize', dir, labelPrompt(), LabelZ, { signal: ctx.signal, onProgress: ctx.progress, timeoutMs: 20 * 60_000, check: o => {
    const miss = targets.filter(t => !o.items.some(x => x.key === t.key)).map(t => t.key), bad = o.items.flatMap(x => x.sections.filter(y => !ids.has(y)))
    return miss.length ? tx`缺少这些题：${miss.join(tx`、`)}` : bad.length ? tx`这些小节 id 不存在：${bad.join(tx`、`)}` : null
  } })
  ctx.cost(r.costUsd); return r.value.items
}
