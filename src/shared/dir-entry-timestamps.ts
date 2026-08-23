// Timestamps for a File Explorer listing. Kept apart from the three readDir
// implementations (local IPC, relay, runtime files) so they can't drift.

import { stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { join } from 'node:path'
import type { DirEntry } from './filesystem-entry-types'

export type DirEntryTimestamps = Pick<DirEntry, 'mtimeMs' | 'birthtimeMs'>

/** Reads one entry's timestamps. Never throws: a listing must survive races,
 *  dangling links, and TCC-protected targets — those entries just sort last.
 *  Unavailable stamps are left off the object rather than set to undefined, so
 *  the wire payload and any structural comparison stay clean. */
export async function readDirEntryTimestamps(entryPath: string): Promise<DirEntryTimestamps> {
  const timestamps: DirEntryTimestamps = {}
  try {
    const stats = await stat(entryPath)
    if (Number.isFinite(stats.mtimeMs)) {
      timestamps.mtimeMs = stats.mtimeMs
    }
    // Why 0 is rejected: platforms without a real birth time (old kernels, NFS,
    // some overlayfs) report the epoch rather than failing the stat.
    if (Number.isFinite(stats.birthtimeMs) && stats.birthtimeMs > 0) {
      timestamps.birthtimeMs = stats.birthtimeMs
    }
  } catch {
    return {}
  }
  return timestamps
}

/** Classifies and timestamps one listing entry in a single pass over the directory.
 *  `classifyDirectory` stays a parameter because each host resolves symlinked
 *  directories with its own authorization rules. */
export async function toTimestampedDirEntry(
  dirPath: string,
  entry: Dirent,
  classifyDirectory: (entry: Dirent, entryPath: string) => Promise<boolean>
): Promise<DirEntry> {
  const entryPath = join(dirPath, entry.name)
  const [isDirectory, timestamps] = await Promise.all([
    classifyDirectory(entry, entryPath),
    readDirEntryTimestamps(entryPath)
  ])
  return {
    name: entry.name,
    isDirectory,
    isSymlink: entry.isSymbolicLink(),
    ...timestamps
  }
}
