import type { Dirent } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirEntryTimestampsFromStats } from '../../../shared/dir-entry-timestamps'
import { join } from 'node:path'
import type { DirEntry } from '../../../shared/filesystem-entry-types'
import { mapWithConcurrency } from '../../../shared/map-with-concurrency'
import { windowsFsPath } from '../../wsl/wsl-unc-drive-fs-path'

export function classifyFilesystemDirectoryEntries(
  dirPath: string,
  entries: readonly Dirent[]
): Promise<DirEntry[]> {
  return mapWithConcurrency(entries, 8, async (entry) => {
    const isSymlink = entry.isSymbolicLink()
    const stats = await stat(windowsFsPath(join(dirPath, entry.name))).catch(() => null)
    const isDirectory = isSymlink ? (stats?.isDirectory() ?? false) : entry.isDirectory()
    const timestamps = stats ? dirEntryTimestampsFromStats(stats) : {}
    return { name: entry.name, isDirectory, isSymlink, ...timestamps }
  })
}
