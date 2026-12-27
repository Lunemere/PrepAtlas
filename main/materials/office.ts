import fs from 'node:fs'
import path from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { tx } from '@shared/i18n'

/** 去掉只影响显示的属性，减少 agent 需要阅读的内容 */
const slim = (xml: string): string => xml.replace(/\s(?:w:rsid\w*|w14:\w+|xmlns:\w+|mc:Ignorable)="[^"]*"/g, '')
  .replace(/<w:rPr>(?:(?!<\/w:rPr>)[\s\S])*<\/w:rPr>/g, m => (/<w:vertAlign[^>]*>/.exec(m)?.[0] ? `<w:rPr>${/<w:vertAlign[^>]*>/.exec(m)![0]}</w:rPr>` : ''))
  .replace(/<w:(?:proofErr|bookmarkStart|bookmarkEnd|lastRenderedPageBreak|sectPr)[^>]*\/>/g, '').replace(/<w:sectPr[\s\S]*?<\/w:sectPr>/g, '')
  .replace(/<a:extLst>[\s\S]*?<\/a:extLst>|<p:extLst>[\s\S]*?<\/p:extLst>|<p:timing>[\s\S]*?<\/p:timing>|<p:transition[\s\S]*?<\/p:transition>/g, '').replace(/>\s+</g, m => (m.includes('\n') ? '>\n<' : m)).replace(/(<\/(?:w:p|a:p|p:sp|w:tr)>)/g, '$1\n')
const images = (rels: string): Record<string, string> => Object.fromEntries([...rels.matchAll(/<Relationship\b[^>]*>/g)].flatMap(m => { const id = m[0].match(/\bId="([^"]+)"/)?.[1], t = m[0].match(/\bTarget="([^"]+)"/)?.[1]; return id && t && /media\//.test(t) ? [[id, `media/${path.posix.basename(t)}`]] : [] }))

export interface OfficeInfo { slides: number; warnings: string[] }
export function readOffice(file: string): Record<string, Uint8Array> {
  const buf = new Uint8Array(fs.readFileSync(file))
  if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new Error(tx`文件有密码保护，或是旧版 .doc / .ppt 格式。请先另存为 .docx / .pptx 或 PDF`)
  let total = 0
  try { return unzipSync(buf, { filter: f => { total += f.originalSize; if (total > 1.5e9) throw new Error(tx`文件解压后过大`); return /\.(xml|rels|png|jpe?g|gif|bmp|webp|svg|emf|wmf|tiff?)$/i.test(f.name) } }) } catch (e) { throw new Error(tx`文件损坏或格式不正确（${(e as Error).message}）`) }
}
/** PPTX 的真实放映顺序由 presentation.xml 决定，不能按文件名排序 */
export function slideOrder(files: Record<string, Uint8Array>): string[] {
  const p = files['ppt/presentation.xml'], r = files['ppt/_rels/presentation.xml.rels']; if (!p || !r) throw new Error(tx`不是有效的 PPTX 文件`)
  const map = new Map([...strFromU8(r).matchAll(/<Relationship\b[^>]*>/g)].map(m => [m[0].match(/\bId="([^"]+)"/)?.[1], m[0].match(/\bTarget="([^"]+)"/)?.[1]]))
  return [...strFromU8(p).matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)].map(m => map.get(m[1])).filter(Boolean).map(t => path.posix.join('ppt', t!.replace(/^\/ppt\//, '')))
}
/** 解压到 input/，返回幻灯片数（DOCX 为 0）与读不全的内容 */
export function prepareOffice(file: string, dir: string): OfficeInfo {
  const files = readOffice(file), w: string[] = [], out = (n: string, d: string | Uint8Array) => { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), d) }
  for (const [n, d] of Object.entries(files)) if (/\/media\/[^/]+$/.test(n)) out(`media/${path.posix.basename(n)}`, d)
  const vector = Object.keys(files).filter(n => /\/media\/.*\.(emf|wmf|tiff?)$/i.test(n)).length
  if (vector) w.push(tx`有 ${vector} 张图是 EMF/WMF 等矢量格式，无法读取，建议另存为 PDF 后再转写`)
  const relsOf = (n: string) => { const f = files[path.posix.join(path.posix.dirname(n), '_rels', path.posix.basename(n) + '.rels')]; return f ? images(strFromU8(f)) : {} }
  let slides = 0
  const doc = files['word/document.xml']
  if (doc) {
    const x = strFromU8(doc); out('document.xml', slim(x)); out('images.json', JSON.stringify(relsOf('word/document.xml')))
    for (const n of ['word/footnotes.xml', 'word/numbering.xml']) if (files[n]) out(path.posix.basename(n), slim(strFromU8(files[n])))
    if (/ProgID="Equation/i.test(x)) w.push(tx`文档中有旧式公式对象（MathType / 公式 3.0），可能读不出来，建议另存为 PDF 后再转写`)
  } else if (files['ppt/presentation.xml']) {
    for (const n of slideOrder(files)) if (files[n]) { const id = String(++slides).padStart(3, '0'), x = strFromU8(files[n]); out(`slide-${id}.xml`, slim(x)); out(`slide-${id}.images.json`, JSON.stringify(relsOf(n))); if (/progId="Equation/i.test(x)) w.push(tx`第 ${slides} 页有旧式公式对象，可能读不出来，建议另存为 PDF 后再转写`) }
  } else throw new Error(tx`不是有效的 Word 或 PowerPoint 文件`)
  return { slides, warnings: w }
}
