import { z } from 'zod'
import type { AgentProfile, TaskKind } from '@shared/types'
import { runToEnd } from './index'

/** 模型有时漏写 JSON 里的反斜杠转义，使 \frac、\theta 等变成控制字符；这里还原 */
export function fixTex<T>(v: T): T {
  if (typeof v === 'string') return v.replace(/\f/g, '\\f').replace(/\u0008/g, '\\b').replace(/\v/g, '\\v')
    .replace(/\t(?=(?:heta|ext|imes|au|frac|binom|ilde|riangle|op|o)(?![a-z]))/g, '\\t').replace(/\r(?=(?:ho|ight|m)(?![a-z]))/g, '\\r').replace(/\n(?=(?:eq|abla|u|otin|eg)(?![a-z]))/g, '\\n') as T
  if (Array.isArray(v)) return v.map(fixTex) as T
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fixTex(x)])) as T
  return v
}
export function jsonSchema(schema: z.ZodType): object { const { $schema: _, ...s } = z.toJSONSchema(schema) as Record<string, unknown>; return s }

/** 只读任务：按 Schema 返回结果，软件再用同一份 Schema 检查一次 */
export async function ask<S extends z.ZodType>(kind: TaskKind, dir: string, prompt: string, schema: S, opt: { signal?: AbortSignal; onProgress?: (m: string) => void; check?: (v: z.infer<S>) => string | null; timeoutMs?: number; profile?: AgentProfile; access?: 'none' | 'read' } = {}): Promise<{ value: z.infer<S>; costUsd: number }> {
  let value: z.infer<S> | undefined
  const r = await runToEnd({ kind, workDir: dir, prompt, access: opt.access ?? 'read', outputSchema: jsonSchema(schema), timeoutMs: opt.timeoutMs ?? 10 * 60_000 }, {
    signal: opt.signal, onProgress: opt.onProgress, profile: opt.profile,
    check: x => {
      const p = schema.safeParse(x.output); if (!p.success) return z.prettifyError(p.error).slice(0, 800)
      value = fixTex(p.data) as z.infer<S>; return opt.check?.(value) ?? null
    }
  })
  return { value: value!, costUsd: r.costUsd ?? 0 }
}
