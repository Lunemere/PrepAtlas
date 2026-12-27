import { Background, Controls, Handle, MarkerType, Position, ReactFlow, ReactFlowProvider, useNodesState, useReactFlow, useViewportStore, type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react'
import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import { Pin, PinOff, Plus, Undo2, Wand2, Workflow, X } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { tx } from '@shared/i18n'
import type { BoardNode, Card, EdgeSuggestion, Relation } from '@shared/types'
import { DIRECTED, RELATION_LABEL, relationText } from '@shared/types'
import { api } from '../app/api'
import { CardDetail, RELATIONS } from './Cards'
import { ChatPanel } from '../study/Chat'
import { EntityIcon, SHEET } from '../components/brand'
import { Markdown } from '../components/Markdown'
import { needAgent, open, patch, run, showCard, toast, useStore } from '../app/store'
import { Act, Button, Checkbox, cx, Dialog, Empty, Field, IconButton, Input, Select } from '../components/ui'

type Board = Record<string, BoardNode>
type CardNode = Node<{ card: Card; dim: boolean; lit: boolean; pinned: boolean }, 'card'>
const PAD = { top: '76px', right: '40px', bottom: '40px', left: '60px' } as const
const W = 250, elk = new ELK()
const excerpt = (b: string): string => { const t = b.split(/\n\s*\n/)[0]!.trim(); return t.length > 110 && !t.includes('$') ? `${t.slice(0, 110)}…` : t }
/** 缩小到看不清正文时只放大显示标题：既能辨认，也不必渲染几百张卡片的公式。高度沿用上次的，避免连线跳动 */
const FAR = .35, HEIGHT = 190, heights = new WeakMap<Card, number>()
const CardNodeView = memo(function CardNodeView({ data, selected }: NodeProps<CardNode>) {
  const box = useRef<HTMLDivElement>(null), far = useViewportStore(s => s.transform[2] < FAR); useEffect(() => { if (!far && box.current) heights.set(data.card, box.current.offsetHeight) }, [far, data.card])
  const { card: c } = data, dot = '!size-2.5 !border-2 !border-panel !bg-line2 hover:!bg-card'
  if (far) return <div ref={box} style={{ width: W, height: heights.get(c) ?? HEIGHT }} className={cx('flex items-center justify-center overflow-hidden rounded-lg border-2 bg-panel px-3 text-center text-[30px] leading-tight font-semibold', selected || data.lit ? 'border-card' : 'border-line2', data.dim && 'opacity-30')}><Handle type="target" position={Position.Top} className={dot} /><span className="line-clamp-4">{c.title}</span><Handle type="source" position={Position.Bottom} className={dot} /></div>
  return <div ref={box} style={{ width: W }} className={cx('rounded-lg border bg-panel px-3.5 py-3 shadow-sheet transition-[opacity,border-color]', selected ? 'border-card ring-3 ring-card/20' : data.lit ? 'border-card' : 'border-line hover:border-line2', data.dim && 'opacity-30')}><Handle type="target" position={Position.Top} className={dot} /><div className="flex items-start gap-2"><EntityIcon of="card" size={14} className="mt-[3px]" /><p className="flex-1 leading-snug font-semibold">{c.title}</p>{data.pinned && <Pin size={12} className="mt-1 text-ink3" aria-label={tx`位置已固定`} />}</div>{c.summaryFormula && <div className="mt-2 overflow-hidden rounded-md bg-bg px-2.5 py-1"><Markdown small>{c.summaryFormula.includes('$') ? c.summaryFormula : `$${c.summaryFormula}$`}</Markdown></div>}<div className="mt-2 max-h-[5.2em] overflow-hidden text-ink2"><Markdown small>{excerpt(c.body)}</Markdown></div><Handle type="source" position={Position.Bottom} className={dot} /></div>
})
const nodeTypes = { card: CardNodeView }

/** 没有方向的连线也参与排版，免得它从别的卡片下面穿过；有方向的优先保证从上到下 */
async function layout(cards: Card[], height: (id: string) => number, board: Board): Promise<Board> {
  const ids = new Set(cards.map(c => c.id)), run = (o: Record<string, string>): Promise<ElkNode> => elk.layout({ id: 'r', layoutOptions: { ...o, 'elk.algorithm': 'layered', 'elk.direction': 'DOWN', 'elk.layered.spacing.nodeNodeBetweenLayers': '80', 'elk.spacing.nodeNode': '40', 'elk.separateConnectedComponents': 'true', 'elk.spacing.componentComponent': '70', 'elk.aspectRatio': '1.6' }, children: cards.map(c => ({ id: c.id, width: W, height: height(c.id) })), edges: cards.flatMap(c => c.edges.filter(e => ids.has(e.to)).map(e => ({ id: `${c.id}-${e.to}`, sources: [c.id], targets: [e.to], layoutOptions: { 'elk.layered.priority.direction': DIRECTED.includes(e.relation) ? '10' : '1' } }))) })
  let g = await run({ 'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX' })
  // 一层里卡片太多会排成很长的一行，改为限制每层数量
  if (g.width! > 3 * g.height! && cards.length > 12) g = await run({ 'elk.layered.nodePlacement.strategy': 'SIMPLE', 'elk.layered.layering.strategy': 'COFFMAN_GRAHAM', 'elk.layered.layering.coffmanGraham.layerBound': String(Math.max(6, Math.ceil(Math.sqrt(cards.length)))), 'elk.spacing.edgeNode': '10', 'elk.spacing.edgeEdge': '4' })
  const pos = new Map(g.children!.map(n => [n.id, { x: n.x!, y: n.y! }])), pinned = cards.filter(c => board[c.id]?.pinned), dx = pinned.length ? pinned.reduce((s, c) => s + board[c.id]!.x - pos.get(c.id)!.x, 0) / pinned.length : 0, dy = pinned.length ? pinned.reduce((s, c) => s + board[c.id]!.y - pos.get(c.id)!.y, 0) / pinned.length : 0
  return Object.fromEntries(cards.map(c => [c.id, board[c.id]?.pinned ? board[c.id]! : { x: Math.round(pos.get(c.id)!.x + dx), y: Math.round(pos.get(c.id)!.y + dy) }]))
}
/** 沿有方向的连线向上找到所有前置卡片；遇到循环也会停止 */
export function upstream(cards: Card[], id: string): Set<string> { const seen = new Set([id]), q = [id]; while (q.length) { const x = q.pop()!; for (const c of cards) if (!seen.has(c.id) && c.edges.some(e => e.to === x && DIRECTED.includes(e.relation))) { seen.add(c.id); q.push(c.id) } } return seen }

export function Graph() { return <ReactFlowProvider><Canvas /></ReactFlowProvider> }
function Canvas() {
  const data = useStore(s => s.data)!, sel = useStore(s => s.card), chain = useStore(s => s.focusChain), sid = data.subject.id, cards = data.cards, rf = useReactFlow<CardNode>(), [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([]), [board, setBoard] = useState<Board>(data.board), [prev, setPrev] = useState<Board | null>(null), [conn, setConn] = useState<Connection | null>(null), [sugg, setSugg] = useState<EdgeSuggestion[] | null>(null), [q, setQ] = useState(''), boardRef = useRef(board), first = useRef(true)
  boardRef.current = board
  const up = useMemo(() => (sel && chain && cards.some(c => c.id === sel) ? upstream(cards, sel) : null), [cards, sel, chain]), card = cards.find(c => c.id === sel)
  const persist = useCallback((b: Board) => { boardRef.current = b; setBoard(b); void run(() => api.saveBoard(sid, b)) }, [sid])
  useEffect(() => { // 新卡片放在与它相连的卡片附近，避免打乱已有布局
    const b = { ...boardRef.current }, miss = cards.filter(c => !b[c.id]); for (const id of Object.keys(b)) if (!cards.some(c => c.id === id)) delete b[id]
    if (!miss.length) return; if (miss.length === cards.length) { void layout(cards, () => HEIGHT, {}).then(persist); return }
    for (const c of miss) { const near = cards.find(x => b[x.id] && (x.edges.some(e => e.to === c.id) || c.edges.some(e => e.to === x.id))), xs = Object.values(b); const p = near ? { x: b[near.id]!.x, y: b[near.id]!.y + (near.edges.some(e => e.to === c.id) ? 240 : -240) } : { x: Math.max(0, ...xs.map(v => v.x)) + W + 50, y: Math.min(0, ...xs.map(v => v.y)) }; while (Object.values(b).some(v => Math.abs(v.x - p.x) < W + 20 && Math.abs(v.y - p.y) < 190)) p.x += W + 40; b[c.id] = p }
    persist(b)
  }, [cards, persist])
  useEffect(() => { setNodes(old => { const m = new Map(old.map(n => [n.id, n])); return cards.filter(c => board[c.id]).map(c => { const b = board[c.id]!, o = m.get(c.id); return { ...o, id: c.id, type: 'card' as const, position: o?.dragging ? o.position : { x: b.x, y: b.y }, selected: c.id === sel, data: { card: c, pinned: !!b.pinned, dim: !!up && !up.has(c.id), lit: !!up?.has(c.id) } } }) }) }, [cards, board, sel, up, setNodes])
  useEffect(() => { if (!nodes.length) return; const t = setTimeout(() => { if (sel && board[sel]) void rf.fitView({ nodes: (up ? [...up] : [sel]).map(id => ({ id })), maxZoom: 1, minZoom: .3, padding: PAD, duration: 350 }); else if (first.current) void rf.fitView({ maxZoom: 1, padding: PAD }); first.current = false }, 60); return () => clearTimeout(t) }, [sel, up, nodes.length > 0]) // eslint-disable-line
  const edges = useMemo<Edge[]>(() => { const ids = new Set(cards.map(c => c.id)); return cards.flatMap(c => c.edges.filter(e => ids.has(e.to)).map(e => { const dir = DIRECTED.includes(e.relation), lit = !!up && up.has(c.id) && up.has(e.to) && dir; return { id: `${c.id}|${e.to}`, source: c.id, target: e.to, label: relationText(e), ...(dir && { markerEnd: { type: MarkerType.ArrowClosed, color: lit ? 'var(--card)' : 'var(--line2)' } }), style: { stroke: lit ? 'var(--card)' : 'var(--line2)', strokeWidth: lit ? 2 : 1.5, ...(!dir && { strokeDasharray: '5 4' }), opacity: up && !lit ? .3 : 1 }, labelStyle: { fontSize: 12 } } })) }, [cards, up])
  const arrange = async () => { const m = new Map(rf.getNodes().map(n => [n.id, n.measured?.height ?? HEIGHT])), b = await layout(cards, id => m.get(id) ?? HEIGHT, board); setPrev(board); persist(b); setTimeout(() => void rf.fitView({ maxZoom: 1, padding: PAD, duration: 350 }), 80) }
  const pin = (id: string) => { const b = board[id]!; persist({ ...board, [id]: b.pinned ? { x: b.x, y: b.y } : { ...b, pinned: true } }) }, blank = () => open({ kind: 'draft', draft: { title: '', summaryFormula: '', body: '', edges: [], links: [], source: { kind: 'manual' } } })
  const find = async () => { if (await needAgent('card')) await run(() => api.findLinks(sid, { cardId: sel! }), tx`查找完成，建议列在下方`) }
  if (!cards.length) return <div className="grid h-full grid-cols-[minmax(0,1fr)_clamp(320px,27vw,420px)] grid-rows-[minmax(0,1fr)] gap-x-2 px-2 pb-2"><main className={SHEET}><Empty icon={<EntityIcon of="card" tile size={24} className="!size-14 !rounded-xl" />} title={tx`还没有知识卡`} action={<Button onClick={blank}>{tx`手动新建`}</Button>}>{tx`在对话中问清楚一个概念，或在知识文档里选中一段文字，都可以提炼成知识卡。它们会在这里连成图谱。`}</Empty></main><ChatPanel /></div>
  return <div className={cx('grid h-full min-h-0 grid-rows-[minmax(0,1fr)] gap-x-2 px-2 pb-2', card ? 'grid-cols-[minmax(0,1fr)_368px]' : 'grid-cols-1')}>
    <div className={cx(SHEET, 'relative min-h-0')}><ReactFlow<CardNode> nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} minZoom={.04} maxZoom={1.8} onlyRenderVisibleElements={cards.length > 80} elevateNodesOnSelect={false} deleteKeyCode={null} onNodeClick={(_, n) => patch({ card: n.id, focusChain: false })} onNodeDoubleClick={(_, n) => open({ kind: 'card', id: n.id })} onPaneClick={() => patch({ card: null, focusChain: false })} onNodeDragStop={(_, _n, ns) => persist({ ...boardRef.current, ...Object.fromEntries(ns.map(n => [n.id, { ...boardRef.current[n.id], x: Math.round(n.position.x), y: Math.round(n.position.y) }])) })} onConnect={c => { if (c.source !== c.target) setConn(c) }}><Background gap={22} size={1.4} color="var(--line2)" /><Controls showInteractive={false} /></ReactFlow>
      <div className="absolute top-3 left-3 flex items-center gap-1 rounded-xl border border-line bg-panel p-1.5 shadow-sheet"><Input aria-label={tx`按标题查找知识卡`} list="cards" className="!w-44" placeholder={tx`查找知识卡`} value={q} onChange={e => { setQ(e.target.value); const c = cards.find(x => x.title === e.target.value); if (c) { showCard(c.id, false); setQ('') } }} /><datalist id="cards">{cards.map(c => <option key={c.id} value={c.title} />)}</datalist><Act small kind="ghost" className="ml-1" run={arrange}><Workflow size={14} />{tx`自动排版`}</Act>{prev && <Button small kind="ghost" onClick={() => { persist({ ...board, ...prev }); setPrev(null) }}><Undo2 size={13} />{tx`撤销排版`}</Button>}<Act small kind="ghost" run={async () => { if (await needAgent('card')) { const r = await run(() => api.suggestEdges(sid)); if (r) { if (r.length) setSugg(r); else toast(tx`没有找到合适的连线`) } } }}><Wand2 size={13} />{tx`为孤立卡片补连线`}</Act><Button small kind="ghost" onClick={blank}><Plus size={14} />{tx`新建卡片`}</Button></div></div>
    {card && <aside aria-label={tx`知识卡详情`} className={cx(SHEET, 'scroll min-h-0 !overflow-y-auto px-5 py-4')}><header className="flex items-start gap-1"><h2 className="flex-1 text-lg leading-snug font-semibold">{card.title}</h2><IconButton label={board[card.id]?.pinned ? tx`取消固定位置` : tx`固定位置，自动排版时不移动`} onClick={() => pin(card.id)}>{board[card.id]?.pinned ? <PinOff size={15} /> : <Pin size={15} />}</IconButton><IconButton label={tx`关闭`} onClick={() => patch({ card: null, focusChain: false })}><X size={16} /></IconButton></header>
      <div className="mt-2"><Checkbox checked={chain} onChange={focusChain => patch({ focusChain })}>{tx`突出显示前置知识`}</Checkbox></div>{card.summaryFormula && <div className="mt-3 rounded-lg bg-bg px-3.5 py-2"><Markdown>{card.summaryFormula.includes('$') ? card.summaryFormula : `$${card.summaryFormula}$`}</Markdown></div>}<div className="mt-3"><Markdown small>{card.body}</Markdown></div><CardDetail card={card} onFind={find} /></aside>}
    {conn && <ConnectDialog conn={conn} onClose={() => setConn(null)} />}{sugg && <SuggestEdges list={sugg} onClose={() => setSugg(null)} />}
  </div>
}
function ConnectDialog({ conn, onClose }: { conn: Connection; onClose(): void }) {
  const data = useStore(s => s.data)!, [rel, setRel] = useState<Relation>('prerequisite'), [label, setLabel] = useState(''), [flip, setFlip] = useState(false), t = (id: string) => data.cards.find(c => c.id === id)?.title, [a, b] = flip ? [conn.target, conn.source] : [conn.source, conn.target]
  return <Dialog title={tx`连接两张卡片`} onClose={onClose} width={460} footer={<><Button onClick={onClose}>{tx`取消`}</Button><Act kind="primary" run={async () => { if (await run(async () => { await api.connect(data.subject.id, a, b, rel, label.trim()); return true })) onClose() }}>{tx`连接`}</Act></>}><div className="space-y-4"><p className="flex items-center gap-2"><strong className="font-semibold">{t(a)}</strong><span className="text-ink2">{DIRECTED.includes(rel) ? '→' : '↔'}</span><strong className="font-semibold">{t(b)}</strong>{DIRECTED.includes(rel) && <Button small kind="ghost" onClick={() => setFlip(!flip)}>{tx`交换方向`}</Button>}</p><Field label={tx`关系`}><Select className="w-full" value={rel} onChange={setRel} options={RELATIONS} /></Field><Field label={tx`显示的文字（可选）`}><Input value={label} onChange={e => setLabel(e.target.value)} placeholder={RELATION_LABEL[rel]} /></Field></div></Dialog>
}
function SuggestEdges({ list, onClose }: { list: EdgeSuggestion[]; onClose(): void }) {
  const data = useStore(s => s.data)!, [on, setOn] = useState(() => new Set(list.map((_, i) => i))), t = (id: string) => data.cards.find(c => c.id === id)?.title
  return <Dialog title={tx`建议的连线`} onClose={onClose} footer={<><Button onClick={onClose}>{tx`取消`}</Button><Act kind="primary" disabled={!on.size} run={async () => { for (const [i, e] of list.entries()) if (on.has(i)) await run(() => api.connect(data.subject.id, e.from, e.to, e.relation, e.label)); onClose() }}>{tx`添加选中的 ${on.size} 条`}</Act></>}><ul className="space-y-2">{list.map((e, i) => <li key={i}><Checkbox checked={on.has(i)} onChange={v => { const n = new Set(on); if (v) n.add(i); else n.delete(i); setOn(n) }}>{t(e.from)} {DIRECTED.includes(e.relation) ? '→' : '↔'} {t(e.to)}<span className="ml-2 text-ink2">{relationText(e)}</span></Checkbox></li>)}</ul></Dialog>
}
