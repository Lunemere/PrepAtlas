import path from 'node:path'
import { z } from 'zod'
import { cardPrompt, edgesPrompt, linksPrompt } from '@prompts'
import { tx } from '@shared/i18n'
import type { Card, CardDraft, CardSource, DraftEdge, EdgeSuggestion, LinkSuggestion, Relation } from '@shared/types'
import { DIRECTED, RELATION_LABEL } from '@shared/types'
import { ask } from '../agent/ask'
import { changed, db, vault } from '../core/state'
import { newId, writeJson } from '../core/util'
import { wouldCycle } from '../library/vault'
import { cardLines, inTmp } from './context'
import { copyAssets, fromVaultImages } from './problems'

// ---------- 候选卡片 ----------
const RelationZ = z.enum(['prerequisite', 'derives', 'contrast', 'related'])
export const CardZ = z.object({
  title: z.string().min(1), summary_formula: z.string(), body: z.string().min(1), merge_into: z.string(),
  edges: z.array(z.object({ to: z.string().describe('已有卡片 id'), relation: RelationZ, direction: z.enum(['in', 'out']) }))
})
/** 只关联正在讨论的那道题，不替用户推荐别的题。连线只保留确实存在的 id；没有给出已有卡片时按标题再查一次重 */
export function toDrafts(subjectId: string, raw: z.infer<typeof CardZ>[], source: CardSource): CardDraft[] {
  const v = vault(), cards = v.list(subjectId, 'card'), ids = new Set(cards.map(c => c.id)), norm = (s: string) => s.replace(/[\s（）()·、,，]/g, '').toLowerCase()
  return raw.slice(0, 3).map(c => {
    const same = ids.has(c.merge_into) ? c.merge_into : cards.find(x => norm(x.title) === norm(c.title))?.id, seen = new Set<string>()
    const edges: DraftEdge[] = c.edges.filter(e => ids.has(e.to) && !seen.has(e.to) && seen.add(e.to)).slice(0, 3).map(e => ({ card: e.to, relation: e.relation, label: RELATION_LABEL[e.relation], dir: DIRECTED.includes(e.relation) ? e.direction : 'out' }))
    return { title: c.title.trim(), summaryFormula: c.summary_formula.trim(), body: c.body.trim(), edges, links: source.problemId ? [{ type: 'problem' as const, id: source.problemId, origin: 'problem_chat' as const }] : [], source, ...(same && { mergeInto: same }) }
  })
}
export function makeCards(subjectId: string, text: string, source: CardSource): Promise<CardDraft[]> {
  return inTmp(async dir => {
    const images = /!\[/.test(text); if (images) copyAssets(subjectId, text, dir)
    const r = await ask('card', dir, cardPrompt({ source: fromVaultImages(text), cards: cardLines(vault().list(subjectId, 'card'), text), images }), z.object({ cards: z.array(CardZ).min(1).max(3) }), { timeoutMs: 5 * 60_000, access: images ? 'read' : 'none' })
    return toDrafts(subjectId, r.value.cards, source)
  })
}
/** 用户确认后写入。会形成循环的有方向连线不加入，返回说明 */
export function addCard(subjectId: string, d: CardDraft, from?: { sessionId: string; messageId: string; index: number }): { card: Card; warnings: string[] } {
  const v = vault(), warnings: string[] = []
  const card = v.changeset(tx`新建知识卡「${d.title}」`, () => {
    const n = `C${String(v.nextNo(subjectId, 'card')).padStart(3, '0')}`
    let c = v.create(subjectId, 'card', { id: newId('card'), title: d.title.trim() || tx`未命名`, summaryFormula: d.summaryFormula, body: d.body, source: d.source, edges: [], links: d.links }, `${n}_${d.title}`)
    for (const e of d.edges) { const [a, b] = e.dir === 'in' ? [e.card, c.id] : [c.id, e.card]; try { connectCards(subjectId, a, b, e.relation, e.label) } catch (x) { warnings.push((x as Error).message) } }
    return (c = v.get(subjectId, 'card', c.id))
  })
  if (from) { const m = v.chat(subjectId, from.sessionId).messages.find(x => x.id === from.messageId); if (m?.cards?.[from.index]) { m.cards[from.index]!.addedAs = card.id; v.appendChat(subjectId, from.sessionId, m) } }
  changed(subjectId); return { card, warnings }
}
export function connectCards(subjectId: string, from: string, to: string, relation: Relation, label: string): void {
  const v = vault(), cards = v.list(subjectId, 'card'), title = (id: string) => cards.find(c => c.id === id)?.title ?? id; if (from === to) throw new Error(tx`不能连接到自己`)
  if (cards.find(c => c.id === from)?.edges.some(e => e.to === to) || cards.find(c => c.id === to)?.edges.some(e => e.to === from)) throw new Error(tx`「${title(from)}」与「${title(to)}」之间已有连线`)
  if (DIRECTED.includes(relation) && wouldCycle(cards, from, to)) throw new Error(tx`「${title(from)}」→「${title(to)}」会让推导关系形成循环，请改变方向或类型`)
  v.update(subjectId, 'card', from, c => { c.edges.push({ to, relation, label: label || RELATION_LABEL[relation] }) })
}

// ---------- 关联与补链 ----------
/** 推荐写入待确认列表，被拒绝过的不会再出现。返回费用 */
export async function suggestLinks(subjectId: string, scope: { cardId?: string; problemIds?: string[]; archetypeId?: string }, ctx: { signal?: AbortSignal; progress?: (m: string) => void } = {}): Promise<number> {
  const v = vault(), cards = v.list(subjectId, 'card').filter(c => !scope.cardId || c.id === scope.cardId); if (!cards.length) return 0
  const ps = scope.archetypeId ? [] : v.list(subjectId, 'problem').filter(p => !scope.problemIds || scope.problemIds.includes(p.id)), as = scope.archetypeId ? v.list(subjectId, 'archetype').filter(a => a.id === scope.archetypeId) : []
  const targets = [...ps.map(p => ({ type: 'problem' as const, id: p.id, title: p.displayNo, content: p.stem.slice(0, 500), tags: p.tags })), ...as.map(a => ({ type: 'archetype' as const, id: a.id, title: a.title, content: a.trigger.slice(0, 500), tags: [] as string[] }))]; if (!targets.length) return 0
  return inTmp(async dir => {
    writeJson(path.join(dir, 'cards.json'), cards.map(c => ({ id: c.id, title: c.title, formula: c.summaryFormula, body: c.body }))); writeJson(path.join(dir, 'targets.json'), targets); writeJson(path.join(dir, 'existing.json'), cards.flatMap(c => c.links.map(l => ({ card_id: c.id, target_id: l.id }))))
    const r = await ask('card', dir, linksPrompt(!!scope.archetypeId), z.object({ links: z.array(z.object({ card_id: z.string(), target_id: z.string(), reason: z.string() })) }), { signal: ctx.signal, onProgress: ctx.progress })
    for (const l of r.value.links) { const c = cards.find(x => x.id === l.card_id), t = targets.find(x => x.id === l.target_id); if (c && t && !c.links.some(x => x.id === t.id)) db().suggest(subjectId, { cardId: c.id, targetType: t.type, targetId: t.id, reason: l.reason }) }
    changed(subjectId); return r.costUsd
  })
}
export function resolveSuggestion(subjectId: string, s: LinkSuggestion, accept: boolean): void {
  if (accept) vault().update(subjectId, 'card', s.cardId, c => { if (!c.links.some(l => l.id === s.targetId)) c.links.push({ type: s.targetType, id: s.targetId, origin: 'ai_suggested' }) })
  db().resolveSuggestion(s, accept); changed(subjectId)
}
export function suggestEdges(subjectId: string): Promise<EdgeSuggestion[]> {
  const cards = vault().list(subjectId, 'card'), linked = new Set(cards.flatMap(c => (c.edges.length ? [c.id, ...c.edges.map(e => e.to)] : []))), ids = new Set(cards.map(c => c.id))
  if (cards.length < 2) throw new Error(tx`至少需要两张卡片`); if (cards.every(c => linked.has(c.id))) throw new Error(tx`所有卡片都已有连线`)
  return inTmp(async dir => {
    writeJson(path.join(dir, 'cards.json'), cards.map(c => ({ id: c.id, title: c.title, formula: c.summaryFormula, body: c.body, isolated: !linked.has(c.id) })))
    const r = await ask('card', dir, edgesPrompt(), z.object({ edges: z.array(z.object({ from: z.string(), to: z.string(), relation: RelationZ, label: z.string() })) }))
    return r.value.edges.filter(e => ids.has(e.from) && ids.has(e.to) && e.from !== e.to && !(DIRECTED.includes(e.relation) && wouldCycle(cards, e.from, e.to)))
  })
}
