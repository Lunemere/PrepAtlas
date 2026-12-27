import katex from 'katex'
import { tx } from './i18n'

export interface SplitSub { no: number; text: string }
export interface SplitProblem { no: number; label?: string; score: number | null; pages: number[]; stem: string; subs: SplitSub[]; answer: string }
export class HeadingError extends Error {}

const PAGE = /^\s*<!--\s*page:\s*(\d+)\s*-->\s*$/
const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
function toNumber(s: string): number {
  if (/^\d+$/.test(s)) return Number(s)
  const [a, b] = s.split('十')
  return s.includes('十') ? (a ? CN[a]! : 1) * 10 + (b ? CN[b]! : 0) : CN[s]!
}

/** 忽略代码块，逐行遍历 */
function* lines(md: string): Generator<{ line: string; fenced: boolean }> {
  let fence: string | null = null
  for (const line of md.split(/\r?\n/)) {
    const f = line.match(/^\s*(```+|~~~+)/)?.[1]
    if (fence) { yield { line, fenced: true }; if (f && f[0] === fence[0] && f.length >= fence.length) fence = null; continue }
    if (f) { fence = f; yield { line, fenced: true }; continue }
    yield { line, fenced: false }
  }
}

/** 试卷里的分组标题，如“二、填空题（每小题 4 分）”，它属于后面的题，不算进前一题的题干 */
const GROUP = /^\s*\**\s*(?:[一二三四五六七八九十]{1,3}\s*[、.．]\s*(?:单项|多项|不定项)?(?:选择|单选|多选|填空|判断|计算|证明|解答|简答|问答|综合|应用|分析|论述|名词解释|作图|编程)[^$]{0,60}|(?:Part|Section)\s+[IVX\dA-E]+\b[^$]{0,80})$/i

/**
 * 按约定标题切题：`## 第N题（X分）[原题号]` 为大题，`### (n)` 为小问，`### 解答` 或 `## 第N题答案` 为同一文件里自带的答案。
 * 英文写法是 `## Problem N (X points) [label]`、`### Solution`、`## Problem N Answer`，与界面语言无关，两种都接受。
 * 遇到约定之外的标题直接报错，不猜测。
 */
export function splitProblems(md: string): SplitProblem[] {
  const out: SplitProblem[] = []
  let page: number | null = null, cur: SplitProblem | null = null, sub: SplitSub | null = null, inAnswer = false
  const answers = new Map<number, string>(); let late: number | null = null
  /** 换页标记先记下，等真正有内容时才算这道题占用了该页 */
  const touch = () => { if (cur && page != null && !cur.pages.includes(page)) cur.pages.push(page) }
  const all = [...lines(md)]; let skip = 0
  for (const [i, { line, fenced }] of all.entries()) {
    if (!fenced) {
      const pg = line.match(PAGE)
      if (pg) { page = Number(pg[1]); continue }
      if (i < skip) continue
      if (GROUP.test(line)) { const next = all.findIndex((x, k) => k > i && !x.fenced && /^##\s/.test(x.line)); if (next > 0 && all.slice(i, next).filter(x => x.line.trim() && !PAGE.test(x.line)).length <= 3) { skip = next; continue } }
      const h2 = line.match(/^##\s+(.*?)\s*#*\s*$/)
      if (h2) {
        const a = h2[1]!.match(/^(?:第\s*(\d+)\s*题\s*答案|Problem\s+(\d+)\s+Answer)$/i)
        if (a) { late = Number(a[1] ?? a[2]); answers.set(late, ''); cur = null; sub = null; continue }
        const m = h2[1]!.match(/^(?:第\s*(\d+|[一二三四五六七八九十]+)\s*题|Problem\s+(\d+))\s*(?:[（(]\s*(\d+(?:\.\d+)?)\s*(?:分|points?|marks?|pts?)\s*[)）])?\s*(?:\[([^\]]+)\])?$/i)
        if (!m) throw new HeadingError(tx`无法识别的二级标题「${h2[1]}」，应为「## 第N题（X分）」`)
        cur = { no: toNumber(m[1] ?? m[2]!), ...(m[4] && { label: m[4].trim() }), score: m[3] ? Number(m[3]) : null, pages: [], stem: '', subs: [], answer: '' }
        sub = null; inAnswer = false; late = null; out.push(cur); touch(); continue
      }
      const h3 = line.match(/^###\s+(.*?)\s*#*\s*$/)
      if (h3 && late != null) { answers.set(late, `${answers.get(late)}\n**${h3[1]}** `); continue }
      if (h3 && cur) {
        if (/^(解答|答案|参考答案|Solution|Answer)$/i.test(h3[1]!)) { inAnswer = true; sub = null; continue }
        if (inAnswer) { cur.answer += `\n**${h3[1]}** `; continue }
        const m = h3[1]!.match(/^[（(]\s*(\d+)\s*[)）]$/)
        if (!m) throw new HeadingError(tx`第 ${cur.no} 题中有无法识别的三级标题「${h3[1]}」，应为「### (n)」`)
        sub = { no: Number(m[1]), text: '' }; cur.subs.push(sub); touch(); continue
      }
      if (/^#\s/.test(line)) continue
    }
    if (late != null) { answers.set(late, answers.get(late) + line + '\n'); continue }
    if (!cur) continue
    if (inAnswer) { cur.answer += line + '\n'; continue }
    if (line.trim()) touch()
    if (sub) sub.text += line + '\n'; else cur.stem += line + '\n'
  }
  for (const p of out) { p.stem = p.stem.trim(); p.answer = (p.answer.trim() || answers.get(p.no) || '').trim(); for (const s of p.subs) s.text = s.text.trim() }
  return out
}

export function joinStem(stem: string, subs: SplitSub[]): string {
  return [stem, ...subs.map(s => `**(${s.no})** ${s.text}`)].filter(Boolean).join('\n\n')
}

/** 从题干里的 `**(1)**` 标记得到小问，供综合题按小问归入不同题型 */
export function subQuestionsOf(stem: string): { id: string; label: string; summary: string }[] {
  const at = [...stem.matchAll(/^\*\*[（(]\s*(\d+)\s*[)）]\*\*/gm)]
  return at.map((m, i) => ({ id: `q${m[1]}`, label: `(${m[1]})`, summary: excerpt(stem.slice(m.index + m[0].length, at[i + 1]?.index), 80) }))
}
/** 开头一小段，用在列表里代替标题。公式整条保留或整条舍去，不会从中间截断；开头括号里的说明（“此题……的学生做”）略去 */
export function excerpt(md: string, width: number): string {
  const one = md.replace(/<!--[\s\S]*?-->|!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\$\$([\s\S]+?)\$\$/g, (_, t: string) => `$${t.trim()}$`).replace(/^\s*(?:#{1,6}\s|>|[-*+]\s|\|[\s|:-]+\|$)\s*/gm, '').replace(/(\$[^$]+\$)|\*\*|\|/g, (_, tex?: string) => tex ?? ' ').replace(/\s+/g, ' ').trim().replace(/^(?:（[^（）]{6,}）|\([^()$]{12,}\))\s*(?=\S)/, '')
  let out = '', left = width
  for (const [t] of one.matchAll(/(?<!\\)\$[^$]+\$|\\?[\s\S]/gu)) {
    const tex = t.length > 2 && t[0] === '$', w = tex ? t.replace(/\\[a-zA-Z]+/g, 'x').replace(/[\s{}$^_\\]/g, '').length : clip(t, 1) ? t.length : 2
    if (w > left || (tex && /\\begin|\\\\/.test(t))) return out.trim() ? `${out.trim()}…` : ''
    out += t; left -= w
  }
  return out.trim()
}

/** 按原题号优先、题号其次匹配答案卷 */
export function pairAnswer(p: SplitProblem, answers: SplitProblem[]): string {
  if (p.answer) return p.answer
  const norm = (s: string) => s.replace(/[\s\p{P}]/gu, '')
  const a = (p.label && answers.find(x => x.label && norm(x.label) === norm(p.label!))) || answers.find(x => x.no === p.no && (!p.label || !x.label))
  return a ? joinStem(a.stem, a.subs) || a.answer : ''
}

export function pageNumbers(md: string): number[] {
  const out: number[] = []
  for (const { line, fenced } of lines(md)) { const m = !fenced && line.match(PAGE); if (m) out.push(Number(m[1])) }
  return out
}
export function pageText(md: string, page: number): string {
  let cur = 0; const out: string[] = []
  for (const { line, fenced } of lines(md)) { const m = !fenced && line.match(PAGE); if (m) { cur = Number(m[1]); continue } if (cur === page) out.push(line) }
  return out.join('\n').trim()
}

export function formulas(md: string): string[] {
  const text = [...lines(md)].filter(l => !l.fenced).map(l => l.line).join('\n')
  return [...text.matchAll(/\$\$([\s\S]+?)\$\$|(?<![\\$])\$([^$\n]+?)\$/g)].map(m => (m[1] ?? m[2])!.trim())
}
export function badFormulas(md: string): { tex: string; error: string }[] {
  const out: { tex: string; error: string }[] = []
  for (const tex of formulas(md)) {
    try { katex.renderToString(tex, { strict: 'ignore', throwOnError: true }) } catch (e) { out.push({ tex, error: (e as Error).message.replace(/^KaTeX parse error:\s*/, '') }) }
  }
  return out
}

// ---------- 知识文档的小节标记 ----------
export interface ParsedSection { id: string; attrs: Record<string, string>; title: string; start: number; end: number }
export function parseSections(body: string): ParsedSection[] {
  const ls = body.split('\n'), out: ParsedSection[] = []
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i]!.match(/^\s*<!--\s*sec:\s*([\w-]+)\s*((?:;[^>]*?)?)\s*-->\s*$/)
    if (!m) continue
    let j = i + 1; while (j < ls.length && !ls[j]!.trim()) j++
    const h = ls[j]?.match(/^#{2,3}\s+(.*?)\s*$/)
    if (!h) continue
    const attrs: Record<string, string> = {}
    for (const part of m[2]!.split(';')) { const k = part.indexOf(':'); if (k > 0) attrs[part.slice(0, k).trim()] = part.slice(k + 1).trim() }
    if (out.length) out.at(-1)!.end = i
    out.push({ id: m[1]!, attrs, title: h[1]!, start: i, end: ls.length })
  }
  return out
}

/** 按显示宽度截断，汉字算两格 */
export function clip(s: string, width: number): string { let w = 0, out = ''; for (const c of s) { w += c > '\u2e7f' ? 2 : 1; if (w > width) break; out += c } return out }

/** 相似度：去掉空白标点后的二元字组 Dice 系数，用于提示疑似重复 */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => { const t = s.normalize('NFKC').toLowerCase().replace(/\\(?:left|right|displaystyle|dfrac|mathrm|text)|[\s\p{P}$\\]/gu, ''); const m = new Map<string, number>(); for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1) } return m }
  const A = grams(a), B = grams(b); let inter = 0, na = 0, nb = 0
  for (const v of A.values()) na += v
  for (const v of B.values()) nb += v
  for (const [g, v] of A) inter += Math.min(v, B.get(g) ?? 0)
  return na + nb ? (2 * inter) / (na + nb) : 0
}
