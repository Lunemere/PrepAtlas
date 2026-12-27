// 对照标准答案检查公式和切题。公式经 KaTeX 转成 MathML 结构再比较，忽略空格、\dfrac 等写法差异
import fs from 'node:fs'; import path from 'node:path'; import katex from 'katex'; import { splitProblems } from './split.mjs'
const o = path.join(import.meta.dirname, 'out'), rd = f => fs.readFileSync(path.join(o, f), 'utf8')
const norm = tex => katex.renderToString(tex, { output: 'mathml', strict: 'ignore' })
  .replace(/<annotation[\s\S]*?<\/annotation>/g, '').replace(/<\/?(mrow|mstyle|mspace|mpadded|semantics|math|span|mtext|mi|mn|mo|mtd|mtr|mtable)\b[^>]*>/g, '')
  .replace(/ (?:[a-z-]+)="[^"]*"/g, '').replace(/munder(over)?/g, (_, x) => x ? 'msubsup' : 'msub').replace(/[\s\u2061\u200b\u00a0]/g, '').replace(/−/g, '-').replace(/⋯|…|\.\.\./g, '…').replace(/∣/g, '|')
const plain = s => s.normalize('NFKC').replace(/𝐏|𝝅|𝛑/g, m => ({ '𝐏': 'P' }[m] ?? 'π'))
export const formulas = md => [...md.matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g)].map(m => (m[1] ?? m[2]).trim())
const truth = {
  lecture: ['P(B)>0', 'P(A\\mid B)=\\frac{P(AB)}{P(B)}', 'B_1,\\dots,B_n', 'P(B_i)>0', 'P(A)=\\sum_{i=1}^{n}P(B_i)P(A\\mid B_i)', 'P(B_k\\mid A)=\\frac{P(B_k)P(A\\mid B_k)}{\\sum_{i=1}^{n}P(B_i)P(A\\mid B_i)}', 'n\\ge 0', 'i_0,\\dots,i_{n-1},i,j',
    'P(X_{n+1}=j\\mid X_n=i,X_{n-1}=i_{n-1},\\dots,X_0=i_0)=P(X_{n+1}=j\\mid X_n=i)=p_{ij}', 'P=(p_{ij})', 'p_{ij}\\ge 0', '\\sum_{j}p_{ij}=1', '0.8\\times0.8+0.2\\times0.4=0.72', 'p_{ij}^{(m+n)}=\\sum_{k\\in S}p_{ik}^{(m)}p_{kj}^{(n)}', 'P^{(n)}=P^{n}', '\\pi=(\\pi_i)', '\\pi P=\\pi', '\\sum_{i}\\pi_i=1', '\\pi_i\\ge0', '\\lim_{n\\to\\infty}p_{ij}^{(n)}=\\pi_j'],
  exam: ['f(x)=\\begin{cases}cx^{2},&0<x<2,\\\\0,&\\text{其他}\\end{cases}', 'E(X)', 'P(X>1)', '\\{X_n,n\\ge0\\}', 'S=\\{1,2,3\\}', 'P=\\begin{pmatrix}\\frac12&\\frac12&0\\\\\\frac14&\\frac12&\\frac14\\\\0&\\frac12&\\frac12\\end{pmatrix}', 'P(X_2=3\\mid X_0=1)', '\\lim_{n\\to\\infty}p_{ij}^{(n)}'],
  homework3: ['P(X=k)=\\frac{λ^k}{k!}e^{-λ}', 'k=0,1,2,…', 'P(晴→晴)=0.8,P(雨→晴)=0.4', 'p_{晴晴}^{(2)}'],
  homework3_answer: ['p_{晴晴}^{(2)}=0.8×0.8+0.2×0.4=0.72', 'π_{晴}=\\frac{2}{3}', 'π_{雨}=\\frac{1}{3}', 'E(X)=\\sum_{k=1}^{∞}k\\frac{λ^k}{k!}e^{-λ}=λe^{-λ}\\sum_{k=1}^{∞}\\frac{λ^{k-1}}{(k-1)!}=λe^{-λ}e^{λ}=λ'] }
const src = { 'agent': { lecture: 'lecture/lecture.md', exam: 'exam/exam_2023_scan.md', homework3: 'homework/homework3.md', homework3_answer: 'homework/homework3_answer.md' },
  'MinerU': { lecture: 'mineru/lecture/full.md', exam: 'mineru/exam_2023_scan/full.md', homework3: 'mineru/homework3/full.md', homework3_answer: 'mineru/homework3_answer/full.md' } }
const canon = t => plain(norm(t)).replace(/[{}]/g, '')
for (const [ch, fs_] of Object.entries(src)) for (const [k, f] of Object.entries(fs_)) {
  const bad = [], all = []; for (const x of formulas(rd(f))) try { all.push(canon(x)) } catch (e) { bad.push(x) }
  const hay = all.join('¦'), miss = truth[k].filter(t => !hay.includes(canon(t)))
  console.log(`${ch.padEnd(7)}${k.padEnd(17)} 公式 ${truth[k].length - miss.length}/${truth[k].length}  KaTeX 无法解析 ${bad.length}`, miss.length ? '\n    需人工看: ' + miss.join('  |  ') : '')
}
const want = { exam: [[1, 15, [1], 2], [2, 20, [1], 2], [3, 25, [1, 2], 3]], homework3: [[1, null, [], 0], [2, null, [], 0], [3, null, [], 2]], homework3_answer: [[3, null, [], 2], [1, null, [], 0]] }
for (const [ch, g] of [['agent', { ...src.agent }], ['MinerU+标题', { exam: 'normalize/exam_2023_scan.md', homework3: 'normalize/homework3.md', homework3_answer: 'normalize/homework3_answer.md' }]])
  for (const k of Object.keys(want)) { const got = splitProblems(rd(g[k])).map(p => [p.no, p.score, p.pages, p.subs.length]); console.log('切题', ch, k, JSON.stringify(got) === JSON.stringify(want[k]) ? '正确' : '不符 ' + JSON.stringify(got)) }
