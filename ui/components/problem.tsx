import { memo } from 'react'
import { tx } from '@shared/i18n'
import { excerpt } from '@shared/markdown'
import type { Problem, RawFile, SubjectData } from '@shared/types'
import { useStore } from '../app/store'
import { type Tone } from './ui'
import { InlineMd } from './Markdown'

/** 题目没有标题：列表里显示编号和题干开头，题干开头无法显示时改用来源 */
export const rawOf = (d: SubjectData, p: Problem): RawFile | undefined => d.subject.rawFiles.find(r => r.id === p.source.rawFileId)
export const sourceOf = (d: SubjectData, p: Problem): string => (p.source.kind === 'clipboard' ? tx`截图补录` : p.source.kind === 'manual' ? tx`手动输入` : `${rawOf(d, p)?.name ?? tx`原件已移除`}${p.source.no ? tx` 第 ${p.source.no} 题` : ''}`)
export const ProblemLine = memo(function ProblemLine({ p }: { p: Problem }) {
  const d = useStore(s => s.data)!, text = excerpt(p.stem, 90)
  return <><span className="shrink-0 text-ink3 tabular-nums">{p.displayNo}</span><span className="fade min-w-0 flex-1">{text ? <InlineMd>{text}</InlineMd> : sourceOf(d, p)}</span></>
})
/** 下拉选项里不能排版公式，用来源来区分 */
export const problemLabel = (d: SubjectData, p: Problem): string => `${p.displayNo}　${p.source.kind === 'raw' ? sourceOf(d, p) : excerpt(p.stem, 40).replace(/\$/g, '') || sourceOf(d, p)}`
export const subs = (p: Problem | undefined, ids: string[]): string => (ids.length ? tx`第 ${ids.map(i => p?.subQuestions.find(q => q.id === i)?.label ?? i).join('')} 问` : '')
export const solutionLabel = (p: Problem): { text: string; tone: Tone } => ({ none: { text: tx`还没有解答`, tone: 'plain' as const }, raw_paired: { text: tx`原卷答案`, tone: 'accent' as const }, ai_generated: { text: tx`AI 解答`, tone: 'plain' as const }, user_written: { text: tx`自己写的`, tone: 'plain' as const } })[p.solutionSource]
