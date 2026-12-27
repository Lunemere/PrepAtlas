import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { excerpt, parseSections, similarity } from '@shared/markdown'
import type { Card, Problem } from '@shared/types'
import { vault } from '../core/state'
import { removeTemp, writeJson } from '../core/util'
import { fromVaultImages } from './problems'

/** 为 agent 准备工作目录时共用的内容 */
export async function inTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> { const d = fs.mkdtempSync(path.join(app.getPath('temp'), 'prepatlas-')); try { return await fn(d) } finally { await removeTemp(d) } }
export const write = (dir: string, name: string, text: string): void => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) }

export function problemMd(p: Problem): string {
  return fromVaultImages(`# ${p.displayNo}\n\n## 题干\n\n${p.stem}\n\n${p.subQuestions.length ? `小问 id：${p.subQuestions.map(q => `${q.id} = ${q.label}`).join('，')}\n\n` : ''}## 解答${p.solutionSource === 'ai_generated' ? '（AI 生成，可能有误）' : ''}\n\n${p.solution || '（无）'}\n\n## 学生的标签\n\n${p.tags.join('、') || '（无）'}\n\n## 学生的想法\n\n${p.myMethod || '（无）'}\n`)
}
export function indexOf(subjectId: string) {
  const v = vault(); return { cards: v.list(subjectId, 'card').map(c => ({ id: c.id, title: c.title, formula: c.summaryFormula, excerpt: c.body.slice(0, 80) })), problems: v.list(subjectId, 'problem').map(p => ({ id: p.id, no: p.displayNo, stem: excerpt(p.stem, 80) })), archetypes: v.list(subjectId, 'archetype').map(a => ({ id: a.id, title: a.title })) }
}
/** 列给模型看的已有知识卡。数量多时只留与 text 最相近的，耗时不随卡片增多而变长 */
export function cardLines(cards: Card[], text: string, max = 120): string {
  const near = cards.length <= max ? null : new Set(cards.map(c => ({ id: c.id, s: similarity(c.title + c.body, text) })).sort((a, b) => b.s - a.s).slice(0, max).map(x => x.id))
  return cards.filter(c => !near || near.has(c.id)).map(c => `${c.id}｜${c.title}｜${c.summaryFormula}`).join('\n') || '（无）'
}
export const writeIndex = (subjectId: string, dir: string): void => writeJson(path.join(dir, 'index.json'), indexOf(subjectId))
export function sectionTexts(subjectId: string, ids: string[]): string {
  return vault().list(subjectId, 'doc').flatMap(d => { const ls = d.body.split('\n'); return parseSections(d.body).filter(s => ids.includes(s.id)).map(s => ls.slice(s.start + 1, s.end).join('\n')) }).join('\n\n')
}
