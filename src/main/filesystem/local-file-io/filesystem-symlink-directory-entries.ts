import type { Dirent } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirEntryTimestampsFromStats } from '../../../shared/dir-entry-timestamps'
import { join } from 'node:path'
import type { DirEntry } from '../../../shared/file-listing/directory-entry'
import { mapWithConcurrency } from '../../../shared/concurrency/map-with-concurrency'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

export function classifyFilesystemDirectoryEntries(
  dirPath: string,
  entries: readonly Dirent[],
  resolveLink?: (name: string) => Promise<string>
): Promise<DirEntry[]> {
  return mapWithConcurrency(entries, 8, async (entry) => {
    const isSymlink = entry.isSymbolicLink()
    const stats = await (async () => {
      const target =
        isSymlink && resolveLink ? await resolveLink(entry.name) : join(dirPath, entry.name)
      return stat(windowsFsPath(target))
    })().catch(() => null)
    const isDirectory = isSymlink ? (stats?.isDirectory() ?? false) : entry.isDirectory()
    const timestamps = stats ? dirEntryTimestampsFromStats(stats) : {}
    return { name: entry.name, isDirectory, isSymlink, ...timestamps }
  })
}
