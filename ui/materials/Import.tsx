import { Upload } from 'lucide-react'
import { useEffect, useState } from 'react'
import { tx } from '@shared/i18n'
import type { Engine, Partition } from '@shared/types'
import { api } from '../app/api'
import { close, reload, run, toast, useStore } from '../app/store'
import { Act, cx, Dialog, IconButton, Select } from '../components/ui'
import { EngineChoice } from '../components/EngineChoice'
import { PARTITION, transcribe } from './actions'

const guess = (n: string): Partition => (/期末|期中|真题|往年|试卷|考试|exam|final|midterm/i.test(n) ? 'past_exam' : /作业|习题|练习|homework|hw\d|assign/i.test(n) ? 'homework' : 'ppt'), isAnswer = (n: string) => /答案|解答|answer|solution/i.test(n)

interface Row { path: string; name: string; pages: number; error?: string; partition: Partition; answerOf: string }
export function ImportDialog({ files }: { files?: string[] }) {
  const data = useStore(s => s.data)!, def = useStore(s => s.settings.engine), [rows, setRows] = useState<Row[]>([]), [busy, setBusy] = useState(false), [engine, setEngine] = useState<Engine>(def), [over, setOver] = useState(false)
  const add = async (paths: string[]) => {
    const fresh = paths.filter(p => p && !rows.some(r => r.path === p)); if (!fresh.length) return; setBusy(true)
    const got = await run(() => api.inspectFiles(fresh)); setBusy(false); if (!got) return
    setRows(old => { const next = [...old, ...got.map(g => ({ ...g, partition: guess(g.name), answerOf: '' }))]; for (const r of next) if (isAnswer(r.name) && !r.answerOf) { const key = r.name.replace(/\.[^.]+$/, '').replace(/[_\-\s（(]*(参考)?(答案|解答|answers?|solutions?)[）)\s]*/gi, ''), q = next.find(x => x !== r && !isAnswer(x.name) && x.name.replace(/\.[^.]+$/, '') === key); if (q) { r.answerOf = q.path; r.partition = q.partition } } return next })
  }
  useEffect(() => { if (files?.length) void add(files) }, []) // eslint-disable-line
  const good = rows.filter(r => !r.error), pages = good.reduce((n, r) => n + (r.pages || 1), 0), set = (p: string, x: Partial<Row>) => setRows(rows.map(r => (r.path === p ? { ...r, ...x } : r)))
  const save = async (start: boolean) => {
    const res = await run(() => api.importFiles(data.subject.id, good.map(r => ({ path: r.path, partition: r.partition, ...(r.answerOf && { answerOf: r.answerOf }) })))); if (!res) return
    const dup = res.filter(r => r.duplicate); if (dup.length) toast(tx`${dup.map(d => d.file.name).join(tx`、`)} 已经导入过，没有重复添加`)
    await reload(); if (start) { const ids = res.filter(r => !r.duplicate || !r.file.activeTranscriptId).map(r => r.file.id); if (ids.length && !(await transcribe(ids, engine))) return } close()
  }
  return <Dialog title={tx`导入资料`} width={780} onClose={() => close()} footer={<><span className="mr-auto text-ink2">{good.length > 0 && tx`${good.length} 个文件，约 ${pages} 页`}</span><Act disabled={!good.length} run={() => save(false)}>{tx`只导入`}</Act><Act kind="primary" disabled={!good.length} run={() => save(true)}>{tx`导入并转写`}</Act></>}>
    <div onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); e.stopPropagation(); setOver(false); void add([...e.dataTransfer.files].map(f => window.bridge.pathOf(f))) }} className={cx('flex flex-col items-center gap-2 rounded-md border-2 border-dashed px-4 py-6', over ? 'border-accent bg-accent-soft' : 'border-line2')}><Upload size={22} className="text-ink3" /><p>{tx`把文件拖到这里，或`}<button type="button" className="mx-1 font-medium text-accent-text underline" onClick={() => void run(async () => add(await api.pickFiles()))}>{tx`选择文件`}</button></p><p className="text-[13px] text-ink2">{tx`支持 PDF、DOCX、PPTX、PNG、JPG`}</p></div>
    {busy && <p className="mt-3 text-ink2">{tx`正在检查文件…`}</p>}
    {rows.length > 0 && <table className="mt-4 w-full"><thead className="text-left text-[13px] text-ink2"><tr><th className="pb-1 font-medium">{tx`文件`}</th><th className="w-36 pb-1 font-medium">{tx`类别`}</th><th className="w-52 pb-1 font-medium">{tx`内容`}</th><th className="w-8" /></tr></thead><tbody>{rows.map(r => <tr key={r.path} className="border-t border-line align-top"><td className="py-2 pr-3"><div className="break-all">{r.name}</div><div className={cx('text-[13px]', r.error ? 'text-red' : 'text-ink2')}>{r.error ?? (r.pages ? tx`${r.pages} 页` : tx`Word 文档`)}</div></td><td className="py-1.5 pr-2">{!r.error && <Select label={tx`${r.name} 的类别`} className="w-full" value={r.partition} onChange={partition => set(r.path, { partition, answerOf: partition === 'ppt' ? '' : r.answerOf })} options={(Object.keys(PARTITION) as Partition[]).map(v => ({ value: v, label: PARTITION[v] }))} />}</td><td className="py-1.5">{!r.error && r.partition !== 'ppt' && <Select label={tx`${r.name} 的内容`} className="w-full" value={r.answerOf} onChange={answerOf => set(r.path, { answerOf })} options={[{ value: '', label: tx`题目` }, ...good.filter(x => x !== r && x.partition === r.partition && !x.answerOf).map(x => ({ value: x.path, label: tx`「${x.name}」的答案` })), ...data.subject.rawFiles.filter(x => x.partition === r.partition && !x.answerOf).map(x => ({ value: x.id, label: tx`「${x.name}」的答案` }))]} />}</td><td className="py-1.5"><IconButton label={tx`移除 ${r.name}`} onClick={() => setRows(rows.filter(x => x !== r))}>×</IconButton></td></tr>)}</tbody></table>}
    {good.some(r => r.partition !== 'ppt') && <p className="mt-2 text-[13px] text-ink2">{tx`答案单独是一个文件时，在“内容”里选它是哪份题目的答案，题目和答案会按题号配对。题目和答案在同一个文件里就不用选。`}</p>}
    {good.length > 0 && <div className="mt-5"><p className="mb-2 font-medium">{tx`转写方式`}</p><EngineChoice value={engine} onChange={setEngine} />{engine === 'agent' && pages > 60 && <p className="mt-2 text-[13px] text-amber">{tx`页数较多，会分成约 ${Math.ceil(pages / 20)} 批处理，用量和时间都会相应增加。`}</p>}</div>}
  </Dialog>
}
