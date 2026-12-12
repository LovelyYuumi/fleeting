import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  releaseFiles, releaseVersion, updaterKey, updaterOverlay, verifiedAsset, verifyManifest, verifyPayload,
} from './verify-updater-release.mjs';

const version = '1.4.2';
const tag = `v${version}`;
const releaseUrl = 'https://github.com/LovelyYuumi/fleeting/releases';
const tagUrl = `${releaseUrl}/download/${tag}`;

// Real Tauri CLI 2.13.0 signatures over tiny text payloads; the throwaway private key is not retained.
const pubkey = 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDM4Q0ZEMDdGRDNENEZBNzgKUldSNCt0VFRmOURQT0dMdjBtY3BNZUE2M2lGVjFRUzhHMWZ1M0RBRWtCUGNtVmJHZnBhUk1kNWgK';
const signedFixtures = [
  ['Fleeting_aarch64.app.tar.gz', 'arm/Fleeting.app.tar.gz',
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSNCt0VFRmOURQT0xPemVLK2wrTjV0V3F6ODVaUkhKUmEyNVNxZHJmeFVPWnkzTXJYSHZQSlhrUG5ITDdRMGNqdHlOQXBtYVhseVIzMEZSK1JjWVhOY3UrNnlEYmxzT0FrPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2OTc2ODY5CWZpbGU6RmxlZXRpbmcuYXBwLnRhci5negl2ZXJzaW9uOjEuNC4yCmxzczQyblczempIMm91K29Ldkg1cVVvME80SGRUa3h6eENCc3paaGorVnpoQ2JYeDZERytuK3JJeXhFZ0UycFdDU1I0ajdYMTQ5RHptWk5WNE8rbUNRPT0K'],
  ['Fleeting_x64.app.tar.gz', 'intel/Fleeting.app.tar.gz',
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSNCt0VFRmOURQT081WVBaeERZSEpVakhBY2JXWHJDSEJPc2lmTi9GQTdPWjZYQmNGVTQrY3VFUytIWjNKNDJOclA5ZlhRbVIyNDFaUXUzczlJSVBFcnFLS1dvZGJvVGd3PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2OTc2ODY5CWZpbGU6RmxlZXRpbmcuYXBwLnRhci5negl2ZXJzaW9uOjEuNC4yCnJVK2dnWXg0NEhCaWIxTzROVDJzNlJpYmgwUW81K1VuVm1saHFadSt1cDhZRkNaRW9yVVlmQXNFOE9wbVBBdE1nVjRWbklvLzJpNkhLOXJNZzM3eUNBPT0K'],
  ['Fleeting_1.4.2_x64_en-US.msi', 'Fleeting_1.4.2_x64_en-US.msi',
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSNCt0VFRmOURQT0tXVnFmWmtqYmhuNnFHY1g3RS9YUXk4SjN2MnkwcEJUSzBISno5OHcyU1N0NXcxVldKMlBwcFRHMlZDMmdkSEVxK3d5VldqaDRXSWFMb3BkVzAybVFJPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2OTc2ODY5CWZpbGU6RmxlZXRpbmdfMS40LjJfeDY0X2VuLVVTLm1zaQl2ZXJzaW9uOjEuNC4yClQ4MGxxU2VtQ2hWbWdrVkxHSUVSdzlFTjZXa3ZFcU9Bczk2TUdDTllGblZPV0xhcnFoM3lYSkd6a1NFMXpnTmNIZnJVQkZxT21GTjNXbVNSOXVHRkJRPT0K'],
  ['Fleeting_1.4.2_x64-setup.exe', 'Fleeting_1.4.2_x64-setup.exe',
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSNCt0VFRmOURQT01ndll2Nk9QU0Z5cTZJVTlYRCtabVZzTWZvaEVWazJvSjBxYmptWjExQldzNXVKSFkzbERoeEswQ29hUC9kd0NyeFY1UHlRbUU1c1JnTjlIVzkzWWdJPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk2OTc2ODY5CWZpbGU6RmxlZXRpbmdfMS40LjJfeDY0LXNldHVwLmV4ZQl2ZXJzaW9uOjEuNC4yCmFCRWFUYWhCZnYwNjQvQ2l2dnhQT1YvNnIyVkdLdUZ4WHR3WnJ2S1NKSUJOYlZrM2pFRWZYVStEcmVKVGNkdy9wRVM0NlQ0Zk1lcEV1QTVWSjlweUNBPT0K'],
];

const expectedPlatforms = {
  'darwin-aarch64': 0, 'darwin-aarch64-app': 0,
  'darwin-x86_64': 1, 'darwin-x86_64-app': 1,
  'windows-x86_64': 2, 'windows-x86_64-msi': 2, 'windows-x86_64-nsis': 3,
};

function manifestFixture() {
  return {
    version, notes: '', pub_date: '2026-01-01T00:00:00.000Z',
    platforms: Object.fromEntries(Object.entries(expectedPlatforms).map(([target, index]) => {
      const [name, , signature] = signedFixtures[index];
      return [target, { url: `${tagUrl}/${name}`, signature }];
    })),
  };
}

function payloadFixture(index) {
  const [name, path, signature] = signedFixtures[index];
  const bytes = Buffer.from(`Fleeting offline fixture: ${path}\n`);
  return {
    version, signature, signedName: path.split('/').at(-1), publicKey: updaterKey(pubkey),
    asset: { name, size: bytes.length }, chunks: () => [bytes.subarray(0, 4), bytes.subarray(4)],
  };
}

test('overlay pins the stable endpoint, passive mode, and signed versions', () => {
  assert.deepEqual(updaterOverlay(pubkey), {
    bundle: { createUpdaterArtifacts: true, macOS: { signingIdentity: '-' } },
    plugins: { updater: {
      pubkey, endpoints: [`${releaseUrl}/latest/download/latest.json`],
      requireSignedVersion: true, windows: { installMode: 'passive' },
    } },
  });
  assert.throws(() => updaterOverlay('wrong-key'), /Invalid base64/);
});

test('only matching stable tags or manual branch dispatches can build a release', () => {
  assert.deepEqual(releaseVersion({ version }, { version }, 'tag', tag, 'push'), { version, tag });
  assert.deepEqual(releaseVersion({ version }, { version }, 'branch', 'main', 'workflow_dispatch'), { version, tag });
  assert.throws(() => releaseVersion({ version }, { version }, 'branch', 'main', 'push'), /Expected tag/);
  assert.throws(() => releaseVersion({ version }, { version }, 'tag', 'v1.4.1', 'push'), /Expected tag/);
  assert.throws(() => releaseVersion({ version }, { version: '1.4.1' }, 'tag', tag, 'push'), /does not match/);
  assert.throws(() => releaseVersion({ version: `${version}-rc.1` }, { version }, 'tag', tag, 'push'), /stable X.Y.Z/);
});

test('expected artifacts and both client target forms match Tauri action naming', () => {
  const { payloads, names } = releaseFiles(version);
  assert.deepEqual(names, ['Fleeting_1.4.2_aarch64.dmg', 'Fleeting_1.4.2_x64.dmg',
    ...signedFixtures.flatMap(([name]) => [name, `${name}.sig`])]);
  assert.deepEqual(Object.fromEntries(payloads.flatMap(({ name, targets }) => targets.map((target) => [target, name]))),
    Object.fromEntries(Object.entries(expectedPlatforms).map(([target, index]) => [target, signedFixtures[index][0]])));
});

test('missing, stale, duplicate, and wrong-release GitHub assets are rejected', () => {
  const name = 'Fleeting_x64.app.tar.gz';
  const asset = { name, id: 1, state: 'uploaded', size: 42, browser_download_url: `${tagUrl}/${name}` };
  assert.equal(verifiedAsset([asset], tag, name), asset);
  const untagged = { ...asset, browser_download_url: `${releaseUrl}/download/untagged-123/${name}` };
  assert.equal(verifiedAsset([untagged], tag, name), untagged);
  assert.throws(() => verifiedAsset([], tag, name), /Missing or invalid/);
  assert.throws(() => verifiedAsset([asset, asset], tag, name), /Missing or invalid/);
  assert.throws(() => verifiedAsset([{ ...asset, state: 'starter' }], tag, name), /Missing or invalid/);
  assert.throws(() => verifiedAsset([asset], tag, name, [1]), /not replaced/);
  assert.throws(() => verifiedAsset([{ ...asset, browser_download_url: `${releaseUrl}/download/v1.4.1/${name}` }], tag, name), /Unexpected GitHub asset URL/);
});

test('all four real updater signatures verify against their streamed payload bytes', async () => {
  for (let i = 0; i < signedFixtures.length; i++) await verifyPayload(payloadFixture(i));
});

test('corrupt bytes, swapped signatures, incorrect keys, and replayed versions fail closed', async () => {
  const fixture = payloadFixture(0);
  await assert.rejects(verifyPayload({ ...fixture, chunks: () => [Buffer.alloc(fixture.asset.size)] }), /Invalid signature for uploaded bytes/);
  await assert.rejects(verifyPayload({ ...fixture, signature: payloadFixture(1).signature }), /Invalid signature for uploaded bytes/);
  await assert.rejects(verifyPayload({ ...fixture, signature: '!!!' }), /Invalid base64/);
  await assert.rejects(verifyPayload({ ...fixture, publicKey: { ...fixture.publicKey, id: Buffer.alloc(8) } }), /Invalid signature format or signing key/);
  await assert.rejects(verifyPayload({ ...fixture, signedName: 'other.app.tar.gz' }), /Wrong signed file/);
  await assert.rejects(verifyPayload({ ...fixture, version: '1.4.3' }), /Wrong signed version/);
  const tamperedComment = Buffer.from(fixture.signature, 'base64').toString().replace(version, '1.4.3');
  await assert.rejects(verifyPayload({ ...fixture, signature: Buffer.from(tamperedComment).toString('base64'), version: '1.4.3' }), /Invalid signed comment/);
});

test('latest.json round-trip rejects malformed JSON, version, targets, URLs, and inline signatures', () => {
  const expected = manifestFixture();
  verifyManifest(JSON.stringify(expected), expected);
  assert.throws(() => verifyManifest('{"version":', expected), /Invalid JSON/);
  assert.throws(() => verifyManifest(JSON.stringify({ ...expected, version: '1.4.1' }), expected), /Wrong latest.json version/);
  const missing = manifestFixture();
  delete missing.platforms['windows-x86_64-nsis'];
  assert.throws(() => verifyManifest(JSON.stringify(missing), expected), /platform coverage/);
  const extra = manifestFixture();
  extra.platforms['windows-aarch64'] = extra.platforms['windows-x86_64'];
  assert.throws(() => verifyManifest(JSON.stringify(extra), expected), /platform coverage/);
  const wrongUrl = manifestFixture();
  wrongUrl.platforms['darwin-aarch64'].url = wrongUrl.platforms['darwin-x86_64'].url;
  assert.throws(() => verifyManifest(JSON.stringify(wrongUrl), expected), /URL or signature: darwin-aarch64/);
  const wrongSignature = manifestFixture();
  wrongSignature.platforms['windows-x86_64-nsis'].signature = wrongSignature.platforms['windows-x86_64-msi'].signature;
  assert.throws(() => verifyManifest(JSON.stringify(wrongSignature), expected), /URL or signature: windows-x86_64-nsis/);
});

test('finalize CLI verifies a draft read-back and exits nonzero for malformed assets or an existing public release', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'fleeting-updater-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src-tauri'));
  for (const file of ['package.json', 'src-tauri/tauri.conf.json']) {
    writeFileSync(join(dir, file), JSON.stringify({ version }));
  }
  const sha = 'a'.repeat(40);
  writeFileSync(join(dir, 'git'), `#!/bin/sh\nprintf '${sha}\\n'\n`, { mode: 0o700 });
  const data = Object.fromEntries(releaseFiles(version).names.map((name) => [name, 'offline dmg fixture']));
  for (const [name, path, signature] of signedFixtures) {
    data[name] = `Fleeting offline fixture: ${path}\n`;
    data[`${name}.sig`] = signature;
  }
  writeFileSync(join(dir, 'assets.json'), JSON.stringify(data));
  writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const [cmd, ...args] = process.argv.slice(2);
const release = { id: 7, tag_name: '${tag}', draft: process.env.FIXTURE_MODE !== 'published', prerelease: false };
const manifest = 'uploaded-manifest.json';
const data = JSON.parse(fs.readFileSync('assets.json'));
if (fs.existsSync(manifest)) data['latest.json'] = fs.readFileSync(manifest, 'utf8');
const entries = Object.entries(data);
const reply = (value) => process.stdout.write(JSON.stringify(value));
if (cmd === 'release') {
  assert.equal(args[0], 'upload');
  assert.equal(args[1], '${tag}');
  assert.ok(release.draft);
  fs.writeFileSync(manifest, process.env.FIXTURE_MODE === 'malformed' ? '{' : fs.readFileSync(args[2]));
} else {
  assert.equal(cmd, 'api');
  const path = args[2].replace('repos/LovelyYuumi/fleeting/', '');
  switch (path) {
    case 'git/matching-refs/tags/${tag}':
      reply([{ ref: 'refs/tags/${tag}', object: { type: 'commit', sha: '${sha}' } }]);
      break;
    case 'releases': reply([[release]]); break;
    case 'releases/7': reply(release); break;
    case 'releases/7/assets':
      reply([entries.map(([name, bytes], index) => ({ id: index + 1, name, size: Buffer.byteLength(bytes),
        state: 'uploaded', browser_download_url: '${tagUrl}/' + name }))]);
      break;
    default: {
      const match = /^releases\\/assets\\/(\\d+)$/.exec(path);
      assert.ok(match);
      assert.ok(args.includes('Accept: application/octet-stream'));
      process.stdout.write(entries[Number(match[1]) - 1][1]);
    }
  }
}
`, { mode: 0o700 });
  const script = fileURLToPath(new URL('./verify-updater-release.mjs', import.meta.url));
  const run = (mode) => spawnSync(process.execPath, [script, 'finalize'], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GH_TOKEN: '', GITHUB_TOKEN: '',
      FIXTURE_MODE: mode, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'LovelyYuumi/fleeting',
      GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: tag,
      RELEASE_ID: '7', PREVIOUS_ASSET_IDS: '[]', TAURI_UPDATER_PUBLIC_KEY: pubkey },
  });

  const success = run('valid');
  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, /10 platform assets and latest\.json/);
  const uploaded = JSON.parse(readFileSync(join(dir, 'uploaded-manifest.json')));
  assert.deepEqual(uploaded.platforms, manifestFixture().platforms);

  rmSync(join(dir, 'uploaded-manifest.json'));
  const malformed = run('malformed');
  assert.equal(malformed.status, 1);
  assert.match(malformed.stderr, /Invalid JSON: latest\.json/);
  const published = run('published');
  assert.equal(published.status, 1);
  assert.match(published.stderr, /Expected an unpublished stable draft/);
});
