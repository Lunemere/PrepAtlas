import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@babel/parser'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getPreferredSystemLanguages: () => ['en-US'] }, net: {}, nativeImage: {}, session: {}, safeStorage: {}, BrowserWindow: class {}, ipcMain: {} }))
import { EN } from '@shared/en'
import { archetypeFormat, problemFormat } from '@shared/format'
import { setLang, tx } from '@shared/i18n'
import { splitProblems } from '@shared/markdown'
import { relationText } from '@shared/types'
import { mergeParts } from '../main/materials/transcribe'
import { localize, solvePrompt, transcribePrompt } from '@prompts'

afterEach(() => setLang('zh'))

/** 源码里所有 tx 的键，以及在模块加载时就会求值的位置 */
function scan() {
  const root = path.resolve(import.meta.dirname, '..'), keys = new Map<string, string>(), eager: string[] = []
  for (const f of ['main', 'preload', 'ui', 'shared', 'prompts'].flatMap(d => fs.readdirSync(path.join(root, d), { recursive: true }).map(x => `${d}/${x}`)).filter(f => /\.tsx?$/.test(f))) {
    const walk = (n: any, inFn: boolean): void => {
      if (Array.isArray(n)) return n.forEach(x => walk(x, inFn))
      if (!n || typeof n.type !== 'string') return
      if (n.type === 'TaggedTemplateExpression' && n.tag.name === 'tx') {
        const k = n.quasi.quasis.map((q: any) => q.value.cooked).reduce((a: string, x: string, i: number) => `${a}{${i - 1}}${x}`), at = `${f}:${n.loc.start.line}`
        keys.set(k, at); if (!inFn) eager.push(at)
      }
      const fn = inFn || /Function|ObjectMethod|ClassMethod/.test(n.type)
      for (const [k, v] of Object.entries(n)) if (k !== 'loc' && typeof v === 'object') walk(v, fn)
    }
    walk(parse(fs.readFileSync(path.join(root, f), 'utf8'), { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program, false)
  }
  return { keys, eager }
}

describe('英文词典', () => {
  const { keys, eager } = scan()
  it('每条界面文字都有译文，也没有多余的条目', () => {
    expect([...keys].filter(([k]) => !(k in EN)).map(([k, at]) => `${at} ${k}`)).toEqual([])
    expect(Object.keys(EN).filter(k => !keys.has(k))).toEqual([])
  })
  it('译文里的插值与原文一致，并且不含中文', () => {
    const holes = (s: string) => [...new Set([...s.matchAll(/\{(\d)/g)].map(m => m[1]))].sort().join()
    expect(Object.entries(EN).filter(([k, v]) => holes(k) !== holes(v) || /[\u3000-\u9fff\uff00-\uffef]/.test(v)).map(([k]) => k)).toEqual([])
  })
  it('主进程和共用模块不在加载时取译文，否则会固定成当时的语言', () => { expect(eager.filter(x => !x.startsWith('ui/'))).toEqual([]) })
})

it('插值与单复数', () => {
  expect(tx`整理选中的 ${2} 份`).toBe('整理选中的 2 份'); setLang('en'); expect(tx`整理选中的 ${2} 份`).toBe('Organize 2 selected')
  expect([1, 3].map(n => tx`${n} 道题`)).toEqual(['1 problem', '3 problems']); expect(tx`没有译文 ${1}`).toBe('没有译文 1')
})
it('连线的默认名称跟随语言，自己写的名称不变', () => {
  setLang('en'); expect(relationText({ relation: 'derives', label: '推导衍生' })).toBe('Leads to'); expect(relationText({ relation: 'derives', label: '取极限' })).toBe('取极限')
  setLang('zh'); expect(relationText({ relation: 'derives', label: 'Leads to' })).toBe('推导衍生')
})
it('英文标题的转写稿同样能切题与合并', () => {
  const md = '# Exam\n<!-- page:1 -->\n## Problem 1 (10 points)\nstem\n### (1)\na\n### Solution\nans\n## Problem 2 (1 point) [II-1]\nb\n## Problem 2 Answer\nlate\n'
  expect(splitProblems(md).map(p => [p.no, p.score, p.label, p.subs.length, p.answer])).toEqual([[1, 10, undefined, 1, 'ans'], [2, 1, 'II-1', 0, 'late']])
  const m = mergeParts(['# E\n## Problem 1\na\n## Problem 2\nb', '# E\n## Problem 1 (5 points)\nc'], 'homework')
  expect(m).toEqual({ renumbered: true, md: '# E\n## Problem 1\na\n## Problem 2\nb\n\n## Problem 3 (5 points)\nc\n' })
})
it('在一种语言下保存的文件，换语言后仍能完整读出', () => {
  const p = { id: 'p1', displayNo: 'P-001', tags: [], sections: [], subQuestions: [], solutionSource: 'none', solutionNote: undefined, source: { kind: 'manual' }, reviewed: false, stem: 'stem\n\n## 题干\n\nx', solution: 's', myMethod: 'm' } as any
  const a = { id: 'a1', title: 't', order: 1, canonical: { problemId: 'p1', subQuestionIds: [] }, problems: [], trigger: 'w', method: 'g', canonicalSolution: 'c' } as any
  for (const [from, to] of [['en', 'zh'], ['zh', 'en']] as const) {
    setLang(from); const pt = problemFormat.stringify({ ...p, stem: from === 'en' ? p.stem : 'stem\n\n## Problem\n\nx' }), at = archetypeFormat.stringify(a); setLang(to)
    expect(problemFormat.parse(pt)).toMatchObject({ stem: from === 'en' ? p.stem : 'stem\n\n## Problem\n\nx', solution: 's', myMethod: 'm' }); expect(archetypeFormat.parse(at)).toMatchObject({ trigger: 'w', method: 'g', canonicalSolution: 'c' })
  }
})
it('英文界面下提示词里的约定写法全部换成英文', () => {
  const p = transcribePrompt('homework', { office: false, from: 1, to: 2, hasText: false }); expect(localize(p)).toBe(p); setLang('en')
  const en = localize(p); expect(en).toContain('## Problem 4 (3 points) [II-1]'); expect(en).not.toMatch(/第N题|### 解答|<!-- [^>]*[\u4e00-\u9fff]/); expect(en).toContain('一律用英文'); expect(localize(solvePrompt({ problem: '甲', knowledge: '乙', sections: '', images: false }))).toContain('**Answer: …**')
})
