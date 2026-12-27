import { ArrowUp, ChevronRight, Layers, MessagesSquare, Plus, Square, Tags } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { tx } from '@shared/i18n'
import { clip } from '@shared/markdown'
import type { CardDraft, ChatInfo, ChatMessage, ChatSession, Problem } from '@shared/types'
import { api } from '../app/api'
import { EntityIcon, SHEET } from '../components/brand'
import { Markdown } from '../components/Markdown'
import { needAgent, open, patch, run, showCard, toast, update, useStore } from '../app/store'
import { Act, Badge, Button, Checkbox, cx, Dialog, Editor, IconButton, Textarea, time } from '../components/ui'

/** 题目页绑定该题的讨论；其他页面使用普通对话 */
export function ChatPanel({ problem }: { problem?: Problem }) {
  const data = useStore(s => s.data)!, sid = data.subject.id, list = data.chats.filter(c => (problem ? c.problemId === problem.id : c.kind === 'general')), [id, setId] = useState<string | null>(list[0]?.id ?? null), [chat, setChat] = useState<(ChatSession & { busy: boolean }) | null>(null), [text, setText] = useState(''), [err, setErr] = useState(''), [past, setPast] = useState(false), [distill, setDistill] = useState<{ tags: string[]; idea: string } | null>(null)
  const stream = useStore(s => (id ? s.streams[id] : undefined)), done = useStore(s => s.chatDone), end = useRef<HTMLDivElement>(null), stick = useRef(true), busy = !!stream || !!chat?.busy
  useEffect(() => { setErr(''); if (!id) return setChat(null); let on = true; void run(() => api.chat(sid, id)).then(r => { if (on && r) setChat(r) }); return () => { on = false } }, [id, sid])
  const show = (c: string | null) => { setPast(false); stick.current = true; setId(c) }, title = list.find(c => c.id === id)?.title ?? (chat?.id === id ? chat?.title : undefined)
  useEffect(() => { if (!done || done.sessionId !== id) return; if (done.error) { setErr(done.error); setChat(c => c && { ...c, busy: false }) } if (done.m) setChat(c => c && { ...c, busy: false, messages: [...c.messages.filter(x => x.id !== done.m!.id), done.m!] }) }, [done?.n]) // eslint-disable-line
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: 'end' }) }, [chat?.messages.length, stream?.text, stream?.status, past])
  const send = async () => {
    const t = text.trim(); if (!t || busy || !(await needAgent('chat'))) return; setErr('')
    setPast(false); let c = chat; if (!c) { const n = await run(() => api.createChat(sid, problem ? 'problem' : 'general', clip(t.replace(/\s+/g, ' '), 48), problem?.id)); if (!n) return; c = { ...n, busy: false }; setChat(c); setId(n.id) }
    const cid = c.id; patch({ streams: { ...useStore.getState().streams, [cid]: { text: '', status: tx`正在思考` } } }); stick.current = true
    const m = await run(() => api.sendChat(sid, cid, t)); if (!m) { const { [cid]: _, ...rest } = useStore.getState().streams; patch({ streams: rest }); return }
    setText(''); setChat(x => x && { ...x, messages: [...x.messages.filter(y => y.id !== m.id), m] })
  }
  return <section aria-label={problem ? tx`本题讨论` : tx`对话`} className={cx(SHEET, 'flex h-full min-h-0 flex-col')}>
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line pr-2.5 pl-4"><h2 className="min-w-0 flex-1 truncate font-semibold" title={past ? undefined : title}>{past ? tx`历史对话` : title ?? (problem ? tx`讨论这道题` : tx`对话`)}</h2>{list.length > 0 && <IconButton label={tx`历史对话（${list.length}）`} aria-pressed={past} className={past ? 'bg-accent-soft !text-accent-text' : ''} onClick={() => setPast(!past)}><MessagesSquare size={16} /></IconButton>}<IconButton label={tx`新对话`} onClick={() => show(null)} disabled={!id && !past}><Plus size={16} /></IconButton></header>
    {past ? <div className="scroll min-h-0 flex-1 px-2 py-2"><Past list={list} cur={id} onPick={show} /></div> :
    <div className="scroll min-h-0 flex-1 px-4 py-4" onScroll={e => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 60 }}>
      {!chat?.messages.length && !stream && <div className="pt-6 pb-4 text-ink2">{problem ? <><p>{tx`卡住时可以问思路，或者把自己的做法发来检查。`}</p><div className="mt-4 space-y-2">{[tx`给我一点提示，不要直接说答案`, tx`这道题考的是什么？`, tx`参考解答的关键一步为什么成立？`].map(t => <button type="button" key={t} onClick={() => setText(t)} className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2 text-left text-ink transition-colors hover:border-accent hover:bg-accent-soft"><span className="flex-1">{t}</span><ChevronRight size={14} className="text-ink3" /></button>)}</div></> : <p>{tx`可以问课程里的任何概念。讲清楚的知识点可以收成知识卡。`}</p>}{!id && list.length > 0 && <div className="mt-8"><h3 className="mb-1 text-[13px] font-medium">{tx`之前的对话`}</h3><Past list={list} cur={null} onPick={show} /></div>}</div>}
      <div className="space-y-6">{chat?.messages.map(m => <Message key={m.id} m={m} sessionId={chat.id} problemId={problem?.id} />)}
        {stream && <div aria-live="polite"><div className={stream.text && !stream.status ? 'caret' : ''}><Markdown small>{stream.text}</Markdown></div>{stream.status && <p className="mt-1 text-[13px] text-ink2">{stream.status}…</p>}</div>}
        {chat?.busy && !stream && <p className="text-ink2">{tx`正在回答…`}</p>}{err && <p role="alert" className="rounded-md bg-red-soft px-3 py-2 text-red">{err}</p>}</div><div ref={end} /></div>}
    <div className="shrink-0 px-3 pb-3">{problem && !past && !!chat?.messages.length && !busy && <Act small kind="ghost" className="mb-1.5" run={async () => { if (await needAgent('card')) { const r = await run(() => api.distill(sid, chat.id)); if (r) setDistill(r) } }}><Tags size={14} />{tx`把讨论提炼成标签与想法`}</Act>}
      <form className="flex items-end gap-1 rounded-xl border border-line2/80 bg-panel p-1.5 shadow-lift transition-[border-color,box-shadow] focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/18" onSubmit={e => { e.preventDefault(); void send() }}><Textarea aria-label={tx`输入问题`} rows={Math.min(8, Math.max(2, text.split('\n').length))} value={text} placeholder={problem ? tx`问这道题…` : tx`问一个概念或推导…`} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send() } }} className="scroll resize-none !border-0 !bg-transparent !shadow-none !ring-0" />{busy ? <IconButton label={tx`停止回答`} className="!size-8 border border-line2" onClick={() => id && void api.stopChat(id)}><Square size={13} /></IconButton> : <button type="submit" aria-label={tx`发送`} title={tx`发送（Enter），换行用 Shift+Enter`} disabled={!text.trim()} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-ink transition-opacity disabled:opacity-35"><ArrowUp size={16} /></button>}</form></div>
    {distill && problem && <DistillDialog p={problem} d={distill} onClose={() => setDistill(null)} />}
  </section>
}
const Past = ({ list, cur, onPick }: { list: ChatInfo[]; cur: string | null; onPick(id: string): void }) => { const live = useStore(s => s.streams); return <ul className="-mx-0.5">{list.map(c => <li key={c.id}><button type="button" aria-current={c.id === cur || undefined} onClick={() => onPick(c.id)} className={cx('flex w-full items-baseline gap-3 rounded-md px-2.5 py-1.5 text-left', c.id === cur ? 'bg-accent-soft text-accent-text' : 'text-ink hover:bg-panel2')}><span className="min-w-0 flex-1 truncate" title={c.title}>{c.title}</span><span className="shrink-0 text-[13px] text-ink3 tabular-nums">{live[c.id] ? tx`正在回答…` : time(c.updatedAt)}</span></button></li>)}</ul> }
const Message = memo(function Message({ m, sessionId, problemId }: { m: ChatMessage; sessionId: string; problemId?: string }) {
  const sid = useStore(s => s.data!.subject.id), make = async () => { if (!(await needAgent('card'))) return; const r = await run(() => api.makeCards(sid, m.content, { kind: problemId ? 'problem_chat' : 'general_chat', sessionId, ...(problemId && { problemId }) })); r?.forEach(draft => open({ kind: 'draft', draft })) }
  if (m.role === 'user') return <div className="ml-auto w-fit max-w-[88%] rounded-xl rounded-br-sm bg-accent-soft px-3.5 py-2"><Markdown small>{m.content}</Markdown></div>
  return <div><Markdown small>{m.content}</Markdown>{m.cards?.map((c, i) => <Capsule key={i} c={c} onOpen={() => open({ kind: 'draft', draft: c, from: { sessionId, messageId: m.id, index: i } })} />)}{!m.cards?.length && <Act small kind="ghost" className="mt-1 -ml-2" run={make}><Layers size={13} />{tx`提炼为知识卡`}</Act>}</div>
})
function Capsule({ c, onOpen }: { c: CardDraft; onOpen(): void }) {
  const cards = useStore(s => s.data!.cards), added = cards.find(x => x.id === c.addedAs), same = cards.find(x => x.id === c.mergeInto)
  return <button type="button" onClick={() => (added ? showCard(added.id) : onOpen())} className="mt-2 flex w-full items-center gap-2 rounded-lg bg-bg px-3 py-2 text-left transition-[filter] hover:brightness-97"><EntityIcon of="card" size={15} /><span className="min-w-0 flex-1 truncate font-medium">{c.title}</span>{added ? <Badge tone="accent">{tx`已加入图谱`}</Badge> : same ? <Badge>{tx`已有相近卡片`}</Badge> : <span className="text-[13px] text-card">{tx`查看知识卡`}</span>}</button>
}
function DistillDialog({ p, d, onClose }: { p: Problem; d: { tags: string[]; idea: string }; onClose(): void }) {
  const [tags, setTags] = useState(() => new Set(d.tags)), [m, setM] = useState(p.myMethod.trim() ? `${p.myMethod.trim()}\n\n${d.idea}` : d.idea)
  return <Dialog title={tx`写入本题的标签与想法`} width={820} onClose={onClose} footer={<><Button onClick={onClose}>{tx`取消`}</Button><Act kind="primary" run={async () => { await update('problem', p.id, { tags: [...new Set([...p.tags, ...tags])], myMethod: m }); toast(tx`已写入`); onClose() }}>{tx`写入`}</Act></>}><div className="space-y-4"><div><p className="mb-2 font-medium">{tx`标签`}</p><div className="flex flex-wrap gap-4">{d.tags.map(t => <Checkbox key={t} checked={tags.has(t)} onChange={v => { const n = new Set(tags); if (v) n.add(t); else n.delete(t); setTags(n) }}>{t}</Checkbox>)}</div></div><div><p className="mb-1 font-medium">{tx`我的想法`}</p>{p.myMethod.trim() && <p className="mb-1 text-[13px] text-ink2">{tx`提炼的内容已接在你原有笔记之后，可以修改。`}</p>}<Editor label={tx`我的想法`} rows={14} value={m} onChange={setM} /></div></div></Dialog>
}
