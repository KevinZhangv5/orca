// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from 'vitest'
import {
  loadActivityPopoutSize,
  resizeActivityPopout,
  saveActivityPopoutSize
} from './activity-popout-size'

afterEach(() => {
  window.localStorage.clear()
})

describe('activity popout size', () => {
  it('loads the default when there is no usable saved size', () => {
    expect(loadActivityPopoutSize()).toEqual({ width: 720, height: 600 })
    window.localStorage.setItem('orca.activityPopout.size', '{')
    expect(loadActivityPopoutSize()).toEqual({ width: 720, height: 600 })
    window.localStorage.setItem('orca.activityPopout.size', '{"width":720,"height":0}')
    expect(loadActivityPopoutSize()).toEqual({ width: 720, height: 600 })
  })

  it('round-trips a resize while preserving the clipped preference on the untouched axis', () => {
    const preferred = { width: 720, height: 600 }
    const visible = { width: 500, height: 400 }
    const size = resizeActivityPopout(preferred, visible, visible, { width: -80, height: 0 })

    saveActivityPopoutSize(size)
    expect(loadActivityPopoutSize()).toEqual({ width: 420, height: 600 })
  })

  it('preserves both preferences when the viewport and minimum prevent movement', () => {
    const preferred = { width: 720, height: 600 }
    const visible = { width: 500, height: 180 }

    expect(resizeActivityPopout(preferred, visible, visible, { width: 40, height: -40 })).toEqual(
      preferred
    )
  })

  it('rounds and clamps a resize to the usable range', () => {
    const preferred = { width: 720, height: 600 }
    const limit = { width: 1000, height: 800 }
    expect(resizeActivityPopout(preferred, preferred, limit, { width: 31.6, height: 300 })).toEqual(
      { width: 752, height: 800 }
    )
    expect(
      resizeActivityPopout(preferred, preferred, limit, { width: -999, height: -999 })
    ).toEqual({ width: 320, height: 240 })
  })
})
