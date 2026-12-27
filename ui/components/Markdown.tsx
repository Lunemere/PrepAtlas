import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import rehypeKatex from 'rehype-katex'
import remarkBreaks from 'remark-breaks'
import remarkCjk from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { tx } from '@shared/i18n'
import { useStore } from '../app/store'

const FENCE = /(^|\n)([ \t]*)(```|~~~)[\s\S]*?\n[ \t]*\3[^\n]*/g
/** 独占一行或跨行的 $$…$$ 统一成块级写法；HTML 注释转为可见说明或页码分隔 */
export function prepare(md: string, pages: boolean): string {
  const keep: string[] = [], t = md.replace(FENCE, m => { keep.push(m); return `\u0000${keep.length - 1}\u0000` })
    .replace(/<!--\s*page:\s*(\d+)\s*-->/g, (_, n: string) => (pages ? `\n\n\`page:${n}\`\n\n` : ''))
    .replace(/<!--\s*((?:看不清|疑似原文有误|可疑指令|已修正识别错误|illegible|possible error in source|suspicious instruction|recognition error corrected)[^>]*?)\s*-->/g, (_, s: string) => ` \`note:${s.replace(/`/g, '')}\` `).replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^([ \t]*(?:[-*+] |\d+[.)] |> )?)([^\n$]*)\$\$([\s\S]+?)\$\$([ \t]*[,，.。;；]?)[ \t]*$/gm, (m, lead: string, before: string, tex: string, after: string) => { if (before.trim() && !tex.includes('\n')) return m; const ind = ' '.repeat(lead.length); return `${lead}${before.trimEnd()}${before.trim() ? `\n\n${ind}` : ''}$$\n${tex.trim().split('\n').map(l => ind + l).join('\n')}${after.trim()}\n${ind}$$` })
  return t.replace(/\u0000(\d+)\u0000/g, (_, i: string) => keep[Number(i)]!)
}
export const assetUrl = (subjectId: string, src: string): string => { const p = src.replace(/^(\.\.\/)+/, '').replace(/^assets\//, '01_transcripts/assets/'); return `app://vault/${subjectId}/${p.split('/').map(encodeURIComponent).join('/')}` }

type Node = { type: string; value?: string; properties?: { className?: unknown }; children?: Node[] }
const is = (n: Node | undefined, c: string): n is Node & { children: Node[] } => !!n?.children && Array.isArray(n.properties?.className) && n.properties.className.includes(c)
/** 行内公式后面紧跟的标点并入公式的最后一段，避免标点单独落到下一行 */
function gluePunctuation() {
  const walk = (n: Node): void => n.children?.forEach((c, i, all) => {
    if (!is(c, 'katex')) return walk(c)
    const next = all[i + 1], p = next?.type === 'text' ? /^[，。；：、！？）」』”,.;:!?)]+/.exec(next.value ?? '')?.[0] : undefined, last = c.children.find(x => is(x, 'katex-html'))?.children?.at(-1)
    if (p && is(last, 'katex-base')) { last.children.push({ type: 'element', tagName: 'span', properties: { className: ['kp'] }, children: [{ type: 'text', value: p }] } as Node); next!.value = next!.value!.slice(p.length) }
  })
  return walk
}
/** 与文字同一行显示的短内容 */
export const InlineMd = ({ children }: { children: string }) => <span className="md-inline"><Markdown small>{children}</Markdown></span>
export const Markdown = memo(function Markdown({ children, small, pages = false }: { children: string; small?: boolean; pages?: boolean }) {
  const sid = useStore(s => s.data?.subject.id) ?? ''
  return <div className={small ? 'md md-sm' : 'md'}>
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkCjk, remarkMath, remarkBreaks]} rehypePlugins={[[rehypeKatex, { strict: false, throwOnError: false, macros: { '\\arraystretch': '1.35' } }], gluePunctuation]} skipHtml urlTransform={u => u} components={{
      img: ({ src, alt }) => { const s = String(src ?? ''); if (!/^(\.\.\/)*(01_transcripts\/)?assets\//.test(s)) return <span className="text-ink3">{tx`〔图片无法显示：${alt}〕`}</span>; const u = assetUrl(sid, s); return <img src={u} alt={alt ?? ''} title={alt} loading="lazy" onClick={e => { const i = e.currentTarget; if (document.fullscreenElement) void document.exitFullscreen(); else void i.requestFullscreen().catch(() => {}) }} /> },
      a: ({ href, children: c }) => (/^https?:/.test(href ?? '') ? <a href={href} target="_blank" rel="noreferrer">{c}</a> : <span>{c}</span>),
      code: ({ children: c, className }) => { const t = String(c); if (!className && t.startsWith('page:')) return <span className="pg" id={`page-${t.slice(5)}`}>{tx`第 ${t.slice(5)} 页`}</span>; if (!className && t.startsWith('note:')) return <span className="rounded bg-amber-soft px-1 text-[.85em] text-amber">{t.slice(5)}</span>; return <code className={className}>{c}</code> }
    }}>{prepare(children, pages)}</ReactMarkdown>
  </div>
})
