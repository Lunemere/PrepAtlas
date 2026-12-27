// 按约定的标题层级，把题目或答案 Markdown 切成结构化题目
export function splitProblems(md) {
  const out = []; let page = null, cur = null, sub = null
  for (const line of md.split(/\r?\n/)) {
    const pg = line.match(/^\s*<!--\s*page:(\d+)\s*-->\s*$/)
    if (pg) { page = +pg[1]; if (cur && !cur.pages.includes(page)) cur.pages.push(page); continue }
    const h = line.match(/^##\s+第\s*(\d+)\s*题\s*(?:[（(]\s*(\d+)\s*分\s*[)）])?\s*$/)
    if (h) { cur = { no: +h[1], score: h[2] ? +h[2] : null, pages: page ? [page] : [], stem: '', subs: [] }; sub = null; out.push(cur); continue }
    if (/^##?\s/.test(line)) { if (/^##\s/.test(line)) throw new Error(`无法识别的二级标题: ${line}`); continue }
    if (!cur) continue
    const s = line.match(/^###\s*[（(]\s*(\d+)\s*[)）]\s*$/)
    if (s) { sub = { no: +s[1], text: '' }; cur.subs.push(sub); continue }
    if (/^###\s/.test(line)) throw new Error(`无法识别的三级标题: ${line}`)
    if (sub) sub.text += line + '\n'; else cur.stem += line + '\n'
  }
  for (const p of out) { p.stem = p.stem.trim(); for (const s of p.subs) s.text = s.text.trim() }
  return out
}
