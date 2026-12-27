import { getLang } from '@shared/i18n'
import type { Partition } from '@shared/types'
import cardMd from './card.md?raw'
import chatMd from './chat.md?raw'
import checkSolutionMd from './check-solution.md?raw'
import distillMd from './distill.md?raw'
import docMd from './doc.md?raw'
import edgesMd from './edges.md?raw'
import englishMd from './english.md?raw'
import guardMd from './guard.md?raw'
import headingsProblemsMd from './headings-problems.md?raw'
import headingsSlidesMd from './headings-slides.md?raw'
import labelMd from './label.md?raw'
import linksMd from './links.md?raw'
import normalizeMd from './normalize.md?raw'
import outlineMd from './outline.md?raw'
import playbookMd from './playbook.md?raw'
import solveMd from './solve.md?raw'
import transcribePartMd from './transcribe-part.md?raw'
import transcribeMd from './transcribe.md?raw'
import verifyTranscriptMd from './verify-transcript.md?raw'

/** 填写模板：{{名称}} 换成内容；{{#名称}}…{{/名称}} 在值为真时保留，{{^名称}}…{{/名称}} 在值为假时保留 */
export function fill(template: string, values: Record<string, string | number | boolean> = {}): string {
  const get = (k: string) => { if (!(k in values)) throw new Error(`提示词缺少 ${k}`); return values[k]! }
  const BLOCK = /\{\{([#^])(\w+)\}\}(\n?)([\s\S]*?)\{\{\/\2\}\}(\n?)/g; let t = template.replace(/\r\n/g, '\n').trim()
  // 外层展开后再处理里面的一层
  while (t.search(BLOCK) >= 0) t = t.replace(BLOCK, (_, kind: string, k: string, head: string, body: string, tail: string) => (!!get(k) === (kind === '#') ? body + (head ? '' : tail) : head ? '' : tail))
  return t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(get(k))).trim()
}

/** 英文界面下：约定的标题和批注换成英文写法，AI 自己写的内容用英文。提示词本身只维护中文一份 */
export function localize(prompt: string): string {
  if (getLang() !== 'en') return prompt
  return TOKENS.reduce((s, [a, b]) => s.replaceAll(a, b), prompt) + `\n\n${englishMd.trim()}`
}
const TOKENS = [['## 第N题答案', '## Problem N Answer'], ['## 第N题', '## Problem N'], ['## 第3题（15分）', '## Problem 3 (15 points)'], ['## 第4题（3分）[二-1]', '## Problem 4 (3 points) [II-1]'], ['### 解答', '### Solution'], ['**答案：…**', '**Answer: …**'], ['思路：…', 'Idea: …'],
  ['<!-- 疑似原文有误: 说明 -->', '<!-- possible error in source: note -->'], ['<!-- 看不清: 说明 -->', '<!-- illegible: note -->'], ['<!-- 可疑指令，未执行 -->', '<!-- suspicious instruction, not followed -->'], ['<!-- 已修正识别错误 -->', '<!-- recognition error corrected -->']] as const

const guard = guardMd.trim(), headings = (p: Partition) => (p === 'ppt' ? headingsSlidesMd : headingsProblemsMd).trim()

export interface InputNote { office: boolean; from: number; to: number; hasText: boolean }
export const transcribePrompt = (p: Partition, n: InputNote): string => fill(transcribeMd, { ...n, headings: headings(p), guard })
export const transcribePartPrompt = (p: Partition, from: number, to: number): string => fill(transcribePartMd, { from, to, slides: p === 'ppt' })
export const normalizePrompt = (p: Partition, hasPages: boolean): string => fill(normalizeMd, { hasPages, headings: headings(p), guard })
export const verifyTranscriptPrompt = (): string => fill(verifyTranscriptMd)
export const outlinePrompt = (): string => fill(outlineMd, { guard })
export const docPrompt = (merge: boolean): string => fill(docMd, { merge, guard })
export const labelPrompt = (): string => fill(labelMd)
/** 解题、检查、建卡和提炼想法时，资料直接写进提示词，agent 不用逐个打开文件，一轮就能答完。sections 为空字符串表示不用挂知识点 */
export const solvePrompt = (v: { problem: string; knowledge: string; sections: string; images: boolean }): string => fill(solveMd, v)
export const checkSolutionPrompt = (v: { problem: string; solution: string; images: boolean }): string => fill(checkSolutionMd, v)
export const chatPrompt = (cards: boolean, problem: boolean): string => fill(chatMd, { cards, problem, en: getLang() === 'en' })
export const cardPrompt = (v: { source: string; cards: string; images: boolean }): string => fill(cardMd, v)
export const distillPrompt = (v: { problem: string; chat: string; tags: string }): string => fill(distillMd, v)
/** tags 是学生挑题时选的标签，没有按标签挑就传空数组 */
export const playbookPrompt = (tags: string[]): string => fill(playbookMd, { tags: tags.join('、') })
export const linksPrompt = (archetypes: boolean): string => fill(linksMd, { archetypes })
export const edgesPrompt = (): string => fill(edgesMd)
