import { ArrowRight, FileText, Files } from 'lucide-react'
import { useEffect, useState } from 'react'
import { tx } from '@shared/i18n'
import type { Partition, Problem, RawFile } from '@shared/types'
import { api } from '../app/api'
import { go, needAgent, open, patch, problemTasks, run, useStore } from '../app/store'
import { EntityIcon, type Entity } from '../components/brand'
import { rawOf, sourceOf } from '../components/problem'
import { Act, Badge, Button, cx, Empty, Notice } from '../components/ui'
import { makeProblems, PARTITION, rawMenu } from './actions'

/** 答题卡：一题一格，刷过的涂满，点一格打开那道题 */
function AnswerSheet() {
  const d = useStore(s => s.data)!, groups = new Map<string, Problem[]>(), done = d.problems.filter(p => p.reviewed).length
  for (const p of d.problems) { const k = rawOf(d, p)?.name ?? tx`单独录入`; groups.set(k, [...(groups.get(k) ?? []), p]) }
  return <section className="mt-8"><div className="flex items-baseline gap-3"><h2 className="text-lg font-semibold">{tx`答题卡`}</h2><span className="text-ink2 tabular-nums">{tx`已刷 ${done} / ${d.problems.length}`}</span></div>
    <div className="mt-3 space-y-4">{[...groups].map(([name, ps]) => <div key={name}>{groups.size > 1 && <p className="mb-1.5 truncate text-[13px] text-ink2">{name}</p>}<div className="flex flex-wrap gap-1.5">{ps.map(p => <button key={p.id} type="button" title={sourceOf(d, p)} aria-label={`${p.displayNo} ${p.reviewed ? tx`已刷` : tx`未刷`}`} onClick={() => go({ kind: 'problem', id: p.id })} className={cx('h-6 min-w-9 rounded-[5px] border px-1.5 text-xs font-medium tabular-nums transition-colors', p.reviewed ? 'border-accent bg-accent text-accent-ink hover:brightness-112' : 'border-line2 text-ink2 hover:border-accent hover:bg-accent-soft hover:text-accent-text')}>{p.source.no ?? p.displayNo.replace(/^P0*/, '')}</button>)}</div></div>)}</div></section>
}
const Stat = ({ of, n, label, onClick }: { of: Entity; n: number; label: string; onClick?(): void }) => <button type="button" disabled={!onClick} onClick={onClick} className="flex items-center gap-2.5 rounded-lg py-1.5 pr-3.5 pl-1.5 text-left transition-colors enabled:hover:bg-ink/5 disabled:cursor-default"><EntityIcon of={of} tile size={16} /><span><span className="block text-lg leading-tight font-semibold tabular-nums">{n}</span><span className="block text-[13px] leading-tight text-ink2">{label}</span></span></button>

/** 首页：资料概况与下一步 */
export function Home() {
  const { data, organizes, jobs } = useStore(), d = data!, raws = d.subject.rawFiles, [sel, setSel] = useState<Set<string>>(new Set())
  const act = (r: RawFile) => d.transcripts.find(t => t.id === r.activeTranscriptId), running = (r: RawFile) => jobs.some(j => j.kind === 'transcribe' && j.status === 'running' && j.items.some(i => i.target.startsWith(r.id) && i.status !== 'succeeded')), ready = raws.filter(r => r.partition === 'ppt' && act(r)?.checked && !r.organized), count = (r: RawFile) => d.problems.filter(p => p.source.rawFileId === r.id).length
  useEffect(() => { setSel(new Set(ready.map(r => r.id))) }, [raws, d.transcripts]) // eslint-disable-line
  if (!raws.length && !d.problems.length) return <Empty icon={<EntityIcon of="doc" tile size={24} className="!size-14 !rounded-xl" />} title={tx`先导入一些资料`} action={<><Button kind="primary" onClick={() => open({ kind: 'import' })}>{tx`导入资料`}</Button><Button onClick={() => open({ kind: 'capture' })}>{tx`直接录入题目`}</Button></>}>{tx`课件整理成知识文档；作业和往年题转写后自动切成一道道题，并挂到对应的知识点下。`}</Empty>
  const org = organizes[0], start = async () => { if (!(await needAgent(...problemTasks()))) return; const ids = [...sel].map(id => act(raws.find(r => r.id === id)!)!.id); const s = await run(() => api.startOrganize(d.subject.id, ids)); if (s) go({ kind: 'organize', id: s.id }) }
  const state = (r: RawFile) => running(r) ? <Badge>{tx`转写中`}</Badge> : !act(r) ? <Badge>{tx`未转写`}</Badge> : <>{r.partition !== 'ppt' && count(r) > 0 && <span className="text-[13px] text-ink2">{tx`${count(r)} 道题`}</span>}{!act(r)!.checked ? <Badge tone="amber">{tx`待核对`}</Badge> : r.answerOf ? <Badge tone="accent">{tx`已核对`}</Badge> : r.partition === 'ppt' ? <Badge tone="accent">{r.organized ? tx`已整理` : tx`可整理`}</Badge> : r.organized ? <Badge tone="accent">{tx`已生成题目`}</Badge> : <Act small run={() => makeProblems(r, act(r)!.id)}>{tx`生成题目`}</Act>}</>
  const next = d.problems.find(p => !p.reviewed), first = d.docs[0]
  return <div className="scroll h-full"><header className="relative overflow-hidden border-b border-line bg-panel2"><div className="relative mx-auto max-w-3xl px-8 pt-9 pb-5">
    <div className="flex flex-wrap items-end gap-3"><h1 className="min-w-0 flex-1 text-[28px] leading-tight font-semibold">{d.subject.name}</h1>{next && <Button kind="primary" onClick={() => go({ kind: 'problem', id: next.id })}>{next.id === d.problems[0]!.id ? tx`开始刷题` : tx`接着刷 ${next.displayNo}`}<ArrowRight size={15} /></Button>}</div>
    <div className="mt-5 -ml-1.5 flex flex-wrap gap-x-3 gap-y-1"><Stat of="doc" n={d.docs.length} label={tx`知识文档`} onClick={first && (() => go({ kind: 'doc', id: first.id }))} /><Stat of="problem" n={d.problems.length} label={tx`题目`} onClick={d.problems[0] && (() => go({ kind: 'problem', id: d.problems[0]!.id }))} /><Stat of="card" n={d.cards.length} label={tx`知识卡`} onClick={() => patch({ tab: 'graph' })} /><Stat of="play" n={d.archetypes.length} label={tx`题型`} onClick={() => patch({ tab: 'arch' })} /></div>
  </div></header><div className="mx-auto max-w-3xl px-8 pb-12">
    {org && <div className="mt-5"><Notice tone="accent" action={<Button small onClick={() => go({ kind: 'organize', id: org.id })}>{tx`查看`}</Button>}>{org.error ? tx`整理中断：${org.error}` : { outline_running: tx`正在拟定提纲`, outline_review: tx`提纲已拟好，等待确认`, organizing: tx`正在整理知识文档`, review: tx`整理完成，等待核对入库`, done: '', failed: '' }[org.stage]}</Notice></div>}
    {d.broken.length > 0 && <div className="mt-5"><Notice tone="red">{tx`有 ${d.broken.length} 个文件无法读取，原文件没有改动：\n${d.broken.map(b => tx`${b.path.split('/').slice(1).join('/')}：${b.error}`).join('\n')}`}</Notice></div>}
    {d.problems.length > 0 && <AnswerSheet />}
    <div className="mt-9 flex items-center gap-2"><h2 className="flex-1 text-lg font-semibold">{tx`资料`}</h2>{ready.length > 0 && !org && <Act kind="primary" disabled={!sel.size} run={start}>{tx`整理选中的 ${sel.size} 份`}</Act>}<Button onClick={() => open({ kind: 'import' })}>{tx`导入资料`}</Button></div>
    {(Object.keys(PARTITION) as Partition[]).map(p => { const list = raws.filter(r => r.partition === p); return list.length > 0 && <section key={p} className="mt-4"><h3 className="mb-1 text-[13px] font-medium text-ink2">{PARTITION[p]}</h3><ul className="divide-y divide-line rounded-lg border border-line">{list.map(r => <li key={r.id} className="flex min-h-12 items-center gap-3 px-3.5 py-2" onContextMenu={e => { e.preventDefault(); void rawMenu(r) }}>{ready.includes(r) && !org ? <input type="checkbox" aria-label={tx`选择 ${r.name}`} className="size-4 accent-accent" checked={sel.has(r.id)} onChange={e => { const n = new Set(sel); if (e.target.checked) n.add(r.id); else n.delete(r.id); setSel(n) }} /> : r.partition === 'ppt' ? <Files size={16} className="shrink-0 text-doc" /> : <FileText size={16} className="shrink-0 text-accent" />}<button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => go({ kind: 'raw', id: r.id })}>{r.name}</button>{r.answerOf && <span className="max-w-64 truncate text-[13px] text-ink2">{tx`「${raws.find(x => x.id === r.answerOf)?.name ?? tx`已移除的资料`}」的答案`}</span>}{state(r)}</li>)}</ul></section> })}
  </div></div>
}
