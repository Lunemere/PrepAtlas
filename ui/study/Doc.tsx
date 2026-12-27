import { Layers } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { tx } from '@shared/i18n'
import { parseSections } from '@shared/markdown'
import type { KnowledgeDoc } from '@shared/types'
import { api } from '../app/api'
import { confirm, go, needAgent, open, reload, run, tagOf, update, useStore } from '../app/store'
import { Act, Badge, Button, Editor, Input } from '../components/ui'
import { EntityIcon } from '../components/brand'
import { Markdown } from '../components/Markdown'
import { ProblemLine } from '../components/problem'

/** 取出选中内容；公式还原成 LaTeX，而不是显示用的碎片文字 */
function selectionText(r: Range): string {
  const div = document.createElement('div'); div.append(r.cloneContents())
  for (const k of div.querySelectorAll('.katex')) { const t = k.querySelector('annotation')?.textContent; k.replaceWith(t ? `$${t}$` : '') }
  return div.textContent?.trim() ?? ''
}
export function DocView({ doc, sec }: { doc: KnowledgeDoc; sec?: string }) {
  const data = useStore(s => s.data)!, sid = data.subject.id, [edit, setEdit] = useState<string | null>(null), [title, setTitle] = useState(doc.title), box = useRef<HTMLDivElement>(null), base = useRef(doc), [pick, setPick] = useState<{ x: number; y: number; text: string; sec: string } | null>(null), [busy, setBusy] = useState(false)
  const parts = useMemo(() => { const ls = doc.body.split('\n'), ps = parseSections(doc.body); return { head: ls.slice(0, ps[0]?.start ?? ls.length).join('\n').trim(), secs: ps.map(p => ({ id: p.id, md: ls.slice(p.start + 1, p.end).join('\n') })) } }, [doc.body])
  useEffect(() => { if (edit !== null) return; if (sec) box.current?.querySelector(`[data-sec="${sec}"]`)?.scrollIntoView({ block: 'start' }); else box.current?.scrollTo(0, 0) }, [sec, doc.id]) // eslint-disable-line
  const up = () => setTimeout(() => {
    const s = getSelection(); if (!s || s.isCollapsed || !s.rangeCount) return setPick(null)
    const r = s.getRangeAt(0), el = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement)?.closest<HTMLElement>('[data-sec]'), text = selectionText(r); if (!el || text.length < 6) return setPick(null)
    const b = r.getBoundingClientRect(), o = box.current!.getBoundingClientRect(); setPick({ x: Math.min(o.width - 190, Math.max(12, b.left - o.left)), y: b.bottom - o.top + box.current!.scrollTop + 8, text, sec: el.dataset.sec! })
  })
  const make = async () => { const p = pick!; if (!(await needAgent('card'))) return; setBusy(true); const r = await run(() => api.makeCards(sid, `学生选中的部分：\n\n${p.text}\n\n---\n\n所在小节原文，仅供理解上下文：\n\n${parts.secs.find(x => x.id === p.sec)?.md ?? ''}`, { kind: 'doc_selection', sectionId: p.sec })); setBusy(false); setPick(null); r?.forEach(draft => open({ kind: 'draft', draft })) }
  const save = async () => { const old = new Map(doc.sections.map(s => [s.id, s])), sections = parseSections(edit!).map(s => ({ id: s.id, title: s.title, sources: old.get(s.id)?.sources ?? [] })); const lost = doc.sections.filter(s => !sections.some(x => x.id === s.id)); if (lost.length && !(await confirm(tx`有小节标记被删掉了`, tx`仍然保存`, tx`${lost.map(s => s.title).join(tx`、`)} 下挂载的题目会变成未挂载。如果只是改标题，请保留标题上一行的 <!-- sec:… -->。`, true))) return; await update('doc', doc.id, { title: title.trim() || doc.title, body: edit!, sections }, base.current); setEdit(null) }
  const name = (tr: string) => { const t = data.transcripts.find(x => x.id === tr); return data.subject.rawFiles.find(r => r.id === t?.rawFileId) }
  if (edit !== null) return <div className="flex h-full flex-col"><header className="flex items-center gap-2 border-b border-line px-5 py-2"><Input aria-label={tx`文档标题`} value={title} onChange={e => setTitle(e.target.value)} className="max-w-md font-semibold" /><span className="flex-1" /><Button onClick={() => { setEdit(null); setTitle(doc.title) }}>{tx`取消`}</Button><Act kind="primary" run={save}>{tx`保存`}</Act></header><div className="scroll flex-1 p-4"><Editor label={tx`文档内容`} rows={34} value={edit} onChange={setEdit} /></div></div>
  return <div ref={box} className="scroll relative h-full" onMouseUp={up}><article className="mx-auto max-w-[760px] px-8 py-8">
    <header className="mb-6 flex items-start gap-3"><EntityIcon of="doc" tile size={18} className="!size-9" /><h1 className="flex-1 pt-0.5 text-2xl leading-snug font-semibold">{doc.title}</h1><Button small kind="ghost" onClick={() => { base.current = doc; setTitle(doc.title); setEdit(doc.body) }}>{tx`编辑`}</Button><Button small kind="ghost" onClick={() => void (async () => { const n = data.problems.filter(p => p.sections.some(s => doc.sections.some(x => x.id === s))).length; if (await confirm(tx`删除「${doc.title}」？`, tx`删除`, tx`${n ? tx`有 ${n} 道题挂在这份文档下，题目会保留并变为未挂载。` : ''}可以在“修改记录”中撤销。`, true)) { if (await run(async () => { await api.remove(sid, 'doc', doc.id); return true })) { go({ kind: 'home' }); await reload() } } })()}>{tx`删除`}</Button></header>
    {parts.head && <Markdown>{parts.head}</Markdown>}
    {parts.secs.map(s => { const ps = data.problems.filter(p => p.sections.includes(s.id)), src = doc.sections.find(x => x.id === s.id)?.sources ?? []; return <section key={s.id} data-sec={s.id} className="scroll-mt-4 pb-6"><Markdown>{s.md}</Markdown>
      <footer className="mt-4 space-y-2 text-[13px]">{src.length > 0 && <p className="text-ink2">{tx`来源：`}{src.map((x, i) => { const r = name(x.transcriptId); return <span key={i}>{i > 0 && tx`；`}{r ? <button type="button" className="hover:underline" onClick={() => open({ kind: 'pages', rawId: r.id, page: x.pages[0] })}>{r.name}{x.pages.length > 0 && tx` 第 ${x.pages.join(tx`、`)} 页`}</button> : tx`原件已移除`}</span> })}</p>}
        {ps.length > 0 && <details className="rounded-lg border border-line"><summary className="cursor-pointer px-3 py-1.5 font-medium">{tx`本节题目（${ps.length}）`}</summary><ul className="border-t border-line p-1">{ps.map(p => <li key={p.id}><button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1 text-left hover:bg-panel2" onClick={() => go({ kind: 'problem', id: p.id })}><ProblemLine p={p} />{p.tags.slice(0, 2).map(t => <Badge key={t}>{tagOf(t)}</Badge>)}{p.reviewed && <Badge tone="accent">{tx`已刷`}</Badge>}</button></li>)}</ul></details>}</footer></section> })}
  </article>{pick && <div className="absolute z-10" style={{ left: pick.x, top: pick.y }}><Button kind="primary" busy={busy} className="rise shadow-pop" onMouseUp={e => e.stopPropagation()} onClick={() => void make()}><Layers size={14} />{tx`提炼为知识卡`}</Button></div>}</div>
}
