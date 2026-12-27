import path from 'node:path'
import { tx } from '@shared/i18n'
import { joinStem, splitProblems } from '@shared/markdown'
import type { CapturedProblem, Engine, Problem } from '@shared/types'
import { getSettings } from '../core/settings'
import { changed, vault } from '../core/state'
import { now, sha } from '../core/util'
import { transcribePart } from '../materials/transcribe'
import { inTmp } from './context'
import { createProblem, findDuplicate, toVaultImages } from './problems'
import { startSolve } from './solve'

/** 识别截图里的题目 */
export async function capture(subjectId: string, png: Uint8Array | null, engine: Engine, onProgress: (m: string) => void): Promise<CapturedProblem[]> {
  const v = vault(); if (!png) return []
  const rel = v.writeBinary(subjectId, `00_raw/captures/${now().slice(0, 10)}_${sha(png).slice(0, 10)}.png`, png)
  return inTmp(async dir => {
    const part = await transcribePart({ file: path.join(v.dir(subjectId), rel), partition: 'homework', from: 0, to: 0, engine, subjectId, mineruDir: path.join(dir, 'mineru'), verify: false }, { dir, signal: new AbortController().signal, progress: onProgress, cost: () => {} })
    return splitProblems(part.md).map(p => ({ stem: p.stem, subs: p.subs, solution: p.answer, capture: rel, duplicateOf: findDuplicate(subjectId, joinStem(p.stem, p.subs)) }))
  })
}
export function addProblem(subjectId: string, c: CapturedProblem): Problem {
  const stem = toVaultImages(joinStem(c.stem, c.subs)), solution = toVaultImages(c.solution); if (!stem.trim()) throw new Error(tx`题干不能为空`)
  const p = vault().changeset(tx`新增题目`, () => createProblem(subjectId, { stem, solution, solutionSource: solution.trim() ? 'raw_paired' : 'none', source: c.capture ? { kind: 'clipboard', capture: c.capture } : { kind: 'manual' } }))
  changed(subjectId); if (getSettings().autoSolve) startSolve(subjectId, [p.id]); return p
}
