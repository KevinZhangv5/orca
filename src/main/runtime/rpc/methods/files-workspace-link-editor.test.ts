import '../dispatch/testing/unused-default-rpc-methods.test-fixture'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { Store } from '../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../../orca-runtime'
import { RpcDispatcher } from '../dispatcher'
import { FILE_METHODS } from './files/files'

let profile: string

vi.mock('../../../orca-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => profile
}))

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'orca-workspace-link-editor-'))
})

afterEach(async () => {
  await closeTestStores()
  await rm(profile, { recursive: true, force: true })
})

describe('runtime workspace link editor file access', () => {
  it('reads and saves the existing file through its selected workspace alias', async () => {
    const root = join(profile, 'project')
    const outside = join(profile, 'outside')
    const file = join(outside, 'notes.txt')
    await Promise.all([mkdir(root), mkdir(outside)])
    await symlink(outside, join(root, 'linked'), 'junction')
    await writeFile(file, 'original')

    const store = createSqliteTestStore(Store, { dataFile: join(profile, 'db', 'data.json') })
    const group = store.createProjectGroup({
      name: 'Project',
      parentPath: root,
      createdFrom: 'folder-scan'
    })
    const folder = store.createFolderWorkspace({ projectGroupId: group.id, folderPath: root })
    const dispatcher = new RpcDispatcher({
      runtime: new OrcaRuntimeService(store),
      methods: FILE_METHODS
    })
    const worktree = `id:${folderWorkspaceKey(folder.id)}`
    const relativePath = 'linked/notes.txt'
    const call = (method: string, params: Record<string, unknown> = {}) =>
      dispatcher.dispatch({
        id: 'r',
        authToken: 't',
        method,
        params: { worktree, relativePath, ...params }
      })
    const scope = { followWorkspaceSymlinks: true }
    const write = {
      content: 'updated',
      expectedExecutionHostId: 'local',
      diskPrecondition: { expectedSignature: getDiskBaselineSignature('original') }
    }

    expect(await call('files.read')).toMatchObject({ ok: false })
    expect(await call('files.readPreview')).toMatchObject({ ok: false })
    expect(await call('files.write', { content: 'disallowed' })).toMatchObject({ ok: false })
    expect(await call('files.read', { ...scope, relativePath: file })).toMatchObject({ ok: false })
    expect(await call('files.read', scope)).toMatchObject({ result: { content: 'original' } })
    expect(await call('files.stat', scope)).toMatchObject({ result: { size: 8 } })
    expect(await call('files.readChunk', { ...scope, offset: 0, length: 8 })).toMatchObject({
      result: { contentBase64: Buffer.from('original').toString('base64') }
    })
    expect(await call('files.writeIfUnchanged', { ...scope, ...write })).toMatchObject({
      result: { ok: true }
    })
    expect(await readFile(file, 'utf8')).toBe('updated')
    expect(
      await call('files.writeIfUnchanged', { ...scope, ...write, content: 'stale' })
    ).toMatchObject({
      result: { ok: false, diskConflict: 'changed' }
    })
    expect(await readFile(file, 'utf8')).toBe('updated')
  })
})
