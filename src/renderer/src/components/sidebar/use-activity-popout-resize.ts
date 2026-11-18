import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent
} from 'react'
import {
  loadActivityPopoutSize,
  resizeActivityPopout,
  saveActivityPopoutSize,
  type ActivityPopoutSize
} from './activity-popout-size'

export const ACTIVITY_POPOUT_COLLISION_PADDING = 8

type ResizeSession = {
  handle: HTMLButtonElement
  pointerId: number
  x: number
  y: number
  visible: ActivityPopoutSize
}

const KEYBOARD_DIRECTIONS: ReadonlyMap<string, ActivityPopoutSize> = new Map([
  ['ArrowLeft', { width: -1, height: 0 }],
  ['ArrowRight', { width: 1, height: 0 }],
  ['ArrowUp', { width: 0, height: -1 }],
  ['ArrowDown', { width: 0, height: 1 }]
])

function visibleSize(panel: HTMLElement): ActivityPopoutSize {
  return { width: panel.offsetWidth, height: panel.offsetHeight }
}

function availableSize(panel: HTMLElement): ActivityPopoutSize {
  const availableHeight = Number.parseFloat(
    getComputedStyle(panel).getPropertyValue('--radix-popover-content-available-height')
  )
  const width = Math.max(0, window.innerWidth - ACTIVITY_POPOUT_COLLISION_PADDING * 2)
  const viewportHeight = Math.max(0, window.innerHeight - ACTIVITY_POPOUT_COLLISION_PADDING * 2)
  return {
    width,
    height: Number.isFinite(availableHeight)
      ? Math.max(0, Math.min(viewportHeight, Math.floor(availableHeight)))
      : viewportHeight
  }
}

export function useActivityPopoutResize() {
  const panelRef = useRef<HTMLDivElement>(null)
  const [preferred, setPreferred] = useState(loadActivityPopoutSize)
  const [preview, setPreview] = useState<ActivityPopoutSize | null>(null)
  const drag = useRef<ResizeSession | null>(null)

  const cancelResize = useCallback((): void => {
    const session = drag.current
    if (!session) {
      return
    }
    drag.current = null
    setPreview(null)
    if (session.handle.hasPointerCapture(session.pointerId)) {
      session.handle.releasePointerCapture(session.pointerId)
    }
  }, [])

  useEffect(() => {
    window.addEventListener('blur', cancelResize)
    return () => window.removeEventListener('blur', cancelResize)
  }, [cancelResize])

  const commitSize = (size: ActivityPopoutSize): void => {
    if (size.width !== preferred.width || size.height !== preferred.height) {
      setPreferred(size)
      saveActivityPopoutSize(size)
    }
  }

  const startResize = (event: PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0 || drag.current || !panelRef.current) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      handle: event.currentTarget,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      visible: visibleSize(panelRef.current)
    }
  }

  const sizeAtPointer = (event: PointerEvent<HTMLButtonElement>): ActivityPopoutSize | null => {
    const session = drag.current
    const panel = panelRef.current
    if (!session || session.pointerId !== event.pointerId || !panel) {
      return null
    }
    return resizeActivityPopout(preferred, session.visible, availableSize(panel), {
      width: event.clientX - session.x,
      height: event.clientY - session.y
    })
  }

  return {
    panelRef,
    size: preview ?? preferred,
    cancelResize,
    handleProps: {
      onPointerDown: startResize,
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const size = sizeAtPointer(event)
        if (size) {
          setPreview(size)
        }
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const size = sizeAtPointer(event)
        if (size) {
          cancelResize()
          commitSize(size)
        }
      },
      onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
        if (drag.current?.pointerId === event.pointerId) {
          cancelResize()
        }
      },
      onLostPointerCapture: (event: PointerEvent<HTMLButtonElement>) => {
        if (drag.current?.pointerId === event.pointerId) {
          cancelResize()
        }
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        const panel = panelRef.current
        const direction = KEYBOARD_DIRECTIONS.get(event.key)
        if (
          !panel ||
          !direction ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          drag.current
        ) {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        const step = event.shiftKey ? 40 : 8
        commitSize(
          resizeActivityPopout(preferred, visibleSize(panel), availableSize(panel), {
            width: direction.width * step,
            height: direction.height * step
          })
        )
      }
    }
  }
}
