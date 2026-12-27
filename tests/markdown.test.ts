import { describe, expect, it } from 'vitest'
import { badFormulas, HeadingError, pageNumbers, pageText, pairAnswer, parseSections, similarity, splitProblems } from '@shared/markdown'

const EXAM = `# 试卷
<!-- page:1 -->
## 第1题（10分）
题干 $x^2$
### (1)
小问一
### (2)
小问二
## 第2题（15 分）[二-1]
跨页题干
<!-- page:2 -->
接着写
<!-- page:3 -->
## 第3题
没有分值
`
describe('切题', () => {
  it('下一部分的分组标题不算进前一题', () => {
    const ps = splitProblems('<!-- page:1 -->\n一、选择题（每小题4分）\n## 第1题（4分）[一-1]\n题一\nD. 四\n\n<!-- page:2 -->\n二、填空题（本题满分32分，每小题4分）\n把答案写在横线上。\n\n## 第2题（4分）[二-1]\n题二\n### (1)\n小问\n**三、计算题**\n## 第3题（8分）\n三、计算下面的积分')
    expect(ps.map(p => [p.stem, p.pages, p.subs.map(s => s.text)])).toEqual([['题一\nD. 四', [1], []], ['题二', [2], ['小问']], ['三、计算下面的积分', [2], []]])
  })
  it('识别分值、小问、原题号与跨页页码', () => {
    const p = splitProblems(EXAM)
    expect(p.map(x => [x.no, x.score, x.label, x.pages])).toEqual([[1, 10, undefined, [1]], [2, 15, '二-1', [1, 2]], [3, null, undefined, [3]]])
    expect(p[0]!.subs).toEqual([{ no: 1, text: '小问一' }, { no: 2, text: '小问二' }]); expect(p[1]!.stem).toBe('跨页题干\n接着写')
  })
  it('约定之外的标题直接报错', () => { expect(() => splitProblems('## 一、选择题\n')).toThrow(HeadingError); expect(() => splitProblems('## 第1题\n### 提示\n')).toThrow(HeadingError) })
  it('代码块里的 # 不当作标题', () => { expect(splitProblems('## 第1题\n```c\n## 第9题\n```\n')).toHaveLength(1) })
  it('读取同一文件里紧跟或集中在后面的答案', () => {
    expect(splitProblems('## 第1题\n题\n### 解答\n答一\n## 第2题\n题二\n')[0]!.answer).toBe('答一')
    expect(splitProblems('## 第1题\n题\n## 第2题\n题二\n## 第2题答案\n答二\n### (1)\n细节')[1]!.answer).toBe('答二\n\n**(1)** 细节')
  })
  it('答案卷按原题号优先配对', () => {
    const q = splitProblems('## 第4题[二-1]\n题'), a = splitProblems('## 第4题[一-4]\n错\n## 第5题[二、1]\n对')
    expect(pairAnswer(q[0]!, a)).toBe('对'); expect(pairAnswer(splitProblems('## 第9题\n题')[0]!, a)).toBe('')
  })
})
it('页标记与按页取文', () => { expect(pageNumbers(EXAM)).toEqual([1, 2, 3]); expect(pageText(EXAM, 2)).toBe('接着写') })
it('找出无法解析的公式', () => { expect(badFormulas('好 $\\frac{1}{2}$ 坏 $\\frac{1}{$ 价格 \\$5')).toHaveLength(1) })
it('读取小节标记', () => {
  const s = parseSections('<!-- sec:a-b; source:tr_a#1,2 tr_b; from:sec_1 -->\n## 标题\n文\n\n<!-- sec:c -->\n\n## 二\n')
  expect(s.map(x => [x.id, x.title, x.attrs.source, x.attrs.from])).toEqual([['a-b', '标题', 'tr_a#1,2 tr_b', 'sec_1'], ['c', '二', undefined, undefined]])
})
it('相似度', () => { expect(similarity('设 X 服从泊松分布，求 E(X)。', '设X服从泊松分布, 求E(X)')).toBeGreaterThan(.95); expect(similarity('求极限', '证明矩阵可逆')).toBeLessThan(.2) })
