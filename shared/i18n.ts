import { EN } from './en'

export type Lang = 'zh' | 'en'
let lang: Lang = 'zh'
export const setLang = (l: Lang): void => { lang = l }
export const getLang = (): Lang => lang

/**
 * 界面文字：tx`共 ${n} 道题`。以中文原文为键查英文词典，插值依次写作 {0}、{1}；没有译文时显示中文。
 * 译文里 {0|s} 表示数量为 1 时留空、否则加 s，{0|y|ies} 分别给出单数和复数。
 */
export function tx(s: TemplateStringsArray, ...args: unknown[]): string {
  const show = (i: number) => { const v = args[i]; return v == null || v === false ? '' : String(v) }
  const en = lang === 'en' ? EN[s.reduce((k, x, i) => `${k}{${i - 1}}${x}`)] : undefined
  if (en === undefined) return s.reduce((k, x, i) => k + show(i - 1) + x)
  return en.replace(/\{(\d)(?:\|([^|}]*)(?:\|([^}]*))?)?\}/g, (_, i: string, a?: string, b?: string) => (a === undefined ? show(Number(i)) : Number(args[Number(i)]) === 1 ? (b === undefined ? '' : a) : (b ?? a)))
}
