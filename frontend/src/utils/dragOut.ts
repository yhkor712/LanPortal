import { useEffect, useRef } from 'react'

/** Bind native mousedown → Electron startDrag (must run synchronously on press). */
export function useDragOutRef(filePath: string | null | undefined) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el || !filePath) return

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      window.lanportal.startDrag(filePath)
    }

    el.addEventListener('mousedown', onMouseDown)
    return () => el.removeEventListener('mousedown', onMouseDown)
  }, [filePath])

  return ref
}
