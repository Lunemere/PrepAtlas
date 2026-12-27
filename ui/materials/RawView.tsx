import { useEffect, useMemo, useRef, useState } from 'react'
import { tx } from '@shared/i18n'
import { inspectTranscript } from '@shared/checks'
import type { Engine, Issue, RawFile, Transcript } from '@shared/types'
import { api } from '../app/api'
import { close, go, open, run, update, useStore } from '../app/store'
import { Act, Badge, Button, Dialog, Empty, Select, Tabs, Textarea } from '../components/ui'
import { Markdown } from '../components/Markdown'
import { Original } from '../components/Original'
import { EngineChoice } from '../components/EngineChoice'
import { makeProblems, PARTITION, transcribe } from './actions'

export function RawView({ id, page: initial }: { id: string; page?: number }) {
  const data = useStore(s => s.data)!, raw = data.subject.rawFiles.find(r => r.id === id), versions = data.transcripts.filter(t => t.rawFileId === id), active = versions.find(t => t.id === raw?.activeTranscriptId) ?? versions[0], [tid, setTid] = useState<string>()
  if (!raw) return <Empty title={tx`这份资料已被移除`} />
  const t = versions.find(v => v.id === tid) ?? active
  return <div className="flex h-full flex-col">
    <header className="flex min-h-12 flex-wrap items-center gap-2 border-b border-line px-5 py-2"><h1 className="min-w-0 flex-1 truncate text-base font-semibold" title={raw.name}>{raw.name}</h1><Badge>{raw.answerOf ? tx`「${data.subject.rawFiles.find(r => r.id === raw.answerOf)?.name ?? tx`已移除的资料`}」的答案` : PARTITION[raw.partition]}</Badge>
      {versions.length > 1 && t && <Select label={tx`转写版本`} className="w-52" value={t.id} onChange={setTid} options={versions.map((v, i) => ({ value: v.id, label: tx`版本 ${i + 1}：${v.engine === 'agent' ? 'agent' : 'MinerU'}${v.id === active?.id ? tx`（使用中）` : ''}` }))} />}{t && t.id !== active?.id && <Act small run={() => run(() => api.useTranscript(data.subject.id, id, t.id), tx`已切换使用的版本`)}>{tx`使用这个版本`}</Act>}</header>
    {t ? <Review key={t.id} raw={raw} t={t} initial={initial} /> : <div className="min-h-0 flex-1"><Pending raw={raw} /></div>}
  </div>
}
function Pending({ raw }: { raw: RawFile }) {
  const def = useStore(s => s.settings.engine), jobs = useStore(s => s.jobs), [e, setE] = useState<Engine>(def), job = jobs.find(j => j.kind === 'transcribe' && j.items.some(i => i.target.startsWith(raw.id))), busy = job?.status === 'running'
  return <div className="grid h-full grid-cols-2 grid-rows-[minmax(0,1fr)]"><div className="min-h-0 min-w-0 border-r border-line"><Original raw={raw} /></div><div className="scroll min-h-0 p-6">{busy ? <Empty title={tx`正在转写`}>{job.items.filter(i => i.target.startsWith(raw.id)).map(i => <p key={i.id}>{i.progress ?? i.label}</p>)}</Empty> : <div className="mx-auto max-w-md space-y-4"><p className="text-base font-medium">{tx`还没有转写`}</p><p className="text-ink2">{raw.partition === 'ppt' ? tx`转写后才能整理成知识文档。` : raw.answerOf ? tx`转写后会按题号配到对应的题目上。` : tx`转写完成后，题目会自动出现在左侧的“题目”里。`}</p><EngineChoice value={e} onChange={setE} /><Act kind="primary" run={() => transcribe([raw.id], e)}>{tx`开始转写`}</Act></div>}</div></div>
}
function Review({ raw, t, initial }: { raw: RawFile; t: Transcript; initial?: number }) {
  const data = useStore(s => s.data)!, [stored, setStored] = useState<Issue[]>([]), [mode, setMode] = useState<'read' | 'edit'>('read'), [text, setText] = useState(t.body), base = useRef(t), [page, setPage] = useState(initial), body = useRef<HTMLDivElement>(null), area = useRef<HTMLTextAreaElement>(null), paper = raw.partition !== 'ppt', made = data.problems.filter(p => p.source.rawFileId === raw.id), solve = useStore(s => s.settings.autoSolve && s.settings.profiles.length > 0)
  useEffect(() => { void run(async () => setStored(await api.issues(t.id))) }, [t.id]); useEffect(() => { if (mode === 'read') { setText(t.body); base.current = t } }, [t.body, mode]) // eslint-disable-line
  const program = useMemo(() => inspectTranscript(t.body, raw.partition, 1, t.pageCount), [t.body]), issues = [...program, ...stored], errors = issues.some(i => i.level === 'error') // eslint-disable-line
  const jump = (i: Issue) => {
    if (i.page) { setPage(undefined); requestAnimationFrame(() => setPage(i.page)) }
    if (mode === 'edit' && i.quote) { const k = text.indexOf(i.quote.slice(0, 30)); if (k >= 0 && area.current) { area.current.focus(); area.current.setSelectionRange(k, k + i.quote.length); area.current.scrollTop = (area.current.scrollHeight * k) / text.length - 120 } }
    else if (i.page) body.current?.querySelector(`#page-${i.page}`)?.scrollIntoView({ block: 'start' })
  }
  const dismiss = (i: Issue) => { const n = stored.filter(x => x !== i); setStored(n); void run(() => api.setIssues(t.id, n)) }, save = async () => { await update('transcript', t.id, { body: text }, base.current); setMode('read') }
  return <>
    <div className="grid min-h-0 flex-1 grid-cols-2">
      <div className="min-h-0 border-r border-line"><Original raw={raw} page={page} /></div>
      <div className="flex min-h-0 flex-col"><div className="flex items-center gap-2 border-b border-line px-4 py-1.5"><Tabs<"read" | "edit"> label={tx`显示方式`} value={mode} onChange={setMode} items={[{ value: 'read', label: tx`阅读` }, { value: 'edit', label: tx`编辑` }]} /><span className="flex-1" />{mode === 'edit' && text !== t.body ? <><Button small kind="ghost" onClick={() => setText(t.body)}>{tx`放弃修改`}</Button><Act small kind="primary" run={save}>{tx`保存`}</Act></> : <Button small kind="ghost" onClick={() => open({ kind: 'redo', rawId: raw.id })}>{tx`重新转写`}</Button>}</div>
        {mode === 'read' ? <div ref={body} className="scroll min-h-0 flex-1 px-6 py-5"><Markdown pages>{t.body}</Markdown></div> : <Textarea ref={area} aria-label={tx`转写稿内容`} value={text} onChange={e => setText(e.target.value)} className="min-h-0 flex-1 resize-none rounded-none border-0 px-5 py-4 font-mono text-[13px] focus:ring-0" />}
      </div>
    </div>
    <footer className="max-h-[32%] shrink-0 border-t border-line bg-panel2"><div className="flex h-11 items-center gap-3 px-5"><span className="font-medium">{issues.length ? tx`${issues.length} 处需要核对` : tx`没有发现问题`}</span><span className="flex-1" />{errors ? <span className="text-[13px] text-red">{paper ? tx`请先修正标为错误的项，才能生成题目` : tx`请先修正标为错误的项`}</span> : paper && !t.checked && solve && <span className="text-[13px] text-ink2">{tx`确认后，AI 开始解答没有答案的题`}</span>}{made.length > 0 && <Button small onClick={() => go({ kind: 'problem', id: made[0]!.id })}>{tx`查看生成的 ${made.length} 道题`}</Button>}
      {t.checked && (raw.organized || !paper || raw.answerOf) ? <Badge tone="accent">{tx`已确认`}</Badge> : <Act kind="primary" small disabled={errors} run={() => makeProblems(raw, t.id)}>{t.checked ? tx`生成题目` : tx`确认无误`}</Act>}</div>
      {issues.length > 0 && <ul className="scroll max-h-44 border-t border-line">{issues.map((i, n) => <li key={n} className="flex items-start gap-3 border-b border-line px-5 py-1.5 last:border-0"><Badge tone={i.level === 'error' ? 'red' : 'amber'}>{i.level === 'error' ? tx`错误` : i.from === 'agent' ? tx`AI 校验` : tx`提示`}</Badge><button type="button" className="min-w-0 flex-1 text-left hover:underline" onClick={() => jump(i)}>{i.page ? tx`第 ${i.page} 页：` : ''}{i.message}{i.quote && <span className="ml-2 text-ink2">“{i.quote}”</span>}</button>{stored.includes(i) && <Button small kind="ghost" onClick={() => dismiss(i)}>{tx`已处理`}</Button>}</li>)}</ul>}</footer>
  </>
}
export function RedoDialog({ rawId }: { rawId: string }) {
  const data = useStore(s => s.data)!, def = useStore(s => s.settings.engine), raw = data.subject.rawFiles.find(r => r.id === rawId), t = data.transcripts.find(x => x.id === raw?.activeTranscriptId), [e, setE] = useState<Engine>(t?.engine ?? def); if (!raw) return null
  return <Dialog title={t ? tx`重新转写「${raw.name}」` : tx`转写「${raw.name}」`} onClose={() => close()} footer={<><Button onClick={() => close()}>{tx`取消`}</Button><Act kind="primary" run={async () => { if (await transcribe([raw.id], e)) close() }}>{tx`开始转写`}</Act></>}>{t && <p className="mb-3 text-ink2">{tx`会生成一个新版本，现在的版本会保留。`}</p>}<EngineChoice value={e} onChange={setE} /></Dialog>
}
