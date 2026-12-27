import { tx } from '@shared/i18n'
import { EntityIcon } from './brand'

export const CardChip = ({ title, onClick, onRemove }: { title: string; onClick(): void; onRemove?(): void }) => <span className="inline-flex items-center rounded-md bg-card-soft text-card"><button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 hover:underline"><EntityIcon of="card" size={13} />{title}</button>{onRemove && <button type="button" aria-label={tx`解除与 ${title} 的关联`} className="pr-2 opacity-70 hover:opacity-100" onClick={onRemove}>×</button>}</span>
