import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const NCU_CONFIG_BIN = fileURLToPath(new URL('../../bin/ncu-config.js', import.meta.url));

describe('ncu-config', () => {
  let tmpDir;
  let fakeGpgPath;

  before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ncu-config-test-'));
    fakeGpgPath = path.join(tmpDir, 'fake-gpg.js');
    fs.writeFileSync(
      fakeGpgPath,
      `#!${process.execPath}
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const input = Buffer.concat(chunks).toString('utf8');
  if (process.argv.includes('--decrypt')) {
    process.stdout.write('DECRYPTED_OLD_SECRET');
    return;
  }
  const encoded = Buffer.from(input).toString('base64');
  process.stdout.write(
    '-----BEGIN PGP MESSAGE-----\\n' + encoded + '\\n-----END PGP MESSAGE-----\\n'
  );
});
`,
      { mode: 0o755 }
    );
  });

  after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('does not echo secret input when setting an encrypted value via stdin', () => {
    const projectDir = fs.mkdtempSync(path.join(tmpDir, 'proj-'));
    const secret = 'super-secret-token-123';
    const result = spawnSync(
      process.execPath,
      [NCU_CONFIG_BIN, '--project', 'set', '-x', 'token'],
      {
        cwd: projectDir,
        input: `${secret}\n`,
        encoding: 'utf8',
        env: { ...process.env, GPG_BIN: fakeGpgPath }
      }
    );

    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes(secret), 'stdout must not contain the secret');
    assert.ok(!result.stderr.includes(secret), 'stderr must not contain the secret');
    assert.match(result.stdout, /Updating project configuration \[token\] \(encrypted\)/);

    const saved = JSON.parse(fs.readFileSync(path.join(projectDir, '.ncurc'), 'utf8'));
    const expectedEncoded = Buffer.from(secret).toString('base64');
    assert.strictEqual(
      saved.token,
      `-----BEGIN PGP MESSAGE-----\n${expectedEncoded}\n-----END PGP MESSAGE-----\n`
    );
  });

  it('does not decrypt or echo previous encrypted value when updating with -x', () => {
    const projectDir = fs.mkdtempSync(path.join(tmpDir, 'proj-'));
    fs.writeFileSync(
      path.join(projectDir, '.ncurc'),
      JSON.stringify({
        token: '-----BEGIN PGP MESSAGE-----\nold-cipher\n-----END PGP MESSAGE-----\n'
      })
    );

    const newSecret = 'rotated-secret-456';
    const result = spawnSync(
      process.execPath,
      [NCU_CONFIG_BIN, '--project', 'set', '-x', 'token'],
      {
        cwd: projectDir,
        input: `${newSecret}\n`,
        encoding: 'utf8',
        env: { ...process.env, GPG_BIN: fakeGpgPath }
      }
    );

    assert.strictEqual(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes('DECRYPTED_OLD_SECRET'));
    assert.ok(!result.stdout.includes(newSecret));
    assert.ok(!result.stderr.includes('DECRYPTED_OLD_SECRET'));
    assert.ok(!result.stderr.includes(newSecret));
  });

  it('logs updates normally for non-encrypted values', () => {
    const projectDir = fs.mkdtempSync(path.join(tmpDir, 'proj-'));
    const result = spawnSync(
      process.execPath,
      [NCU_CONFIG_BIN, '--project', 'set', 'username', 'octocat'],
      {
        cwd: projectDir,
        encoding: 'utf8',
        env: { ...process.env, GPG_BIN: fakeGpgPath }
      }
    );

    assert.strictEqual(result.status, 0, result.stderr);
    assert.match(result.stdout, /Updating project configuration \[username\]: undefined -> octocat/);
    const saved = JSON.parse(fs.readFileSync(path.join(projectDir, '.ncurc'), 'utf8'));
    assert.strictEqual(saved.username, 'octocat');
  });
});
