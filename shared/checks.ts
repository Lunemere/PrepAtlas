import { tx } from './i18n'
import { badFormulas, HeadingError, pageNumbers, splitProblems } from './markdown'
import type { Issue, Partition } from './types'

/** 软件能自行判断的问题 */
export function inspectTranscript(md: string, partition: Partition, from: number, to: number): Issue[] {
  const out: Issue[] = [], add = (message: string, level: Issue['level'], x: Partial<Issue> = {}) => out.push({ message, level, from: 'program', ...x })
  for (const b of badFormulas(md)) add(tx`公式无法解析：${b.error}`, 'warn', { quote: b.tex.slice(0, 120) })
  if (to) { const has = new Set(pageNumbers(md)); for (let n = from; n <= to; n++) if (!has.has(n)) add(tx`缺少页标记 <!-- page:${n} -->，这一页可能漏写`, 'warn', { page: n }) }
  if (partition !== 'ppt') try {
    const ps = splitProblems(md); if (!ps.length && from <= 1) add(tx`没有找到任何「## 第N题」标题`, 'error')
    const nos = ps.map(p => p.no); if (new Set(nos).size !== nos.length) add(tx`题号有重复`, 'error')
  } catch (e) { if (e instanceof HeadingError) add(e.message, 'error'); else throw e }
  return out
}
