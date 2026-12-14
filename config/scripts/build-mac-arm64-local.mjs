/**
 * Local arm64-only macOS build for this fork.
 *
 * `pnpm build:mac` also emits the x64 DMG and both updater zips, which are ~1.5 GB
 * of artifacts nothing here installs. This builds just the arm64 DMG and evicts
 * previous DMGs so dist/ can't silently pile up.
 *
 * The bundle is signed with a local self-signed cert (not an Apple identity, not
 * notarized) purely so macOS keeps its TCC grants across rebuilds — see
 * docs/reference/macos-local-codesigning.md.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { getLocalBuildIdentity } from './desktop-distribution/macos/build-mac-local.mjs'
import { ensureLocalCodesignCertificate } from './create-local-codesign-certificate.mjs'

const PREBUILD_STEPS = [
  'build:desktop',
  'build:computer-macos',
  'build:menu-bar-macos',
  'build:socket-owner-macos',
  'build:keyboard-layout-macos',
  'build:process-footprint-macos',
  'build:notification-status-macos',
  'ensure:electron-runtime'
]

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'

function run(args, env = process.env) {
  execFileSync(pnpm, args, { stdio: 'inherit', env })
}

function evictPreviousDmgs() {
  const dist = resolve('dist')
  let entries
  try {
    entries = readdirSync(dist)
  } catch {
    return
  }
  for (const entry of entries.filter((name) => /\.dmg(\.blockmap)?$/.test(name))) {
    rmSync(resolve(dist, entry), { force: true })
    console.log(`[build:mac:arm64] removed stale ${entry}`)
  }
}

if (process.platform !== 'darwin') {
  throw new Error('build:mac:arm64 only runs on macOS.')
}

const packageOnly = process.argv.includes('--package-only')

ensureLocalCodesignCertificate()
evictPreviousDmgs()
if (!packageOnly) {
  for (const step of PREBUILD_STEPS) {
    run(['run', step])
  }
}

const identity = getLocalBuildIdentity()
console.log(`[build:mac:arm64] packaging ${identity.version}`)
run(
  [
    'exec',
    'electron-builder',
    '--config',
    'config/electron-builder.config.cjs',
    '--mac',
    'dmg',
    '--arm64'
  ],
  {
    ...process.env,
    ORCA_BUILD_COMMIT: identity.commit,
    ORCA_LOCAL_BUILD_VERSION: identity.version
  }
)

// Locally signed, never notarized — clearing quarantine after installing is still required.
console.log('[build:mac:arm64] dist/orca-macos-arm64.dmg')
console.log(
  '[build:mac:arm64] after installing: xattr -dr com.apple.quarantine /Applications/Orca.app'
)
console.log(
  '[build:mac:arm64] if permission prompts misbehave: pnpm run codesign:local /Applications/Orca.app'
)
