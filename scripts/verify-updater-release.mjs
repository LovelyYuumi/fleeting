import { execFileSync, spawn } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = 'LovelyYuumi/fleeting';
const releasesUrl = `https://github.com/${repo}/releases`;
const endpoint = `${releasesUrl}/latest/download/latest.json`;
const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function json(text, label) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON: ${label}`);
  }
}

function base64(value, label, size) {
  const bytes = Buffer.from(value ?? '', 'base64');
  requireThat(bytes.length > 0 && bytes.toString('base64') === value &&
    (size === undefined || bytes.length === size), `Invalid base64: ${label}`);
  return bytes;
}

function minisignLines(value, label) {
  return new TextDecoder('utf-8', { fatal: true }).decode(base64(value, label))
    .replace(/\r?\n$/, '').split(/\r?\n/);
}

export function updaterKey(value) {
  const [comment, data, ...remaining] = minisignLines(value, 'TAURI_UPDATER_PUBLIC_KEY');
  const bytes = base64(data, 'minisign public key', 42);
  requireThat(comment.startsWith('untrusted comment: ') && remaining.length === 0 &&
    bytes.subarray(0, 2).toString() === 'Ed', 'Invalid Tauri updater public key');
  return {
    id: bytes.subarray(2, 10),
    key: createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x: bytes.subarray(10).toString('base64url') },
      format: 'jwk',
    }),
  };
}

export function updaterOverlay(pubkey) {
  updaterKey(pubkey);
  return {
    bundle: { createUpdaterArtifacts: true, macOS: { signingIdentity: '-' } },
    plugins: { updater: {
      pubkey,
      endpoints: [endpoint],
      requireSignedVersion: true,
      windows: { installMode: 'passive' },
    } },
  };
}

export function releaseVersion(pkg, tauri, refType, refName, event) {
  const { version } = pkg;
  requireThat(typeof version === 'string' && stableVersion.test(version), 'package.json needs a stable X.Y.Z version');
  requireThat(tauri.version === version, 'Tauri config version does not match package.json');
  const tag = `v${version}`;
  requireThat(refType === 'tag' ? refName === tag : refType === 'branch' && event === 'workflow_dispatch',
    `Expected tag ${tag} or a manual branch run`);
  return { version, tag };
}

export function releaseFiles(version) {
  // tauri-action v0.6.2 build.ts + getAssetName: only app archives and their sigs
  // gain an arch suffix; WiX defaults to en-US. The signed macOS filename has no suffix.
  const payloads = [
    { name: 'Fleeting_aarch64.app.tar.gz', signedName: 'Fleeting.app.tar.gz', targets: ['darwin-aarch64', 'darwin-aarch64-app'] },
    { name: 'Fleeting_x64.app.tar.gz', signedName: 'Fleeting.app.tar.gz', targets: ['darwin-x86_64', 'darwin-x86_64-app'] },
    { name: `Fleeting_${version}_x64_en-US.msi`, targets: ['windows-x86_64', 'windows-x86_64-msi'] },
    { name: `Fleeting_${version}_x64-setup.exe`, targets: ['windows-x86_64-nsis'] },
  ];
  const names = [
    `Fleeting_${version}_aarch64.dmg`, `Fleeting_${version}_x64.dmg`,
    ...payloads.flatMap(({ name }) => [name, `${name}.sig`]),
  ];
  return { payloads, names };
}

function downloadUrl(tag, name) {
  return `${releasesUrl}/download/${tag}/${name}`;
}

export function verifiedAsset(assets, tag, name, previousIds = []) {
  const matches = assets.filter((asset) => asset.name === name);
  const [asset] = matches;
  requireThat(matches.length === 1 && asset.state === 'uploaded' && Number.isSafeInteger(asset.id) &&
    asset.id > 0 && Number.isSafeInteger(asset.size) && asset.size > 0, `Missing or invalid release asset: ${name}`);
  requireThat(!previousIds.includes(asset.id), `Asset was not replaced by this release run: ${name}`);
  // Drafts without an existing tag can expose an untagged-* URL. Write the eventual tag URL.
  const canonical = asset.browser_download_url?.replace(/\/download\/untagged-[\w-]+\//, `/download/${tag}/`);
  requireThat(canonical === downloadUrl(tag, name), `Unexpected GitHub asset URL: ${name}`);
  return asset;
}

export async function verifyPayload({ asset, signedName, signature, version, publicKey, chunks }) {
  // Tauri v2 writes a base64-wrapped Minisign ED signature (prehashed BLAKE2b + Ed25519).
  const label = `${asset.name}.sig`;
  const [comment, encoded, trusted, global, ...remaining] = minisignLines(signature, label);
  const sig = base64(encoded, label, 74);
  const globalSig = base64(global, label, 64);
  const trustedPrefix = 'trusted comment: ';
  requireThat(comment.startsWith('untrusted comment: ') && trusted.startsWith(trustedPrefix) &&
    remaining.length === 0 && sig.subarray(0, 2).toString() === 'ED' &&
    sig.subarray(2, 10).equals(publicKey.id), `Invalid signature format or signing key: ${label}`);
  const signedBytes = sig.subarray(10);
  const trustedComment = trusted.slice(trustedPrefix.length);
  requireThat(verify(null, Buffer.concat([signedBytes, Buffer.from(trustedComment)]), publicKey.key, globalSig),
    `Invalid signed comment: ${label}`);
  const fields = trustedComment.split('\t');
  for (const [key, value] of [['file', signedName], ['version', version]]) {
    const matches = fields.filter((field) => field.startsWith(`${key}:`));
    requireThat(matches.length === 1 && matches[0] === `${key}:${value}`, `Wrong signed ${key}: ${label}`);
  }
  const hash = createHash('blake2b512');
  let size = 0;
  for await (const chunk of chunks()) {
    hash.update(chunk);
    size += chunk.length;
  }
  requireThat(size === asset.size && verify(null, hash.digest(), publicKey.key, signedBytes),
    `Invalid signature for uploaded bytes: ${asset.name}`);
}

export function verifyManifest(text, expected) {
  const manifest = json(text, 'latest.json');
  requireThat(manifest?.version === expected.version, 'Wrong latest.json version');
  requireThat(manifest.notes === expected.notes && manifest.pub_date === expected.pub_date, 'Wrong latest.json metadata');
  const platforms = manifest.platforms;
  requireThat(platforms && Object.keys(platforms).length === Object.keys(expected.platforms).length,
    'Wrong latest.json platform coverage');
  for (const [target, entry] of Object.entries(expected.platforms)) {
    requireThat(platforms[target]?.url === entry.url && platforms[target]?.signature === entry.signature,
      `Wrong latest.json URL or signature: ${target}`);
  }
}

const downloadArgs = ['-H', 'Accept: application/octet-stream', '--allow-escape-sequences'];
const assetPath = (id) => `releases/assets/${id}`;
const apiArgs = (path, args) => ['api', '--hostname', 'github.com', `repos/${repo}/${path}`, ...args];

function gh(args, label) {
  try {
    return execFileSync('gh', args, { maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    throw new Error(`GitHub request failed: ${label}`);
  }
}

function api(path, ...args) {
  return json(gh(apiArgs(path, args), path), path);
}

function allPages(path) {
  return api(path, '--paginate', '--slurp').flat();
}

function download(asset) {
  const bytes = gh(apiArgs(assetPath(asset.id), downloadArgs), asset.name);
  requireThat(bytes.length === asset.size, `Unexpected download size: ${asset.name}`);
  return bytes.toString('utf8');
}

async function* streamAsset(asset) {
  const child = spawn('gh', apiArgs(assetPath(asset.id), downloadArgs), { stdio: ['ignore', 'pipe', 'ignore'] });
  const exited = new Promise((resolve) => {
    child.once('error', () => resolve(false));
    child.once('close', (code) => resolve(code === 0));
  });
  yield* child.stdout;
  requireThat(await exited, `GitHub download failed: ${asset.name}`);
}

function gitTagCommit(tag) {
  let object = api(`git/matching-refs/tags/${tag}`).find(({ ref }) => ref === `refs/tags/${tag}`)?.object;
  if (!object) return undefined;
  for (let depth = 0; object.type === 'tag' && depth < 8; depth++) {
    object = api(`git/tags/${object.sha}`).object;
  }
  requireThat(object.type === 'commit', `Tag ${tag} does not point to a commit`);
  return object.sha;
}

function assertTag(tag, sha) {
  const commit = gitTagCommit(tag);
  requireThat(commit === sha || (!commit && process.env.GITHUB_REF_TYPE === 'branch'),
    `GitHub tag ${tag} does not point to this checkout`);
  return commit !== undefined;
}

function findRelease(releases, tag) {
  const matches = releases.filter((release) => release.tag_name === tag);
  requireThat(matches.length <= 1, `Multiple releases found for ${tag}`);
  return matches[0];
}

function assertDraft(release, tag, sha, tagExists) {
  requireThat(Number.isSafeInteger(release?.id) && release.id > 0 && release.tag_name === tag &&
    release.draft === true && release.prerelease === false, `Expected an unpublished stable draft for ${tag}`);
  requireThat(tagExists || release.target_commitish === sha, `Draft ${tag} targets another commit`);
}

function assertNewer(releases, version) {
  const parts = version.split('.').map(BigInt);
  for (const { tag_name, draft, prerelease } of releases) {
    const prior = tag_name.replace(/^v/, '');
    if (draft || prerelease || !stableVersion.test(prior)) continue;
    const difference = prior.split('.').map((part, i) => parts[i] - BigInt(part)).find((delta) => delta !== 0n);
    requireThat(difference > 0n, `Cannot promote ${version} over published ${tag_name}`);
  }
}

function releaseNotes(tag) {
  const heading = `## [${tag.slice(1)}] - `;
  const section = readFileSync('CHANGELOG.md', 'utf8').split(/\r?\n(?=## \[)/)
    .find((part) => part.startsWith(heading));
  const changes = section?.split(/\r?\n/).slice(1).join('\n').trim();
  return `## Fleeting ${tag}${changes ? `\n\n${changes}` : ''}

### Quick Install / 一键安装

**macOS (Apple Silicon & Intel)**
\`\`\`bash
curl -fsSL https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.sh | bash
\`\`\`

**Windows (PowerShell)**
\`\`\`powershell
irm https://raw.githubusercontent.com/LovelyYuumi/fleeting/main/scripts/install.ps1 | iex
\`\`\`

Or download the installer below (\`.dmg\` for macOS, \`.exe\` / \`.msi\` for Windows).`;
}

async function main([mode, path]) {
  const env = process.env;
  requireThat(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === repo, 'Release command is only for Fleeting CI');
  const pubkey = env.TAURI_UPDATER_PUBLIC_KEY?.trim();
  if (mode === 'overlay') {
    writeFileSync(path, JSON.stringify(updaterOverlay(pubkey)), { flag: 'wx' });
    return;
  }
  requireThat(mode === 'prepare' || mode === 'finalize', 'Expected prepare, overlay, or finalize');
  const publicKey = updaterKey(pubkey);
  const { version, tag } = releaseVersion(json(readFileSync('package.json'), 'package.json'),
    json(readFileSync('src-tauri/tauri.conf.json'), 'tauri.conf.json'),
    env.GITHUB_REF_TYPE, env.GITHUB_REF_NAME, env.GITHUB_EVENT_NAME);
  const sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const tagExists = assertTag(tag, sha);
  const releases = allPages('releases');
  let release = findRelease(releases, tag);

  if (mode === 'prepare') {
    release ??= api('releases', '-X', 'POST', '-F', 'draft=true', '-F', 'prerelease=false',
      '-f', `tag_name=${tag}`, '-f', `target_commitish=${sha}`, '-f', `name=Fleeting ${tag}`, '-f', `body=${releaseNotes(tag)}`);
    assertDraft(release, tag, sha, tagExists);
    const ids = allPages(`releases/${release.id}/assets`).map(({ id }) => id);
    appendFileSync(env.GITHUB_OUTPUT, `tag=${tag}\nrelease-id=${release.id}\nprevious-assets=${JSON.stringify(ids)}\n`);
    return;
  }

  const assertSameDraft = (candidate, stillTagged) => {
    assertDraft(candidate, tag, sha, stillTagged);
    requireThat(String(candidate.id) === env.RELEASE_ID, 'Release ID changed after preparation');
  };
  assertSameDraft(release, tagExists);
  const willPublish = env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF_TYPE === 'tag';
  if (willPublish) assertNewer(releases, version);
  const previousIds = json(env.PREVIOUS_ASSET_IDS, 'previous release asset IDs');
  requireThat(Array.isArray(previousIds) && previousIds.every(Number.isSafeInteger), 'Invalid previous release asset IDs');
  const listAssets = () => allPages(`releases/${release.id}/assets`);
  const assets = listAssets();
  const { payloads, names } = releaseFiles(version);
  const byName = new Map(names.map((name) => [name, verifiedAsset(assets, tag, name, previousIds)]));
  const platforms = {};
  for (const { name, signedName = name, targets } of payloads) {
    const asset = byName.get(name);
    const signature = download(byName.get(`${name}.sig`));
    await verifyPayload({ asset, signedName, signature, version, publicKey, chunks: () => streamAsset(asset) });
    for (const target of targets) platforms[target] = { url: downloadUrl(tag, name), signature };
  }
  const manifest = { version, notes: release.body ?? '', pub_date: new Date().toISOString(), platforms };
  const manifestJson = JSON.stringify(manifest, null, 2);
  assertSameDraft(api(`releases/${release.id}`), tagExists);
  const dir = mkdtempSync(join(tmpdir(), 'fleeting-updater-'));
  try {
    const file = join(dir, 'latest.json');
    writeFileSync(file, manifestJson);
    gh(['release', 'upload', tag, file, '--clobber', '--repo', repo], `upload latest.json for ${tag}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const uploaded = verifiedAsset(listAssets(), tag, 'latest.json', assets.map(({ id }) => id));
  const downloadedManifest = download(uploaded);
  verifyManifest(downloadedManifest, manifest);
  requireThat(downloadedManifest === manifestJson, 'Uploaded latest.json differs from the generated manifest');
  const finalReleases = allPages('releases');
  assertSameDraft(findRelease(finalReleases, tag), assertTag(tag, sha));
  if (willPublish) assertNewer(finalReleases, version);
  const finalAssets = listAssets();
  for (const checked of [...byName.values(), uploaded]) {
    requireThat(verifiedAsset(finalAssets, tag, checked.name).id === checked.id,
      `Release asset changed during verification: ${checked.name}`);
  }
  console.log(`Verified ${tag}: ${names.length} platform assets and latest.json on draft ${release.id}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
