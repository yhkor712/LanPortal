import { useCallback, useEffect, useRef, useState } from 'react'
import type { Peer } from '../state/store'
import ToastBubble, { type ToastKind } from './ToastBubble'
import './ball.css'

const DRAG_THRESHOLD = 6

type DockSide = 'left' | 'right'

export type BallToast = {
  id: string
  text: string
  kind: ToastKind
  filePath?: string
  peerUserId?: string
  leaving?: boolean
}

type Props = {
  status: string
  toasts: BallToast[]
  peers: Peer[]
  selfId: string
  docked: DockSide
  onClick: () => void
  onSendFiles: (paths: string[], toDeviceId: string) => Promise<void>
  onCloseToast: (id: string) => void
  onNotify: (msg: string) => void
  onPickerChange: (open: boolean) => void
  onDragLock?: (locked: boolean) => void
}

export default function Ball({
  status,
  toasts,
  peers,
  selfId,
  docked,
  onClick,
  onSendFiles,
  onCloseToast,
  onNotify,
  onPickerChange,
  onDragLock,
}: Props) {
  const [dragging, setDragging] = useState(false)
  const [fileDragOver, setFileDragOver] = useState(false)
  const [pickPaths, setPickPaths] = useState<string[] | null>(null)
  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
  })
  const hitRef = useRef(false)

  const others = peers.filter((p) => p.deviceId !== selfId)
  // Orange strictly tracks a draggable file card — once it leaves, the pill calms.
  const hasFiles = toasts.some((t) => t.kind === 'file' && !t.leaving)
  const hasOverlay = toasts.length > 0 || !!pickPaths

  useEffect(() => {
    onPickerChange(!!pickPaths)
  }, [pickPaths, onPickerChange])

  const setPassthrough = useCallback(
    (on: boolean) => {
      if (!hasOverlay) return
      void window.lanportal.setBallMousePassthrough(on)
    },
    [hasOverlay],
  )

  const resolveDropPaths = useCallback(async (files: File[]) => {
    return window.lanportal.pathsFromDrop(files)
  }, [])

  const handleIncomingPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) {
        onNotify('无法读取拖入的文件')
        return
      }
      const preview = await window.lanportal.expandPaths(paths)
      if (!preview.length) {
        onNotify('没有可发送的文件（空文件夹？）')
        return
      }
      if (status !== 'connected') {
        onNotify('未连接服务器，无法发送')
        return
      }
      if (!others.length) {
        onNotify('没有其他在线用户')
        return
      }
      if (others.length === 1) {
        try {
          await onSendFiles(paths, others[0].deviceId)
          onNotify(`已发送 ${preview.length} 个文件给 ${others[0].displayName}`)
        } catch (err) {
          onNotify(String(err))
        }
        return
      }
      setPickPaths(paths)
    },
    [others, onNotify, onSendFiles, status],
  )

  const onBallMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0 || fileDragOver) return
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.screenX,
        startY: e.screenY,
        lastX: e.screenX,
        lastY: e.screenY,
      }
    },
    [fileDragOver],
  )

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragRef.current.active) return
      const totalDx = e.screenX - dragRef.current.startX
      const totalDy = e.screenY - dragRef.current.startY
      if (!dragRef.current.moved && Math.hypot(totalDx, totalDy) > DRAG_THRESHOLD) {
        dragRef.current.moved = true
        setDragging(true)
      }
      if (!dragRef.current.moved) return
      const dx = e.screenX - dragRef.current.lastX
      const dy = e.screenY - dragRef.current.lastY
      dragRef.current.lastX = e.screenX
      dragRef.current.lastY = e.screenY
      void window.lanportal.moveBallBy(dx, dy)
    }

    const onUp = (e: MouseEvent) => {
      if (!dragRef.current.active) return
      const wasMoved = dragRef.current.moved
      dragRef.current.active = false
      dragRef.current.moved = false
      setDragging(false)
      if (wasMoved) {
        void window.lanportal.snapBallToEdge()
      } else if (e.button === 0) {
        onClick()
      }
    }

    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [onClick])

  const onHitEnter = useCallback(() => {
    hitRef.current = true
    setPassthrough(false)
  }, [setPassthrough])

  const onHitLeave = useCallback(
    (e: React.MouseEvent) => {
      const next = e.relatedTarget as Node | null
      if (next && (e.currentTarget as HTMLElement).contains(next)) return
      hitRef.current = false
      setPassthrough(true)
    },
    [setPassthrough],
  )

  useEffect(() => {
    if (!hasOverlay) {
      void window.lanportal.setBallMousePassthrough(false)
      return
    }
    if (!hitRef.current) setPassthrough(true)
  }, [hasOverlay, setPassthrough])

  return (
    <div
      className={`ball-root docked docked-${docked} ${fileDragOver ? 'file-over' : ''} ${hasOverlay ? 'has-overlay' : ''}`}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) setFileDragOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setFileDragOver(false)
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        setFileDragOver(false)
        void resolveDropPaths(Array.from(e.dataTransfer.files)).then(handleIncomingPaths)
      }}
    >
      <div
        className={`pill ${status} ${hasFiles ? 'has-file' : ''} ${dragging ? 'dragging' : ''} ${fileDragOver ? 'drop-ready' : ''}`}
        title={hasFiles ? '已收到文件' : '点击展开 · 拖入发送'}
        onMouseDown={onBallMouseDown}
        onMouseEnter={onHitEnter}
        onMouseLeave={onHitLeave}
      >
        <span className="pill-core" aria-hidden />
        {hasFiles && <span className="pill-drop" aria-hidden />}
        {fileDragOver ? <span className="pill-plus" aria-hidden /> : <span className="pill-bar" aria-hidden />}
      </div>

      <div className="ball-side" onMouseEnter={onHitEnter} onMouseLeave={onHitLeave}>
        {pickPaths && (
          <div className="ball-picker">
            <div className="ball-picker-title">发送给</div>
            {pickPaths.slice(0, 3).map((p) => (
              <div key={p} className="ball-picker-file">
                {p.split(/[/\\]/).pop()}
              </div>
            ))}
            {pickPaths.length > 3 && (
              <div className="ball-picker-file">+{pickPaths.length - 3} 个文件</div>
            )}
            <div className="ball-picker-list">
              {others.map((p) => (
                <button
                  key={p.deviceId}
                  className="ball-picker-peer"
                  onClick={() => {
                    void onSendFiles(pickPaths, p.deviceId)
                      .then(() => onNotify(`已发送给 ${p.displayName}`))
                      .catch((err) => onNotify(String(err)))
                      .finally(() => setPickPaths(null))
                  }}
                >
                  {p.displayName}
                </button>
              ))}
            </div>
            <button className="ghost ball-picker-cancel" onClick={() => setPickPaths(null)}>
              取消
            </button>
          </div>
        )}

        {!pickPaths &&
          toasts.map((t) => (
            <ToastBubble
              key={t.id}
              text={t.text}
              kind={t.kind}
              filePath={t.filePath}
              leaving={t.leaving}
              onCopy={async () => {
                await window.lanportal.writeClipboard(t.text)
                onCloseToast(t.id)
              }}
              onClose={() => onCloseToast(t.id)}
              onOpenPanel={t.kind === 'file' ? onClick : undefined}
              onDragStart={() => onDragLock?.(true)}
              onDragEnd={(ok) => {
                onDragLock?.(false)
                if (ok) onCloseToast(t.id)
              }}
            />
          ))}
      </div>
    </div>
  )
}
