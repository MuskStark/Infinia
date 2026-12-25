// deploy-site.test.mjs — the `site` command of the deployment kit: the
// website is published by syncing its built bundle into a directory the cloud
// container mounts (deploy/README.md §7). No image, no container restart.

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { siteDirectory, siteRsyncArgv, staleSiteFiles } from './lib/deploy-lib.mjs'

test('the site directory is <host-dir>/site', () => {
  assert.equal(siteDirectory({ hostDir: '/opt/infinia' }), '/opt/infinia/site')
  assert.equal(siteDirectory({ hostDir: '/srv/infinia/' }), '/srv/infinia/site')
  assert.equal(siteDirectory({ hostDir: '/opt/odd dir' }), '/opt/odd dir/site')
})

test('rsync brings the bundle over in place and deletes nothing itself', () => {
  const options = { host: 'me@vm', sshPort: '2222', sshKey: '/keys/id' }
  const argv = siteRsyncArgv(options, '/Users/me/repo/packages/website/dist', '/opt/infinia/site')
  assert.equal(argv[0], 'rsync')
  // Stale files are removed by name afterwards (staleSiteFiles): macOS's
  // built-in openrsync fails rsync's own --delete with exit 23.
  assert.ok(!argv.some((a) => a.startsWith('--delete')))
  // and rsync is told to remove nothing at all (macOS's openrsync deletes on
  // its own once the target has extra files, then fails).
  assert.ok(argv.includes('--max-delete=0'))
  // No owner/group/permission copying: the files land readable by the container.
  for (const flag of ['-a', '--archive', '-p', '-o', '-g']) assert.ok(!argv.includes(flag))
  assert.ok(argv.includes('--chmod=Du=rx,Dgo=rx,Fu=r,Fgo=r'))
  const remoteShell = argv[argv.indexOf('--rsh') + 1]
  assert.match(remoteShell, /^ssh /)
  assert.match(remoteShell, / -p 2222 /)
  // The same connection is reused for the whole publish (the VM's port flaps).
  assert.match(remoteShell, /ControlMaster=auto /)
  assert.match(remoteShell, / -i \/keys\/id /)
  // The connection does not hang on a dead port (the VM's SSH port flaps).
  assert.match(remoteShell, /ServerAliveInterval=5/)
  assert.equal(argv.at(-2), '/Users/me/repo/packages/website/dist/')
  // The remote path is quoted for the remote shell (rsync splits host:path itself).
  assert.equal(argv.at(-1), "me@vm:'/opt/infinia/site/'")
})

test('stale files are the ones on the VM and not in the bundle, as clean relative paths', () => {
  assert.deepEqual(
    staleSiteFiles(['index.html', 'assets/index-b.js', 'shots/chat-light-2x.webp'], ['./index.html', './assets/index-a.js', './assets/index-b.js', './shots/old.jpg']),
    ['assets/index-a.js', 'shots/old.jpg'],
  )
  assert.deepEqual(staleSiteFiles(['index.html'], ['./index.html', '']), [])
})

test('the default port adds no -p and the key flag is omitted without a key', () => {
  const argv = siteRsyncArgv({ host: 'me@vm', sshPort: '22', sshKey: undefined }, '/d', '/opt/odd dir/site')
  const remoteShell = argv[argv.indexOf('--rsh') + 1]
  assert.doesNotMatch(remoteShell, / -p /)
  assert.doesNotMatch(remoteShell, / -i /)
  assert.equal(argv.at(-1), "me@vm:'/opt/odd dir/site/'")
})

test('the hashed assets of a document are read from its asset references, CDN injections ignored', async () => {
  const { hashedAssetsOf } = await import('./lib/deploy-site.mjs')
  const local = '<script type="module" src="/assets/index-Bx9ZzGqB.js"></script><link rel="stylesheet" href="/assets/index-D9qqRoay.css">'
  const served = '<script>window.__CF$cv$params={r:"a6"};</script>' + local.replace('/assets/', 'assets/') + '<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>'
  assert.deepEqual(hashedAssetsOf(local), ['assets/index-Bx9ZzGqB.js', 'assets/index-D9qqRoay.css'])
  assert.deepEqual(hashedAssetsOf(served), hashedAssetsOf(local))
  assert.deepEqual(hashedAssetsOf('<p>no assets</p>'), [])
})
