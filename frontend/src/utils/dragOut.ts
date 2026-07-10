import { useEffect, useRef } from 'react'

/** Bind native mousedown → Electron startDrag (must run synchronously on press). */
export function useDragOutRef(filePaths: string | string[] | null | undefined) {
  const ref = useRef<HTMLDivElement>(null)
  const paths = !filePaths ? [] : Array.isArray(filePaths) ? filePaths : [filePaths]
  const key = paths.join('|')

  useEffect(() => {
    const el = ref.current
    if (!el || !paths.length) return

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return
      e.preventDefault()
      window.lanportal.startDrag(paths.length === 1 ? paths[0] : paths)
    }

    el.addEventListener('mousedown', onMouseDown)
    return () => el.removeEventListener('mousedown', onMouseDown)
  }, [key])

  return ref
}
