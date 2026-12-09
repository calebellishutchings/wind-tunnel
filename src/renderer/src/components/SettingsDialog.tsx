import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Settings, SlidersHorizontal, X } from 'lucide-react'

export function SettingsDialog({
  title,
  onClose,
  children,
  onLevelChange,
  status,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  onLevelChange: () => void
  status?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [advanced, setAdvanced] = useState(false)
  useEffect(() => {
    const dialog = ref.current!
    const previous = document.activeElement as HTMLElement | null
    dialog.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = overflow
      previous?.focus()
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={`settings-dialog ${advanced ? 'is-advanced' : 'is-basic'}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const box = e.currentTarget.getBoundingClientRect()
        if (
          e.clientX < box.left ||
          e.clientX > box.right ||
          e.clientY < box.top ||
          e.clientY > box.bottom
        )
          onClose()
      }}
    >
      <header>
        <h2>
          <Settings size={19} />
          {title}
          {advanced && <small>Advanced</small>}
        </h2>
        <button aria-label="Close settings" onClick={onClose}>
          <X size={22} />
        </button>
      </header>
      <div className="settings-body" ref={body}>
        {children}
      </div>
      <footer className="settings-footer">
        <div className="settings-footer-leading">
          {status && <span className="settings-status">{status}</span>}
          <button
            className="settings-level-button"
            onClick={() => {
              onLevelChange()
              setAdvanced(!advanced)
              body.current?.scrollTo(0, 0)
            }}
          >
            {advanced ? <ArrowLeft size={15} /> : <SlidersHorizontal size={15} />}
            {advanced ? 'Back to settings' : 'Advanced settings'}
          </button>
        </div>
        <button className="settings-done" onClick={onClose}>
          Done
        </button>
      </footer>
    </dialog>
  )
}
