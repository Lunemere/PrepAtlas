// 切题并按题号配对答案，输出 out/problems.json
import fs from 'node:fs'; import path from 'node:path'; import { splitProblems } from './split.mjs'
const o = path.join(import.meta.dirname, 'out'), rd = f => fs.readFileSync(path.join(o, f), 'utf8')
export function build(exam, hw, ans) {
  const A = new Map(splitProblems(ans).map(p => [p.no, p])), list = []
  for (const p of splitProblems(exam)) list.push({ key: `exam2023-${p.no}`, ...p, answer: null })
  for (const p of splitProblems(hw)) { const a = A.get(p.no); list.push({ key: `hw3-${p.no}`, ...p, answer: a ? { stem: a.stem, subs: a.subs } : null }) }
  return list
}
if (process.argv[1] === import.meta.filename) {
  const l = build(rd('exam/exam_2023_scan.md'), rd('homework/homework3.md'), rd('homework/homework3_answer.md'))
  fs.writeFileSync(path.join(o, 'problems.json'), JSON.stringify(l, null, 2))
  for (const p of l) console.log(p.key, '分值', p.score, '页', p.pages.join(), '小问', p.subs.length, '答案', p.answer ? '有' : '无')
}
