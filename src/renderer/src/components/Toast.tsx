import { useEffect, useRef } from 'react'
import { Info, X } from 'lucide-react'

export function Toast({
  message,
  warning,
  dismiss,
}: {
  message: string
  warning: boolean
  dismiss: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.showPopover()
  }, [message])
  return (
    <div
      ref={ref}
      popover="manual"
      role={warning ? 'alert' : 'status'}
      className={`console-toast ${warning ? 'warning' : 'success'}`}
    >
      <Info size={20} />
      <span>{message}</span>
      <button aria-label="Dismiss notification" onClick={dismiss}>
        <X size={18} />
      </button>
    </div>
  )
}
