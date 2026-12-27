import { Check, ChevronDown, Loader2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react'
import { getLang, tx } from '@shared/i18n'
import { Markdown } from './Markdown'

export const cx = (...a: (string | false | null | undefined)[]): string => a.filter(Boolean).join(' ')
type Kind = 'primary' | 'plain' | 'ghost' | 'danger'
const KIND: Record<Kind, string> = { primary: 'bg-accent text-accent-ink shadow-lift hover:brightness-112', plain: 'bg-panel border border-line2/80 shadow-lift hover:border-line2 hover:bg-panel2', ghost: 'text-ink2 hover:bg-ink/6 hover:text-ink', danger: 'bg-red text-panel shadow-lift hover:brightness-110' }
export function Button({ kind = 'plain', small, busy, className, children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; small?: boolean; busy?: boolean }) {
  return <button type="button" {...p} disabled={disabled || busy} aria-busy={busy || undefined} className={cx('inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,filter] disabled:opacity-50 disabled:shadow-none', small ? 'h-7 px-2.5 text-[13px]' : 'h-8 px-3.5', KIND[kind], className)}>{busy && <Loader2 size={14} className="animate-spin" />}{children}</button>
}
export function IconButton({ label, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" {...p} aria-label={label} title={label} className={cx('inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink2 transition-colors hover:bg-ink/7 hover:text-ink disabled:opacity-40', className)}>{children}</button>
}
const FIELD = 'w-full rounded-md border border-line2/80 bg-panel px-2.5 transition-[border-color,box-shadow] placeholder:text-ink3 hover:border-line2 focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/18 disabled:opacity-60'
export const Input = ({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(FIELD, 'h-8', className)} />
export const Textarea = ({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) => <textarea {...p} className={cx(FIELD, 'py-1.5 leading-relaxed', className)} />
export function Select<T extends string>({ value, onChange, options, className, label, disabled, bare }: { value: T; onChange(v: NoInfer<T>): void; options: { value: T; label: string }[]; className?: string; label?: string; disabled?: boolean; bare?: boolean }) {
  return <span className={cx('relative inline-block', className)}><select aria-label={label} disabled={disabled} value={value} onChange={e => onChange(e.target.value as T)} className={cx(bare ? 'w-full truncate rounded-md bg-transparent px-2 font-semibold transition-colors hover:bg-ink/6' : FIELD, 'h-8 appearance-none pr-7')}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select><ChevronDown size={14} className="pointer-events-none absolute top-2.5 right-2 text-ink3" /></span>
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) { return <label className="block"><span className="mb-1 block font-medium">{label}</span>{children}{hint && <span className="mt-1 block text-[13px] text-ink2">{hint}</span>}</label> }
export function Checkbox({ checked, onChange, children, disabled, wide }: { checked: boolean; onChange(v: boolean): void; children: ReactNode; disabled?: boolean; wide?: boolean }) {
  return <label className={cx('flex items-start gap-2', disabled ? 'opacity-50' : 'cursor-pointer')}><span className="relative mt-0.5 inline-flex size-4 shrink-0"><input type="checkbox" className="peer size-4 cursor-pointer appearance-none rounded border border-line2 bg-panel checked:border-accent checked:bg-accent" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /><Check size={12} strokeWidth={3} className="pointer-events-none absolute top-0.5 left-0.5 hidden text-accent-ink peer-checked:block" /></span><span className={cx('min-w-0', wide && 'flex-1')}>{children}</span></label>
}
export type Tone = 'plain' | 'accent' | 'amber' | 'red'
export function Badge({ tone = 'plain', children, title }: { tone?: Tone; children: ReactNode; title?: string }) { return <span title={title} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', { plain: 'bg-panel2 text-ink2 ring-1 ring-line ring-inset', accent: 'bg-accent-soft text-accent-text', amber: 'bg-amber-soft text-amber', red: 'bg-red-soft text-red' }[tone])}>{children}</span> }
export function Notice({ tone = 'plain', children, action }: { tone?: Tone; children: ReactNode; action?: ReactNode }) { return <div className={cx('flex items-start gap-3 rounded-lg px-3.5 py-2.5', { plain: 'bg-panel2 text-ink2', accent: 'bg-accent-soft text-accent-text', amber: 'bg-amber-soft text-amber', red: 'bg-red-soft text-red' }[tone])}><div className="min-w-0 flex-1 whitespace-pre-wrap">{children}</div>{action}</div> }
export function Empty({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) { return <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-16 text-center">{icon && <div className="mb-4">{icon}</div>}<p className="text-base font-semibold">{title}</p>{children && <div className="mt-1.5 text-ink2">{children}</div>}{action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}</div> }

export function Dialog({ title, onClose, children, footer, width = 560, dismissable = true }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; width?: number; dismissable?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return <dialog ref={ref} aria-labelledby={id} onCancel={e => { if (e.target !== ref.current) return; e.preventDefault(); if (dismissable) onClose() }} style={{ width }} className="m-auto max-h-[88vh] max-w-[94vw] rounded-xl border border-line bg-panel p-0 shadow-pop open:flex open:flex-col">
    <header className="flex items-center gap-3 pt-3.5 pr-3 pb-2 pl-6"><h2 id={id} className="flex-1 truncate text-[17px] font-semibold">{title}</h2>{dismissable && <IconButton label={tx`关闭`} onClick={onClose}><X size={16} /></IconButton>}</header>
    <div className="scroll min-h-0 flex-1 px-6 pt-2 pb-5">{children}</div>
    {footer && <footer className="flex items-center justify-end gap-2 border-t border-line bg-panel2 px-6 py-3">{footer}</footer>}
  </dialog>
}
/** 左侧编辑，右侧实时预览 */
export function Editor({ value, onChange, rows = 10, label, placeholder, split = true, autoFocus }: { value: string; onChange(v: string): void; rows?: number; label: string; placeholder?: string; split?: boolean; autoFocus?: boolean }) {
  return <div className={cx('grid gap-3', split && 'grid-cols-2')}><Textarea aria-label={label} autoFocus={autoFocus} rows={rows} value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} className="scroll font-mono text-[13px]" /><div className="scroll rounded-md bg-panel2 px-3 py-2" style={{ maxHeight: `${rows * 1.7 + 1}em` }}>{value.trim() ? <Markdown small>{value}</Markdown> : <span className="text-ink3">{tx`预览`}</span>}</div></div>
}
export function Tabs<T extends string>({ value, onChange, items, label }: { value: T; onChange(v: NoInfer<T>): void; items: { value: NoInfer<T>; label: ReactNode }[]; label: string }) { return <div role="tablist" aria-label={label} className="inline-flex shrink-0 gap-0.5 rounded-[10px] bg-ink/6 p-0.5">{items.map(i => <button key={i.value} type="button" role="tab" aria-selected={value === i.value} onClick={() => onChange(i.value)} className={cx('inline-flex h-7 items-center gap-1.5 rounded-md px-3 font-medium whitespace-nowrap transition-colors', value === i.value ? 'bg-raised text-ink shadow-lift' : 'text-ink2 hover:text-ink')}>{i.label}</button>)}</div> }
/** 异步按钮：执行期间禁用并显示转圈 */
export function Act({ run, children, busy, ...p }: Omit<Parameters<typeof Button>[0], 'onClick'> & { run(): Promise<unknown> }) { const [b, set] = useState(false), alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false } }, []); return <Button {...p} busy={b || busy} onClick={() => { set(true); void run().finally(() => alive.current && set(false)) }}>{children}</Button> }
export const time = (iso: string): string => new Date(iso).toLocaleString(getLang() === 'en' ? 'en-US' : 'zh-CN', { month: getLang() === 'en' ? 'short' : 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
