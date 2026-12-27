import { BookOpen, Compass, Layers, ListChecks, type LucideIcon } from 'lucide-react'
import { cx } from './ui'

/** 与 build/icon-small.svg 相同的图案：折叠的地图上有点和边 */
export const Logo = ({ size = 22 }: { size?: number }) => <svg viewBox="0 0 1024 1024" width={size} height={size} aria-hidden className="shrink-0"><mask id="logo-map"><path d="M70 254L355 126L669 254L954 126L954 770L669 898L355 770L70 898Z" fill="#fff" stroke="#fff" strokeWidth="60" strokeLinejoin="round" /></mask><g mask="url(#logo-map)"><path fill="#3274e6" d="M0 0H1024V1024H0Z" /><path fill="#1f58c9" d="M0 0H669V1024H0Z" /><path fill="#4386f2" d="M0 0H355V1024H0Z" /></g><path d="M214 672 506 372M506 372 806 640" fill="none" stroke="#fff" strokeWidth="78" strokeLinecap="round" /><g fill="#fff"><circle cx="214" cy="672" r="94" /><circle cx="506" cy="372" r="106" /><circle cx="806" cy="640" r="94" /></g></svg>

/** 四类内容的图标与颜色，全软件统一 */
export type Entity = 'doc' | 'problem' | 'card' | 'play'
const LOOK: Record<Entity, { icon: LucideIcon; ink: string; soft: string }> = { doc: { icon: BookOpen, ink: 'text-doc', soft: 'bg-doc-soft' }, problem: { icon: ListChecks, ink: 'text-accent', soft: 'bg-accent-soft' }, card: { icon: Layers, ink: 'text-card', soft: 'bg-card-soft' }, play: { icon: Compass, ink: 'text-play', soft: 'bg-play-soft' } }
export function EntityIcon({ of, size = 15, tile, className }: { of: Entity; size?: number; tile?: boolean; className?: string }) { const l = LOOK[of], I = l.icon; return tile ? <span className={cx('inline-flex size-8 shrink-0 items-center justify-center rounded-md', l.soft, l.ink, className)}><I size={size} /></span> : <I size={size} className={cx('shrink-0', l.ink, className)} /> }
/** 浮在底板上的纸面 */
export const SHEET = 'overflow-hidden rounded-xl border border-line bg-panel shadow-sheet'
