import { expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '/tmp', getPreferredSystemLanguages: () => ['zh-CN'] }, net: {}, nativeImage: {}, session: {}, safeStorage: {}, BrowserWindow: class {}, ipcMain: {} }))
import { fixTex } from '../main/agent/ask'
import { parseCardBlock, visibleText } from '../main/study/chat'
import { mergeAlias, pickedOf } from '../main/study/playbooks'
import { checkDoc, checkOutline, parseSource } from '../main/study/organize'
import { inspectTranscript } from '@shared/checks'
import { mergeParts } from '../main/materials/transcribe'

it('还原 JSON 转义丢失的公式命令', () => { expect(fixTex({ a: ['\frac', '\theta \times', '第一行\n第二行', '\nabla f'] })).toEqual({ a: ['\\frac', '\\theta \\times', '第一行\n第二行', '\\nabla f'] }) })
it('流式文字中隐去候选卡片', () => {
  const b = '```prepatlas-cards\n[{"title":"T","summary_formula":"$\\frac12$","body":"b","edges":[],"links":["prob_1",{"type":"problem","id":"prob_2"}]}]\n```'
  expect(visibleText('你好\n\n``')).toBe('你好\n\n'); expect(visibleText(`你好\n\n${b}`)).toBe('你好'); expect(visibleText('```c\nint')).toBe('```c\nint')
  expect(parseCardBlock(`你好\n${b}`)[0]).toMatchObject({ title: 'T', summary_formula: '$\\frac12$', merge_into: '' }); expect(parseCardBlock('没有')).toEqual([]); expect(parseCardBlock('```prepatlas-cards\n[坏')).toEqual([])
})
it('标签别名合并不会成环', () => { const a: Record<string, string> = { x: 'b' }; mergeAlias(a, 'b', 'c'); expect(a).toEqual({ x: 'c', b: 'c' }); mergeAlias(a, 'c', 'b'); expect(a).toEqual({ x: 'c', b: 'c' }) })
it('提纲必须覆盖每一页', () => {
  const ts = [{ id: 'tr_a', body: '<!-- page:1 -->\na\n<!-- page:2 -->\nb' }]
  expect(checkOutline({ chapters: [{ title: 't', sources: [{ transcript: 'tr_a', pages: [1] }] }], skipped: [] }, ts)).toContain('第 2 页'); expect(checkOutline({ chapters: [{ title: 't', sources: [{ transcript: 'tr_a', pages: [1] }] }], skipped: [{ transcript: 'tr_a', page: 2, reason: '空白' }] }, ts)).toBeNull(); expect(checkOutline({}, ts)).toBeTruthy()
})
it('知识文档检查来源与标识', () => {
  const c = { key: 'c1', title: 't', summary: '', sources: [{ transcriptId: 'tr_a', pages: [1, 2] }] }
  expect(checkDoc('<!-- sec:a; source:tr_a#1-2 -->\n## A\n$x$', c)).toBeNull(); expect(checkDoc('<!-- sec:a; source:tr_a#1 -->\n## A\n', c)).toContain('第 2 页'); expect(checkDoc('<!-- sec:sec_x; source:tr_a#1,2 -->\n## A\n## B', c)).toMatch(/2 个 ## 标题[\s\S]*sec_x/)
  expect(parseSource('tr_a#1,3-5 tr_b')).toEqual([{ transcriptId: 'tr_a', pages: [1, 3, 4, 5] }, { transcriptId: 'tr_b', pages: [] }])
})
it('合并分块并顺延重复题号', () => {
  const m = mergeParts(['# 卷\n## 第1题\na\n## 第2题\nb', '# 卷\n续写\n## 第1题（5分）\nc\n## 第1题答案\nd'], 'homework')
  expect(m.renumbered).toBe(true); expect(m.md).toBe('# 卷\n## 第1题\na\n## 第2题\nb\n\n续写\n## 第3题（5分）\nc\n## 第1题答案\nd\n')
})
it('转写检查列出缺页和重复题号', () => { expect(inspectTranscript('# a\n<!-- page:1 -->\n## 第1题\n## 第1题\n', 'homework', 1, 2).map(i => i.message)).toEqual(['缺少页标记 <!-- page:2 -->，这一页可能漏写', '题号有重复']) })
it('归纳题型只读取选中的题；旧任务没有记录选题时用打过标签或写过想法的题', () => {
  const all = [{ id: 'a', tags: ['x'], myMethod: '' }, { id: 'b', tags: [], myMethod: '想法' }, { id: 'c', tags: [], myMethod: ' ' }] as never[]
  expect(pickedOf(JSON.stringify({ ids: ['c', 'a', '已删除'], tags: ['x'] }), all)).toEqual({ ps: [all[0], all[2]], tags: ['x'] }); expect(pickedOf('all', all)).toEqual({ ps: [all[0], all[1]], tags: [] })
})
