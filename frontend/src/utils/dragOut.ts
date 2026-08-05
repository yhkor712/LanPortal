import { useEffect, useRef } from 'react'

type Options = {
  onDragStart?: () => void
  onDragEnd?: (ok: boolean) => void
}

/**
 * Native file drag-out. Must stay fully synchronous through startDrag.
 * Callers should freeze overlay/UI until onDragEnd.
 */
export function useDragOutRef(
  filePaths: string | string[] | null | undefined,
  onDragEndOrOpts?: ((ok: boolean) => void) | Options,
) {
  const ref = useRef<HTMLDivElement>(null)
  const paths = !filePaths ? [] : Array.isArray(filePaths) ? filePaths : [filePaths]
  const key = paths.join('|')

  const opts: Options =
    typeof onDragEndOrOpts === 'function' ? { onDragEnd: onDragEndOrOpts } : onDragEndOrOpts || {}
  const optsRef = useRef(opts)
  optsRef.current = opts

  useEffect(() => {
    const el = ref.current
    if (!el || !paths.length) return

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      // Keep the gesture; do not let parent pill handlers steal it.
      e.preventDefault()
      e.stopPropagation()
      optsRef.current.onDragStart?.()
      try {
        window.lanportal.prepareFileDrag()
        const ok = window.lanportal.startDrag(paths.length === 1 ? paths[0] : paths)
        optsRef.current.onDragEnd?.(ok)
      } catch {
        optsRef.current.onDragEnd?.(false)
      }
    }

    el.addEventListener('mousedown', onMouseDown)
    return () => el.removeEventListener('mousedown', onMouseDown)
  }, [key])

  return ref
}
