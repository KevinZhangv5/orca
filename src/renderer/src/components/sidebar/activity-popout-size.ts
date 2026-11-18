const STORAGE_KEY = 'orca.activityPopout.size'

export type ActivityPopoutSize = { width: number; height: number }

export const DEFAULT_ACTIVITY_POPOUT_SIZE: ActivityPopoutSize = { width: 720, height: 600 }
const MIN_ACTIVITY_POPOUT_SIZE: ActivityPopoutSize = { width: 320, height: 240 }

export function loadActivityPopoutSize(): ActivityPopoutSize {
  try {
    const size: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (
      size &&
      typeof size === 'object' &&
      'width' in size &&
      typeof size.width === 'number' &&
      Number.isSafeInteger(size.width) &&
      size.width >= MIN_ACTIVITY_POPOUT_SIZE.width &&
      'height' in size &&
      typeof size.height === 'number' &&
      Number.isSafeInteger(size.height) &&
      size.height >= MIN_ACTIVITY_POPOUT_SIZE.height
    ) {
      return { width: size.width, height: size.height }
    }
  } catch {
    // The default also covers unavailable storage.
  }
  return DEFAULT_ACTIVITY_POPOUT_SIZE
}

export function saveActivityPopoutSize(size: ActivityPopoutSize): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(size))
  } catch {
    // Resizing still works for the current session.
  }
}

export function resizeActivityPopout(
  preferred: ActivityPopoutSize,
  visible: ActivityPopoutSize,
  limit: ActivityPopoutSize,
  delta: ActivityPopoutSize
): ActivityPopoutSize {
  function resizeAxis(axis: keyof ActivityPopoutSize): number {
    const displayed = Math.min(visible[axis], limit[axis])
    const min = Math.min(MIN_ACTIVITY_POPOUT_SIZE[axis], limit[axis])
    const next = Math.max(min, Math.min(limit[axis], Math.round(visible[axis] + delta[axis])))
    // Keep the preferred size on an axis where the user couldn't see a change.
    return delta[axis] === 0 || next === displayed ? preferred[axis] : next
  }

  return { width: resizeAxis('width'), height: resizeAxis('height') }
}
