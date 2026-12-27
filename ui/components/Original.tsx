import { useEffect, useRef, useState } from 'react'
import { tx } from '@shared/i18n'
import type { RawFile } from '@shared/types'
import { api } from '../app/api'
import { close, run, useStore } from '../app/store'
import { Button, Dialog, Empty, Notice } from './ui'
import { drawPage, openPdf, type Pdf } from './pdf'

const pdfs = new Map<string, Promise<Pdf>>()
const loadPdf = (url: string): Promise<Pdf> => { let p = pdfs.get(url); if (!p) { p = fetch(url).then(async r => { if (!r.ok) throw new Error(tx`原件不存在，可能已被移动`); return openPdf(new Uint8Array(await r.arrayBuffer())) }); pdfs.set(url, p); if (pdfs.size > 3) { const k = pdfs.keys().next().value!; void pdfs.get(k)!.then(d => d.loadingTask.destroy()).catch(() => {}); pdfs.delete(k) } p.catch(() => pdfs.delete(url)) } return p }
function PdfPage({ pdf, n, width, root }: { pdf: Pdf; n: number; width: number; root: HTMLElement | null }) {
  const ref = useRef<HTMLDivElement>(null), [show, setShow] = useState(false), [ratio, setRatio] = useState(1.414)
  useEffect(() => { let ok = true; void pdf.getPage(n).then(p => { const v = p.getViewport({ scale: 1 }); if (ok) setRatio(v.height / v.width) }).catch(() => {}); return () => { ok = false } }, [pdf, n])
  useEffect(() => { const o = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { setShow(true); o.disconnect() } }, { root, rootMargin: '600px' }); o.observe(ref.current!); return () => o.disconnect() }, [root])
  useEffect(() => { if (!show || !width) return; const c = document.createElement('canvas'); c.style.width = '100%'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', tx`原件第 ${n} 页`); let ok = true; void drawPage(pdf, n, c, width * Math.max(1, ratio) * Math.min(2, window.devicePixelRatio || 1)).then(() => { if (ok) ref.current?.replaceChildren(c) }).catch(() => {}); return () => { ok = false } }, [show, pdf, n, width, ratio])
  return <figure className="mb-4" data-page={n}><div ref={ref} className="bg-white shadow-sm" style={{ aspectRatio: `1 / ${ratio}` }} /><figcaption className="mt-1 text-center text-xs text-ink3">{n}</figcaption></figure>
}
export function Original({ raw, page, onPage }: { raw: RawFile; page?: number; onPage?(n: number): void }) {
  const sid = useStore(s => s.data!.subject.id), box = useRef<HTMLDivElement>(null), [pdf, setPdf] = useState<Pdf | null>(null), [err, setErr] = useState(''), [w, setW] = useState(0), url = `app://vault/${sid}/${raw.path.split('/').map(encodeURIComponent).join('/')}`, ext = raw.name.split('.').pop()!.toLowerCase()
  useEffect(() => { setPdf(null); setErr(''); if (ext === 'pdf') loadPdf(url).then(setPdf, e => setErr((e as Error).message)) }, [url]) // eslint-disable-line
  useEffect(() => { const o = new ResizeObserver(e => setW(Math.round(e[0]!.contentRect.width / 40) * 40)); o.observe(box.current!); return () => o.disconnect() }, [])
  useEffect(() => { if (pdf && page) requestAnimationFrame(() => box.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ block: 'start' })) }, [pdf, page])
  return <div ref={box} className="scroll h-full bg-bg px-4 py-4" onScroll={e => { if (!onPage) return; const t = e.currentTarget.getBoundingClientRect().top + 80; for (const f of e.currentTarget.querySelectorAll<HTMLElement>('[data-page]')) if (f.getBoundingClientRect().bottom > t) { onPage(Number(f.dataset.page)); break } }}>
    {err ? <Notice tone="red">{err}</Notice> : ext === 'pdf' ? pdf ? Array.from({ length: pdf.numPages }, (_, i) => <PdfPage key={i} pdf={pdf} n={i + 1} width={w} root={box.current} />) : <p className="text-ink2">{tx`正在打开原件…`}</p> : ['png', 'jpg', 'jpeg'].includes(ext) ? <img src={url} alt={raw.name} className="w-full bg-white" /> : <Empty title={tx`这种文件不能在软件里预览`} action={<Button onClick={() => void run(() => api.reveal(`${useStore.getState().data!.subject.folder}/${raw.path}`))}>{tx`在文件夹中显示`}</Button>}>{tx`可以用 Word 或 PowerPoint 打开原件对照。`}</Empty>}
  </div>
}
export function PagesDialog({ rawId, capture, page }: { rawId?: string; capture?: string; page?: number }) {
  const s = useStore(x => x.data!.subject), raw = s.rawFiles.find(r => r.id === rawId)
  return <Dialog title={raw?.name ?? (capture ? tx`原截图` : tx`原件`)} width={900} onClose={() => close()}>{raw ? <div className="-mx-5 -my-4 h-[74vh]"><Original raw={raw} page={page} /></div> : capture ? <img alt={tx`原截图`} src={`app://vault/${s.id}/${capture}`} className="mx-auto max-w-full bg-white" /> : <p className="text-ink2">{tx`原件已被移除，无法查看。`}</p>}</Dialog>
}
