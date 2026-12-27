import { tx } from '@shared/i18n'
import { cx } from './ui'

export function EngineChoice({ value, onChange }: { value: 'agent' | 'mineru'; onChange(v: 'agent' | 'mineru'): void }) {
  return <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label={tx`转写方式`}>{([['agent', tx`agent 转写`, tx`由本机 agent 逐页阅读，配图自动裁出。适合公式多、版面复杂的资料。`], ['mineru', 'MinerU', tx`上传到 MinerU 识别，再由 agent 整理标题并核对公式。适合页数多的资料。`]] as const).map(([v, t, d]) => <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={cx('rounded-md border p-3 text-left', value === v ? 'border-accent bg-accent-soft' : 'border-line2 hover:bg-panel2')}><span className="block font-medium">{t}</span><span className="mt-0.5 block text-[13px] text-ink2">{d}</span></button>)}</div>
}
