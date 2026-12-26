import { useEffect, useState } from 'react'

/** In-app confirmation dialog, used instead of the browser's confirm() box. */
export type ConfirmOptions = {
  title: string
  body?: string
  confirmLabel: string
  cancelLabel: string
  danger?: boolean
  /** An optional third button, between cancel and confirm. */
  altLabel?: string
}

type Choice = 'confirm' | 'alt' | null
type Pending = ConfirmOptions & { resolve: (c: Choice) => void }
let show: ((p: Pending) => void) | null = null

/** Ask a yes/no question. Resolves true if the person picks the confirm button. */
export function ask(opts: ConfirmOptions): Promise<boolean> {
  return choose(opts).then((c) => c === 'confirm')
}

/** Like ask(), with a third button (altLabel). Resolves 'confirm', 'alt', or null for cancel. */
export function choose(opts: ConfirmOptions): Promise<Choice> {
  return new Promise((resolve) => {
    if (show) show({ ...opts, resolve })
    else resolve(null)
  })
}

export function ConfirmHost() {
  const [p, setP] = useState<Pending | null>(null)
  useEffect(() => {
    show = setP
    return () => { show = null }
  }, [])
  useEffect(() => {
    if (!p) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // eslint-disable-line react-hooks/exhaustive-deps

  if (!p) return null
  function close(c: Choice) {
    p!.resolve(c)
    setP(null)
  }
  return (
    <div className="modal-backdrop" onClick={() => close(null)}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="modal-title">{p.title}</h2>
        {p.body && <p className="muted">{p.body}</p>}
        <div className={'modal-actions' + (p.altLabel ? ' three' : '')}>
          <button autoFocus onClick={() => close(null)}>{p.cancelLabel}</button>
          {p.altLabel && <button onClick={() => close('alt')}>{p.altLabel}</button>}
          <button className={p.danger ? 'danger-btn' : 'primary'} onClick={() => close('confirm')}>{p.confirmLabel}</button>
        </div>
      </div>
    </div>
  )
}
