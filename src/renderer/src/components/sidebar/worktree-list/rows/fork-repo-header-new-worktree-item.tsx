import React from 'react'
import { GitBranchPlus } from 'lucide-react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useRepoSshGate } from '@/lib/workspace/catalog/use-repo-ssh-gate'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import { getRepoHeaderCreateState } from './repo-header-create-state'
import type { RepoHeaderProjectActions } from './repo-header-project-actions'

export function ForkRepoHeaderNewWorktreeMenuItem({
  repo,
  label,
  pinHost = false,
  hostLocalized = false,
  onCreateForRepo
}: {
  repo: Repo
  label: string
  pinHost?: boolean
  hostLocalized?: boolean
  onCreateForRepo: RepoHeaderProjectActions['onCreateForRepo']
}): React.JSX.Element {
  const t = useTranslate()
  const sshGate = useRepoSshGate(repo)
  const createState = getRepoHeaderCreateState({ repo, label, sshGate }, t)

  return (
    <DropdownMenuItem
      disabled={Boolean(createState?.disabled)}
      onSelect={() => onCreateForRepo(repo, { pinHost, hostLocalized })}
    >
      <GitBranchPlus className="size-3.5" />
      {t('sidebar.repoHeader.newWorktree', 'New Worktree')}
    </DropdownMenuItem>
  )
}
