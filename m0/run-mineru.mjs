// 用法: node run-mineru.mjs <文件...>   上传到 MinerU 精准解析 API，结果解压到 out/mineru/
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os'; import { execFileSync } from 'node:child_process'
const token = fs.readFileSync(path.join(os.homedir(), '.config/prepatlas/mineru_token'), 'utf8').trim()
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, API = 'https://mineru.net/api/v4'
const files = process.argv.slice(2), out = path.join(import.meta.dirname, 'out/mineru'), t0 = Date.now(); fs.mkdirSync(out, { recursive: true })
const call = async (u, o) => { const r = await fetch(u, { headers: H, ...o }); const j = await r.json().catch(() => ({})); if (!r.ok || j.code !== 0) throw new Error(`HTTP ${r.status} code=${j.code} ${j.msg}`); return j.data }
const b = await call(`${API}/file-urls/batch`, { method: 'POST', body: JSON.stringify({ model_version: 'vlm', files: files.map(f => ({ name: path.basename(f), ...(f.includes('scan') && { is_ocr: true }) })) }) })
await Promise.all(files.map(async (f, i) => { const r = await fetch(b.file_urls[i], { method: 'PUT', body: fs.readFileSync(f) }); if (!r.ok) throw new Error(`上传失败 ${f} ${r.status}`) }))
for (;;) {
  if (Date.now() - t0 > 9 * 60_000) throw new Error('等待超时')
  await new Promise(r => setTimeout(r, 4000))
  const rs = (await call(`${API}/extract-results/batch/${b.batch_id}`)).extract_result
  if (rs.length < files.length || !rs.every(r => ['done', 'failed'].includes(r.state))) continue
  for (const r of rs) { console.log(r.file_name, r.state, r.err_msg ?? ''); if (r.state !== 'done') continue
    const d = path.join(out, path.parse(r.file_name).name); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); const z = path.join(d, 'r.zip')
    fs.writeFileSync(z, Buffer.from(await (await fetch(r.full_zip_url)).arrayBuffer())); execFileSync('unzip', ['-qo', z, '-d', d]); fs.rmSync(z) }
  break
}
console.log('用时', Math.round((Date.now() - t0) / 1000), '秒')
