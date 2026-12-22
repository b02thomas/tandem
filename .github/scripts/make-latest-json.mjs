// Builds the signed updater manifest from the release assets staged by the build jobs.
// Usage: RELEASE_TAG=v0.2.18 GITHUB_REPOSITORY=b02thomas/tandem node .github/scripts/make-latest-json.mjs release-assets
import fs from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] ?? 'release-assets';
const tag = process.env.RELEASE_TAG;
const repo = process.env.GITHUB_REPOSITORY;
if (!tag) throw new Error('RELEASE_TAG is required');
if (!repo) throw new Error('GITHUB_REPOSITORY is required');
const version = tag.replace(/^v/, '');
const base = `https://github.com/${repo}/releases/download/${tag}`;

// Updater artifact per platform key, matching the names the build jobs stage.
const platforms = {
  'darwin-aarch64': 'Tandem-macos-arm64.app.tar.gz',
  'darwin-x86_64': 'Tandem-macos-x64.app.tar.gz',
  'windows-x86_64': 'Tandem-windows-x64-setup.exe',
  'linux-x86_64': 'Tandem-linux-x64.AppImage',
};

const entries = {};
for (const [platform, file] of Object.entries(platforms)) {
  const asset = path.join(dir, file);
  const sigPath = `${asset}.sig`;
  if (!fs.existsSync(asset) || !fs.existsSync(sigPath)) continue;
  const signature = fs.readFileSync(sigPath, 'utf8').trim();
  const decoded = Buffer.from(signature, 'base64').toString('utf8');
  if (!decoded.startsWith('untrusted comment:')) {
    throw new Error(`unexpected signature format in ${sigPath}`);
  }
  entries[platform] = { signature, url: `${base}/${file}` };
}

// The release is anchored on the macOS arm64 build; other platforms join when their build succeeded.
if (!entries['darwin-aarch64']) {
  throw new Error(`missing ${platforms['darwin-aarch64']} (or its .sig) in ${dir}`);
}

const manifest = {
  version,
  notes: `Tandem ${tag}`,
  pub_date: new Date().toISOString(),
  platforms: entries,
};
fs.writeFileSync(path.join(dir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`latest.json for ${version}: ${Object.keys(entries).join(', ')}`);
