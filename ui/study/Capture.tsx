import { useEffect, useState } from 'react'
import { tx } from '@shared/i18n'
import { joinStem } from '@shared/markdown'
import { api } from '../app/api'
import { close, go, needAgent, needMineru, reload, run, useStore } from '../app/store'
import { Act, Button, cx, Dialog, Editor, Field, Notice, Select } from '../components/ui'
import { sourceOf } from '../components/problem'

/** 截图或文字补录题目 */
export function CaptureDialog({ image }: { image?: Uint8Array }) {
  const data = useStore(s => s.data)!, sid = data.subject.id, status = useStore(s => s.captureStatus), [img, setImg] = useState(image), [url, setUrl] = useState(''), [text, setText] = useState(''), [sol, setSol] = useState(''), [cap, setCap] = useState<string>(), [rest, setRest] = useState<{ stem: string; subs: { no: number; text: string }[]; solution: string; capture?: string }[]>([]), [dup, setDup] = useState<string | null>(null), [busy, setBusy] = useState(false), [engine, setEngine] = useState(useStore.getState().settings.engine)
  useEffect(() => { if (!img) return setUrl(''); const u = URL.createObjectURL(new Blob([img as BlobPart])); setUrl(u); return () => URL.revokeObjectURL(u) }, [img])
  useEffect(() => { const f = (e: ClipboardEvent) => { const b = [...(e.clipboardData?.items ?? [])].find(i => i.type.startsWith('image/'))?.getAsFile(); if (b) { e.preventDefault(); void toPng(b).then(setImg) } }; window.addEventListener('paste', f); return () => window.removeEventListener('paste', f) }, [])
  useEffect(() => { const t = setTimeout(() => { if (text.trim().length > 12) void api.findDuplicate(sid, text).then(setDup).catch(() => {}); else setDup(null) }, 400); return () => clearTimeout(t) }, [text, sid])
  const load = (c: { stem: string; subs: { no: number; text: string }[]; solution: string; capture?: string }) => { setText(joinStem(c.stem, c.subs)); setSol(c.solution); setCap(c.capture) }
  const recognize = async () => { if (engine === 'mineru' && !(await needMineru())) return; if (!(await needAgent('transcribe'))) return; setBusy(true); const r = await run(() => api.capture(sid, img!, engine)); setBusy(false); if (!r) return; if (!r.length) return void run(async () => { throw new Error(tx`图片中没有识别出题目，可以直接输入文字`) }); load(r[0]!); setRest(r.slice(1)) }
  const save = async () => { const ok = await run(() => api.addProblem(sid, { stem: text.trim(), subs: [], solution: sol, capture: cap }), tx`已加入题库`); if (!ok) return; await reload(); if (rest.length) { load(rest[0]!); setRest(rest.slice(1)) } else { close(); go({ kind: 'problem', id: ok.id }) } }
  const old = data.problems.find(p => p.id === dup)
  return <Dialog title={tx`录入题目`} width={920} onClose={() => close()} footer={<><span className="mr-auto text-ink2">{rest.length > 0 && tx`图中还有 ${rest.length} 道题，保存后继续`}</span><Button onClick={() => close()}>{tx`取消`}</Button><Act kind="primary" disabled={!text.trim() || busy} run={save}>{rest.length ? tx`保存并看下一题` : tx`保存`}</Act></>}>
    <div className="space-y-4">{url ? <div className="flex items-start gap-4 rounded-md bg-panel2 p-3"><img src={url} alt={tx`待识别的截图`} className="max-h-52 max-w-[70%] bg-white" /><div className="flex-1 space-y-2"><Field label={tx`转写方式`}><Select className="w-full" disabled={busy} value={engine} onChange={setEngine} options={[{ value: 'agent', label: tx`agent 转写` }, { value: 'mineru', label: 'MinerU' }]} /></Field><Button kind="primary" busy={busy} onClick={() => void recognize()}>{cap ? tx`重新识别` : tx`识别题目`}</Button><Button kind="ghost" onClick={() => setImg(undefined)} disabled={busy}>{tx`移除图片`}</Button>{busy && <p aria-live="polite" className="text-[13px] text-ink2">{status || tx`正在识别`}…</p>}</div></div> : <div className="rounded-md border-2 border-dashed border-line2 px-4 py-6 text-center text-ink2">{tx`按 Ctrl+V 粘贴截图，或`}<label className="mx-1 cursor-pointer font-medium text-accent-text underline">{tx`选择图片`}<input type="file" accept="image/*" className="sr-only" onChange={e => { const f = e.target.files?.[0]; if (f) void toPng(f).then(setImg) }} /></label>{tx`，也可以直接在下面输入`}</div>}
      <div><Editor label={tx`题干`} rows={11} value={text} onChange={setText} placeholder={tx`题干，公式写成 $x^2$。有小问时，每一问另起一段：\n\n**(1)** 第一问\n\n**(2)** 第二问`} /></div>
      {old && <Notice tone="amber" action={<Button small onClick={() => { close(); go({ kind: 'problem', id: old.id }) }}>{tx`打开已有题目`}</Button>}>{tx`与 ${old.displayNo}（${sourceOf(data, old)}）很像，请确认是不是同一题。`}</Notice>}
      <details open={!!sol}><summary className={cx('cursor-pointer font-medium')}>{tx`答案（可选，留空时由 AI 解答）`}</summary><div className="mt-2"><Editor label={tx`答案`} rows={6} value={sol} onChange={setSol} /></div></details></div>
  </Dialog>
}
export async function toPng(b: Blob): Promise<Uint8Array> { const m = await createImageBitmap(b), c = document.createElement('canvas'); c.width = m.width; c.height = m.height; const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(m, 0, 0); return new Uint8Array(await (await new Promise<Blob>((ok, bad) => c.toBlob(v => (v ? ok(v) : bad(new Error(tx`图片无法读取`))), 'image/png'))).arrayBuffer()) }
