// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { StaleAgentTabCloseSetting } from './StaleAgentTabCloseSetting'
import { getAgentsPaneSearchEntries } from './agents/agents-search'
import { matchesSettingsSearch } from './search/settings-search'
import { getStaleAgentTabCloseSearchEntry } from './stale-agent-tab-close-search'

vi.mock('@/store', () => ({
  useAppStore: (select: (state: { settingsSearchQuery: string }) => unknown) =>
    select({ settingsSearchQuery: 'expiry' })
}))

afterEach(cleanup)

it('shows the default for older settings and persists only valid committed days', () => {
  const updateSettings = vi.fn()
  render(
    <StaleAgentTabCloseSetting
      settings={{ ...getDefaultSettings('/home'), staleAgentTabCloseDays: undefined }}
      updateSettings={updateSettings}
    />
  )
  const input = screen.getByRole('spinbutton', { name: getStaleAgentTabCloseSearchEntry().title })
  expect(input).toHaveProperty('value', '30')
  for (const invalid of ['', '-1', '1.5', '3651']) {
    fireEvent.change(input, { target: { value: invalid } })
    fireEvent.blur(input)
    expect(input).toHaveProperty('value', '30')
    expect(updateSettings).not.toHaveBeenCalled()
  }

  fireEvent.change(input, { target: { value: '3650' } })
  expect(updateSettings).not.toHaveBeenCalled()
  fireEvent.blur(input)
  expect(updateSettings).toHaveBeenNthCalledWith(1, { staleAgentTabCloseDays: 3650 })

  fireEvent.change(input, { target: { value: '0' } })
  expect(updateSettings).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(updateSettings).toHaveBeenNthCalledWith(2, { staleAgentTabCloseDays: 0 })
})

it('indexes the desktop setting by its title and expiry keyword', () => {
  const entries = getAgentsPaneSearchEntries()
  expect(matchesSettingsSearch('close inactive agent tabs', entries)).toBe(true)
  expect(matchesSettingsSearch('expiry', entries)).toBe(true)
  expect(
    matchesSettingsSearch(
      'expiry',
      getAgentsPaneSearchEntries({ includeStaleAgentTabClose: false })
    )
  ).toBe(false)
})
