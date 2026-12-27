import './lang'
import { tx } from '@shared/i18n'
import { drawPage, openPdf } from '../components/pdf'
window.worker?.onRender(async (id, data, from, to) => {
  try {
    const pdf = await openPdf(data), end = Math.min(to, pdf.numPages)
    for (let n = from; n <= end; n++) {
      const c = document.createElement('canvas'), text = await drawPage(pdf, n, c, 1800)
      const blob = await new Promise<Blob>((ok, bad) => c.toBlob(b => (b ? ok(b) : bad(new Error(tx`页面图片生成失败`))), 'image/png'))
      window.worker!.page(id, n, new Uint8Array(await blob.arrayBuffer()), text)
    }
    const count = pdf.numPages; await pdf.loadingTask.destroy(); window.worker!.done(id, count)
  } catch (e) { window.worker!.done(id, 0, (e as Error).message || String(e)) }
})
