import fs from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const at = (p: string): string => resolve(import.meta.dirname, p)
const alias = { '@shared': at('shared'), '@prompts': at('prompts/index.ts') }

// pdf.js 显示未内嵌的中文字体和部分扫描图片时需要这些文件
const PDFJS = at('node_modules/pdfjs-dist'), DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs']
const pdfAssets = {
  name: 'pdfjs-assets',
  configureServer(s: { middlewares: { use(p: string, f: (q: { url?: string }, r: NodeJS.WritableStream, next: () => void) => void): void } }) {
    s.middlewares.use('/pdfjs', (q, r, next) => { const f = resolve(PDFJS, `.${(q.url ?? '').split('?')[0]}`); if (f.startsWith(PDFJS) && fs.existsSync(f)) fs.createReadStream(f).pipe(r); else next() })
  },
  closeBundle() { for (const d of DIRS) fs.cpSync(resolve(PDFJS, d), resolve(at('out/renderer/pdfjs'), d), { recursive: true }) }
}

export default defineConfig({
  main: { resolve: { alias }, build: { outDir: at('out/main'), externalizeDeps: false, rollupOptions: { input: at('main/index.ts'), external: ['electron', /^node:/] } } },
  preload: { resolve: { alias }, build: { outDir: at('out/preload'), externalizeDeps: false, rollupOptions: { input: at('preload/index.ts'), external: ['electron'], output: { format: 'cjs', entryFileNames: 'index.cjs' } } } },
  renderer: {
    root: at('ui'),
    resolve: { alias },
    plugins: [react(), tailwindcss(), pdfAssets],
    build: { outDir: at('out/renderer'), minify: true, rollupOptions: { input: { index: at('ui/index.html'), worker: at('ui/worker.html') } } }
  }
})
