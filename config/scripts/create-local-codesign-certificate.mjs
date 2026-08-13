/**
 * Creates the self-signed certificate that local macOS builds sign with.
 *
 * Why this exists: macOS keys TCC grants (Accessibility, Screen Recording,
 * Apple Events) to a binary's designated requirement. An ad-hoc signature has
 * `designated => cdhash H"..."`, which changes on every rebuild, so a grant the
 * user just made stops matching the next build — the row stays in the TCC UI
 * looking enabled while the check fails. A self-signed cert yields
 * `identifier "com.stablyai.orca" and certificate leaf = H"<cert>"`, which is
 * cdhash-independent and therefore survives rebuilds.
 *
 * The cert is deliberately NOT an Apple identity and is NOT added to the trust
 * store: codesign accepts an untrusted leaf, and TCC only needs a stable
 * requirement, not a trusted anchor.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const LOCAL_CODESIGN_COMMON_NAME = 'Orca Local Codesign'

const LOGIN_KEYCHAIN = join(process.env.HOME ?? '', 'Library', 'Keychains', 'login.keychain-db')

/** SHA-1 of the local signing cert, or null when it has not been created yet. */
export function findLocalCodesignCertificate() {
  const result = spawnSync('security', ['find-identity', '-p', 'codesigning'], {
    encoding: 'utf8'
  })
  if (result.status !== 0) {
    return null
  }
  const match = result.stdout.match(new RegExp(`([0-9A-F]{40})\\s+"${LOCAL_CODESIGN_COMMON_NAME}"`))
  return match ? match[1] : null
}

function createCertificate() {
  const workDir = mkdtempSync(join(tmpdir(), 'orca-codesign-'))
  const keyPath = join(workDir, 'key.pem')
  const certPath = join(workDir, 'cert.pem')
  const bundlePath = join(workDir, 'bundle.p12')
  // Why a throwaway passphrase: macOS `security import` rejects the empty-password
  // PKCS#12 that OpenSSL 3 writes, and only reads the legacy PBE/MAC algorithms.
  const passphrase = 'orca-local'
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '3650',
        '-nodes',
        '-subj',
        `/CN=${LOCAL_CODESIGN_COMMON_NAME}`,
        '-addext',
        'basicConstraints=critical,CA:false',
        '-addext',
        'keyUsage=critical,digitalSignature',
        '-addext',
        'extendedKeyUsage=critical,codeSigning'
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    )
    execFileSync('openssl', [
      'pkcs12',
      '-export',
      '-out',
      bundlePath,
      '-inkey',
      keyPath,
      '-in',
      certPath,
      '-passout',
      `pass:${passphrase}`,
      '-legacy',
      '-macalg',
      'sha1',
      '-keypbe',
      'PBE-SHA1-3DES',
      '-certpbe',
      'PBE-SHA1-3DES'
    ])
    // -A so codesign can use the key without a keychain prompt on every build.
    execFileSync('security', [
      'import',
      bundlePath,
      '-k',
      LOGIN_KEYCHAIN,
      '-P',
      passphrase,
      '-T',
      '/usr/bin/codesign',
      '-A'
    ])
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

export function ensureLocalCodesignCertificate() {
  const existing = findLocalCodesignCertificate()
  if (existing) {
    return existing
  }
  createCertificate()
  const created = findLocalCodesignCertificate()
  if (!created) {
    throw new Error(
      `Created "${LOCAL_CODESIGN_COMMON_NAME}" but it is not in the codesigning identity list.`
    )
  }
  return created
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  if (process.platform !== 'darwin') {
    throw new Error('The local signing certificate only applies to macOS builds.')
  }
  const existing = findLocalCodesignCertificate()
  const sha1 = ensureLocalCodesignCertificate()
  console.log(
    `[codesign-cert] ${existing ? 'reusing' : 'created'} "${LOCAL_CODESIGN_COMMON_NAME}" (${sha1})`
  )
}
