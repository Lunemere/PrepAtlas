// 汇总随软件分发的第三方组件许可证
import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..'), nm = path.join(root, 'node_modules'), seen = new Map()
const SHIPPED = ['@xyflow/react', 'chokidar', 'elkjs', 'fflate', 'katex', 'lucide-react', 'pdfjs-dist', 'react', 'react-dom', 'react-markdown', 'rehype-katex', 'remark-breaks', 'remark-gfm', 'remark-math', 'tailwindcss', 'yaml', 'zod', 'zustand']
const add = (name, from) => {
  let d = from, dir
  while (!dir) { const c = path.join(d, 'node_modules', name); if (fs.existsSync(path.join(c, 'package.json'))) dir = c; else { const up = path.dirname(d); if (up === d) return; d = up } }
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')), key = `${p.name}@${p.version}`
  if (seen.has(key)) return
  const f = fs.readdirSync(dir).filter(x => /^(licen[cs]e|copying|notice)/i.test(x) && fs.statSync(path.join(dir, x)).isFile())
  seen.set(key, `${key}（${typeof p.license === 'string' ? p.license : '见下文'}）\n${f.map(x => fs.readFileSync(path.join(dir, x), 'utf8').trim()).join('\n\n') || '软件包未附许可证全文'}`)
  for (const n of Object.keys(p.dependencies ?? {})) add(n, dir)
}
for (const n of SHIPPED) { if (!fs.existsSync(path.join(nm, n))) throw new Error(`缺少依赖 ${n}`); add(n, root) }
fs.writeFileSync(path.join(root, 'build/THIRD_PARTY_LICENSES.txt'), `PrepAtlas 使用了以下第三方组件。Electron 与 Chromium 的许可证见安装目录中的 LICENSE.electron.txt 和 LICENSES.chromium.html。\n\n${[...seen].sort(([a], [b]) => a.localeCompare(b)).map(x => x[1]).join(`\n\n${'='.repeat(78)}\n\n`)}\n`)
console.log(`${seen.size} 个组件`)
