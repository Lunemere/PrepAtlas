import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { tx } from '@shared/i18n'
import type { Card, CardDraft, LinkSuggestion, Relation } from '@shared/types'
import { DIRECTED, RELATION_LABEL, relationText } from '@shared/types'
import { api } from '../app/api'
import { close, confirm, go, open, patch, reload, run, showCard, toast, update, useStore } from '../app/store'
import { problemLabel, ProblemLine } from '../components/problem'
import { Act, Badge, Button, Checkbox, Dialog, Editor, Field, IconButton, Input, Notice, Select } from '../components/ui'

export const RELATIONS = (Object.keys(RELATION_LABEL) as Relation[]).map(value => ({ value, label: RELATION_LABEL[value] }))
const Name = ({ id }: { id: string }) => { const p = useStore(s => s.data!.problems.find(x => x.id === id)); return p ? <span className="flex min-w-0 gap-2"><ProblemLine p={p} /></span> : <>{tx`已删除的题目`}</> }

/** 候选卡片：确认内容、连线与关联后加入图谱 */
export function DraftDialog({ draft, from }: { draft: CardDraft; from?: { sessionId: string; messageId: string; index: number } }) {
  const data = useStore(s => s.data)!, [d, set] = useState(() => ({ ...draft, links: draft.links.filter(l => l.origin !== 'ai_suggested') })), [edges, setE] = useState(draft.edges.map(e => ({ ...e, on: true }))), [links, setL] = useState(d.links.map(l => ({ ...l, on: true }))), title = (id: string) => data.cards.find(c => c.id === id)?.title ?? tx`已删除`, same = data.cards.find(c => c.id === draft.mergeInto)
  const rest = data.cards.filter(c => !edges.some(e => e.card === c.id))
  const add = async () => { const r = await run(() => api.addCard(data.subject.id, { ...d, edges: edges.filter(e => e.on).map(({ on: _, ...e }) => e), links: links.filter(l => l.on).map(({ on: _, ...l }) => l) }, from)); if (!r) return; r.warnings.forEach(w => toast(w, true)); close(); await reload(); toast(tx`已加入知识图谱`) }
  return <Dialog title={tx`新知识卡`} width={820} onClose={() => close()} footer={<><Button onClick={() => close()}>{tx`不添加`}</Button><Act kind="primary" disabled={!d.title.trim() || !d.body.trim()} run={add}>{tx`加入知识图谱`}</Act></>}><div className="space-y-4">
    {same && <Notice tone="amber" action={<Button small onClick={() => { close(); open({ kind: 'card', id: same.id, append: d }) }}>{tx`补充到已有卡片`}</Button>}>{tx`已经有一张相近的卡片「${same.title}」。`}</Notice>}
    <div className="grid grid-cols-2 gap-4"><Field label={tx`标题`}><Input value={d.title} onChange={e => set({ ...d, title: e.target.value })} /></Field><Field label={tx`核心公式`}><Input className="font-mono text-[13px]" value={d.summaryFormula} onChange={e => set({ ...d, summaryFormula: e.target.value })} placeholder="$P(A \mid B)$" /></Field></div>
    <div><p className="mb-1 font-medium">{tx`正文`}</p><Editor label={tx`正文`} rows={9} value={d.body} onChange={body => set({ ...d, body })} /></div>
    {(edges.length > 0 || rest.length > 0) && <div><p className="mb-1.5 font-medium">{tx`与已有卡片的连线`}</p><ul className="space-y-1.5">{edges.map((e, i) => <li key={e.card} className="flex items-center gap-2"><Checkbox checked={e.on} onChange={on => setE(edges.map((x, j) => (j === i ? { ...x, on } : x)))}><span className="sr-only">{tx`采用这条连线`}</span></Checkbox><Select label={tx`连线类型`} className="w-32" value={e.relation} onChange={relation => setE(edges.map((x, j) => (j === i ? { ...x, relation, label: RELATION_LABEL[relation] } : x)))} options={RELATIONS} />{DIRECTED.includes(e.relation) ? <Button small kind="ghost" title={tx`点击改变方向`} onClick={() => setE(edges.map((x, j) => (j === i ? { ...x, dir: x.dir === 'in' ? 'out' : 'in' } : x)))}>{e.dir === 'in' ? tx`由它而来 ←` : tx`通向它 →`}</Button> : <span className="px-2.5 text-ink3">↔</span>}<span className="truncate">{title(e.card)}</span></li>)}</ul>{rest.length > 0 && <Select label={tx`添加连线`} className="mt-2 w-60" value="" onChange={v => v && setE([...edges, { card: v, relation: 'related', label: RELATION_LABEL.related, dir: 'out', on: true }])} options={[{ value: '', label: tx`添加连线…` }, ...rest.map(c => ({ value: c.id, label: c.title }))]} />}</div>}
    {links.length > 0 && <div><p className="mb-1.5 font-medium">{tx`关联的题目`}</p><ul className="space-y-1">{links.map((l, i) => <li key={l.id}><Checkbox checked={l.on} onChange={on => setL(links.map((x, j) => (j === i ? { ...x, on } : x)))}><Name id={l.id} />{l.origin === 'problem_chat' && <span className="ml-2 text-[13px] text-ink2">{tx`当前题目`}</span>}</Checkbox></li>)}</ul></div>}
  </div></Dialog>
}
export function CardDialog({ id, append }: { id: string; append?: CardDraft }) {
  const data = useStore(s => s.data)!, c = data.cards.find(x => x.id === id), [base] = useState(c), [t, setT] = useState(c?.title ?? ''), [f, setF] = useState(c?.summaryFormula ?? ''), [b, setB] = useState(c ? (append ? `${c.body}\n\n${append.body}` : c.body) : ''); if (!c) return null
  const save = async () => { await update('card', id, { title: t.trim() || c.title, summaryFormula: f, body: b, ...(append && { links: [...c.links, ...append.links.filter(l => !c.links.some(x => x.id === l.id))] }) }, base); close() }
  return <Dialog title={append ? tx`补充到「${c.title}」` : tx`编辑知识卡`} width={820} onClose={() => close()} footer={<><Button onClick={() => close()}>{tx`取消`}</Button><Act kind="primary" run={save}>{tx`保存`}</Act></>}><div className="space-y-4">{append && <Notice>{tx`新内容已接在原有正文之后，请修改合并后再保存。`}</Notice>}<div className="grid grid-cols-2 gap-4"><Field label={tx`标题`}><Input value={t} onChange={e => setT(e.target.value)} /></Field><Field label={tx`核心公式`}><Input className="font-mono text-[13px]" value={f} onChange={e => setF(e.target.value)} /></Field></div><Editor label={tx`正文`} rows={12} value={b} onChange={setB} /></div></Dialog>
}
/** 待确认的关联推荐 */
export function SuggestList({ filter, show }: { filter(s: LinkSuggestion): boolean; show: 'card' | 'target' }) {
  const data = useStore(s => s.data)!, list = data.suggestions.filter(filter); if (!list.length) return null
  const act = (s: LinkSuggestion, ok: boolean) => run(() => api.resolveSuggestion(data.subject.id, s, ok))
  return <div className="mt-3 rounded-md border border-dashed border-line2 p-3"><p className="mb-1.5 text-[13px] font-medium text-ink2">{tx`建议的关联`}</p><ul className="space-y-1.5">{list.map(s => <li key={s.cardId + s.targetId} className="flex items-center gap-2"><div className="min-w-0 flex-1"><div className="truncate">{show === 'card' ? (data.cards.find(c => c.id === s.cardId)?.title ?? '') : <Name id={s.targetId} />}</div><div className="text-[13px] text-ink2">{s.reason}</div></div><Button small onClick={() => void act(s, true)}>{tx`关联`}</Button><Button small kind="ghost" onClick={() => void act(s, false)}>{tx`忽略`}</Button></li>)}</ul></div>
}
/** 图谱右侧抽屉的内容 */
export function CardDetail({ card: c, onFind }: { card: Card; onFind(): Promise<unknown> }) {
  const data = useStore(s => s.data)!, sid = data.subject.id, ps = c.links.filter(l => l.type === 'problem').map(l => data.problems.find(p => p.id === l.id)).filter(p => !!p), title = (id: string) => data.cards.find(x => x.id === id)?.title ?? tx`已删除`
  const lines = [...c.edges.map(e => ({ from: c.id, other: e.to, text: `${relationText(e)} ${DIRECTED.includes(e.relation) ? '→' : '↔'}`, to: e.to })), ...data.cards.flatMap(x => x.edges.filter(e => e.to === c.id).map(e => ({ from: x.id, other: x.id, text: `${relationText(e)} ${DIRECTED.includes(e.relation) ? '←' : '↔'}`, to: c.id })))]
  const del = async () => { if (await confirm(tx`删除知识卡「${c.title}」？`, tx`删除`, tx`会同时移除 ${lines.length} 条连线和 ${c.links.length} 个关联。可以在“修改记录”中撤销。`, true)) { patch({ card: null }); await run(() => api.remove(sid, 'card', c.id)) } }
  const src = c.source.problemId ? data.problems.find(p => p.id === c.source.problemId) : undefined, doc = data.docs.find(d => d.sections.some(s => s.id === c.source.sectionId)), H = ({ children }: { children: React.ReactNode }) => <h3 className="mt-6 mb-1.5 font-semibold">{children}</h3>
  const row = 'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-panel2'
  return <div><div className="mt-3 flex gap-2"><Button small onClick={() => open({ kind: 'card', id: c.id })}>{tx`编辑`}</Button><Act small run={onFind}>{tx`查找关联`}</Act><span className="flex-1" /><IconButton label={tx`删除知识卡`} onClick={() => void del()}><Trash2 size={15} /></IconButton></div>
    <H>{tx`用到它的题目`}</H>{ps.length ? <ul className="-mx-2">{ps.map(p => <li key={p.id}><button type="button" className={row} onClick={() => go({ kind: 'problem', id: p.id })}><ProblemLine p={p} /><Badge tone={p.reviewed ? 'accent' : 'plain'}>{p.reviewed ? tx`已刷` : tx`未刷`}</Badge></button></li>)}</ul> : <p className="text-ink2">{tx`还没有关联题目，可以点“查找关联”，或在下面手动添加`}</p>}
    <Select label={tx`手动关联`} className="mt-2 w-full" value="" onChange={v => { if (v) void run(() => api.linkCard(sid, c.id, 'problem', v, true)) }} options={[{ value: '', label: tx`手动关联题目…` }, ...data.problems.filter(p => !ps.includes(p)).map(p => ({ value: p.id, label: problemLabel(data, p) }))]} />
    {ps.length > 0 && <details className="mt-2 text-[13px]"><summary className="cursor-pointer text-ink2">{tx`解除关联`}</summary><ul className="mt-1">{ps.map(p => <li key={p.id} className="flex items-center gap-2"><span className="min-w-0 flex-1"><Name id={p.id} /></span><Button small kind="ghost" onClick={() => void run(() => api.linkCard(sid, c.id, 'problem', p.id, false))}>{tx`解除`}</Button></li>)}</ul></details>}
    <SuggestList filter={s => s.cardId === c.id && s.targetType === 'problem'} show="target" />
    <H>{tx`连线`}</H>{lines.length ? <ul className="-mx-2">{lines.map(l => <li key={l.from + l.to} className="flex items-center"><button type="button" className={row} onClick={() => showCard(l.other, false)}><span className="text-[13px] text-ink2">{l.text}</span><span className="truncate">{title(l.other)}</span></button><IconButton label={tx`删除与 ${title(l.other)} 的连线`} onClick={() => void run(() => api.disconnect(sid, l.from, l.to))}><Trash2 size={13} /></IconButton></li>)}</ul> : <p className="text-ink2">{tx`还没有连线，可以在画布上从卡片边缘拖出`}</p>}
    <p className="mt-6 text-[13px] text-ink2">{tx`来源：`}{src ? <button type="button" className="underline" onClick={() => go({ kind: 'problem', id: src.id })}>{tx`${src.displayNo} 的讨论`}</button> : doc ? <button type="button" className="underline" onClick={() => go({ kind: 'doc', id: doc.id, sec: c.source.sectionId })}>{doc.title}</button> : c.source.kind === 'general_chat' ? tx`普通对话` : tx`手动添加`}</p>
  </div>
}
