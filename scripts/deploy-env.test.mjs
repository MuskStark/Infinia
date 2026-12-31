/**
 * Tests for the secret-file hygiene of the deployment kit (deploy/README.md
 * 〔2026-12-29 补 · 安全审查〕): the local env file and its rollback copy land
 * with mode 0600 even under umask 022 (and tighten a laxer file an older kit
 * wrote), the backup directory is 0700, the backup tarball written by
 * `captureToFile` is 0600, and a finished deploy removes the temp env files.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';

import { captureToFile } from './lib/deploy-lib.mjs';
import {
  ensurePrivateDir,
  localEnvPath,
  localPreviousEnvPath,
  removeLocalEnvFiles,
  removeSecretFile,
  writeSecretFile,
} from './lib/deploy-secrets.mjs';

// The modes must hold whatever the operator's umask is: pin the group/other
// bits the umask would grant and assert the writers still land 0600/0700.
process.umask(0o022);

const modeOf = (path) => statSync(path).mode & 0o777;

test('writeSecretFile lands 0600 under umask 022 and keeps the content', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-deploy-env-test-'));
  try {
    const path = join(dir, 'cloud.env');
    writeSecretFile(path, 'CLOUD_MAIL=smtp://user:secret@host\n');
    assert.equal(modeOf(path), 0o600);
    assert.equal(readFileSync(path, 'utf8'), 'CLOUD_MAIL=smtp://user:secret@host\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('writeSecretFile tightens a file an older kit created world-readable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-deploy-env-test-'));
  try {
    const path = join(dir, 'cloud.env');
    writeFileSync(path, 'old', { mode: 0o644 });
    chmodSync(path, 0o644);
    writeSecretFile(path, 'new');
    assert.equal(modeOf(path), 0o600);
    assert.equal(readFileSync(path, 'utf8'), 'new');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ensurePrivateDir creates 0700 and tightens an existing laxer directory', () => {
  const base = mkdtempSync(join(tmpdir(), 'infinia-deploy-env-test-'));
  try {
    const fresh = join(base, 'backups');
    ensurePrivateDir(fresh);
    assert.equal(modeOf(fresh), 0o700);
    const lax = join(base, 'lax');
    mkdirSync(lax, { mode: 0o755 });
    chmodSync(lax, 0o755);
    ensurePrivateDir(lax);
    assert.equal(modeOf(lax), 0o700);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('captureToFile writes the backup tarball with mode 0600 and the full bytes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'infinia-deploy-env-test-'));
  try {
    const out = join(dir, 'infinia-data-test.tar.gz');
    await captureToFile(process.execPath, ['-e', 'process.stdout.write("tar-bytes-0101")'], out);
    assert.equal(modeOf(out), 0o600);
    assert.equal(readFileSync(out, 'utf8'), 'tar-bytes-0101');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a finished deploy removes both local temp env files (missing ones stay fine)', () => {
  const options = { project: `envtest-${process.pid}-${Math.trunc(Math.random() * 1_000_000)}` };
  const envPath = localEnvPath(options);
  const previousPath = localPreviousEnvPath(options);
  try {
    // Nothing exists beforehand: the removal must not throw (idempotent).
    removeLocalEnvFiles(options);
    writeSecretFile(envPath, 'CLOUD_ORIGIN=https://infinia.app');
    writeSecretFile(previousPath, 'CLOUD_ORIGIN=https://old.example');
    removeLocalEnvFiles(options);
    assert.equal(existsSync(envPath), false);
    assert.equal(existsSync(previousPath), false);
  } finally {
    removeSecretFile(envPath);
    removeSecretFile(previousPath);
  }
});
