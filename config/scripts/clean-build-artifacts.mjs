import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { reclaimWorktreeGeneratedFiles } from './worktree-storage/reclaim-worktree-generated-files.mjs'

try {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      repo: { type: 'string', default: resolve(import.meta.dirname, '../..') }
    }
  })

  if (values.help) {
    console.log('Usage: pnpm clean:build [--apply] [--repo DIRECTORY]')
    console.log(
      'Previews build artifacts across all local Git worktrees. Pass --apply to remove them.'
    )
    console.log('Finish builds, dev sessions and tests in those worktrees before applying.')
  } else {
    await reclaimWorktreeGeneratedFiles({
      repoRoot: values.repo,
      apply: values.apply,
      buildArtifactsOnly: true,
      generatedMinAgeDays: 0
    })
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
