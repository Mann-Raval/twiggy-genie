import { useRef, type ComponentProps } from 'react'

type DialogProps = Omit<ComponentProps<'dialog'>, 'onClick' | 'onPointerDown' | 'onPointerCancel' | 'onCancel'> & {
  dismissDisabled?: boolean
}

function outside(dialog: HTMLDialogElement, x: number, y: number) {
  const bounds = dialog.getBoundingClientRect()
  return x < bounds.left || x >= bounds.right || y < bounds.top || y >= bounds.bottom
}

export function Dialog({ dismissDisabled, onClose, ...props }: DialogProps) {
  const pressedBackdrop = useRef(false)

  return <dialog {...props}
    onPointerDown={event => {
      pressedBackdrop.current = event.target === event.currentTarget && event.isPrimary && event.button === 0 &&
        outside(event.currentTarget, event.clientX, event.clientY)
    }}
    onPointerCancel={() => { pressedBackdrop.current = false }}
    onClick={event => {
      const pressedOutside = pressedBackdrop.current
      pressedBackdrop.current = false
      if (pressedOutside && !dismissDisabled && event.target === event.currentTarget &&
          outside(event.currentTarget, event.clientX, event.clientY)) event.currentTarget.close()
    }}
    onCancel={event => {
      if (dismissDisabled && event.target === event.currentTarget) event.preventDefault()
    }}
    onClose={event => {
      if (event.target !== event.currentTarget) return
      pressedBackdrop.current = false
      onClose?.(event)
    }}
  />
}
