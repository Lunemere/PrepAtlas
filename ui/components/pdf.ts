import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
const base = (d: string) => new URL(`/pdfjs/${d}/`, location.href).href
export type Pdf = pdfjs.PDFDocumentProxy
export const openPdf = (data: Uint8Array): Promise<Pdf> => pdfjs.getDocument({ data, isEvalSupported: false, cMapUrl: base('cmaps'), cMapPacked: true, standardFontDataUrl: base('standard_fonts'), wasmUrl: base('wasm'), iccUrl: base('iccs') } as never).promise
export async function drawPage(pdf: Pdf, n: number, canvas: HTMLCanvasElement, longSide: number): Promise<string> {
  const page = await pdf.getPage(n), base = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: longSide / Math.max(base.width, base.height) })
  canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height)
  await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport: vp, background: '#fff' } as never).promise
  const t = await page.getTextContent(); page.cleanup()
  return t.items.map(i => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('').trim()
}
