/**
 * Signs a locally built Orca.app with the fork's self-signed certificate so
 * macOS will hold on to its TCC grants.
 *
 * Without this the outer bundle keeps the linker's ad-hoc signature, where
 * `codesign -d` reports `Identifier=Electron`, `Info.plist=not bound` and
 * `Sealed Resources=none` — TCC refuses to persist Accessibility or Screen
 * Recording for such a bundle, and the nested Computer Use helper's ad-hoc
 * `designated => cdhash H"..."` stops matching on the next rebuild anyway.
 *
 * Usage: node config/scripts/sign-mac-local-build.mjs [/Applications/Orca.app]
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  LOCAL_CODESIGN_COMMON_NAME,
  ensureLocalCodesignCertificate,
  findLocalCodesignCertificate
} from './create-local-codesign-certificate.mjs'

/**
 * TCC services whose grants are keyed to a bundle's designated requirement. The
 * folder ones are included because a stale grant there fails file access with
 * EPERM and no re-prompt, which is far harder to diagnose than a missing row.
 */
const TCC_SERVICES = [
  'Accessibility',
  'ScreenCapture',
  'ListenEvent',
  'PostEvent',
  'AppleEvents',
  'SystemPolicyDocumentsFolder',
  'SystemPolicyDesktopFolder',
  'SystemPolicyDownloadsFolder'
]

/**
 * Computer Use — the bundle that actually holds the Accessibility and Screen
 * Recording grants — ships under Contents/Resources, which codesign does not
 * treat as nested code. `--deep` on the outer app silently skips it, so it has
 * to be signed explicitly, and before the outer bundle seals its resources.
 */
const NESTED_SIGN_TARGETS = ['Contents/Resources/Orca Computer Use.app']

export function signLocalMacApp(appPath, identity = LOCAL_CODESIGN_COMMON_NAME) {
  if (!existsSync(appPath)) {
    throw new Error(`No app bundle at ${appPath}`)
  }
  // Quarantine and Finder metadata make codesign bail with "resource fork ...
  // not allowed"; a local build has both after a DMG round trip.
  spawnSync('xattr', ['-cr', appPath], { stdio: 'ignore' })

  for (const relativePath of NESTED_SIGN_TARGETS) {
    const nestedPath = resolve(appPath, relativePath)
    if (!existsSync(nestedPath)) {
      continue
    }
    execFileSync('codesign', ['--force', '--deep', '--sign', identity, nestedPath], {
      stdio: 'inherit'
    })
    execFileSync('codesign', ['--verify', '--deep', '--strict', nestedPath], {
      stdio: 'inherit'
    })
  }

  execFileSync('codesign', ['--force', '--deep', '--sign', identity, appPath], {
    stdio: 'inherit'
  })
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], {
    stdio: 'inherit'
  })
}

function readDesignatedRequirement(appPath) {
  const result = spawnSync('codesign', ['-d', '-r-', appPath], { encoding: 'utf8' })
  const line = `${result.stdout}${result.stderr}`
    .split('\n')
    .find((entry) => entry.startsWith('designated =>'))
  return line?.trim() ?? '(none)'
}

/**
 * Drops stale grant rows so the next launch re-prompts. Rows recorded against a
 * previous ad-hoc cdhash survive re-signing but no longer match, and macOS shows
 * them as enabled while every check fails.
 */
function resetTccGrants(bundleIds) {
  for (const bundleId of bundleIds) {
    for (const service of TCC_SERVICES) {
      spawnSync('tccutil', ['reset', service, bundleId], { stdio: 'ignore' })
    }
  }
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  if (process.platform !== 'darwin') {
    throw new Error('sign-mac-local-build only runs on macOS.')
  }
  const appPath = resolve(process.argv[2] ?? '/Applications/Orca.app')
  const helperPath = resolve(appPath, 'Contents/Resources/Orca Computer Use.app')

  const identity = ensureLocalCodesignCertificate()
  console.log(
    `[sign:mac:local] signing ${appPath} with "${LOCAL_CODESIGN_COMMON_NAME}" (${identity})`
  )
  signLocalMacApp(appPath)

  console.log(`[sign:mac:local] app        ${readDesignatedRequirement(appPath)}`)
  if (existsSync(helperPath)) {
    console.log(`[sign:mac:local] computer   ${readDesignatedRequirement(helperPath)}`)
  }

  resetTccGrants(['com.stablyai.orca', 'com.stablyai.orca.computer-use'])
  console.log(
    '[sign:mac:local] TCC grants reset — re-grant Accessibility and Screen Recording once; later builds keep them.'
  )
}

export { findLocalCodesignCertificate }
