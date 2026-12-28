// Builds the Android test app against the live project and checks the finished file. Windows, for testers only:
// it is signed with the public debug key and cannot go to Google Play. Shares nothing.
// Usage: node scripts/android-test-build.mjs            build, then check
//        node scripts/android-test-build.mjs --check    only check the file that is there
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import dotenv from 'dotenv';

const root = join(import.meta.dirname, '..');
const android = join(root, 'apps/mobile/android');
const apk = join(android, 'app/build/outputs/apk/release/app-release.apk');
const sdk = process.env.ANDROID_HOME ?? join(homedir(), 'AppData/Local/Android/Sdk');
const live = dotenv.parse(readFileSync(join(root, '.env')));
const url = live.NEXT_PUBLIC_SUPABASE_URL;
const key = live.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const web = 'https://web.sincommunity.in';
const stop = (why) => {
  console.error(`STOPPED: ${why}`);
  process.exit(1);
};
if (!url?.startsWith('https://')) stop('.env has no live NEXT_PUBLIC_SUPABASE_URL');
if (!key?.startsWith('sb_publishable_')) stop('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env is not a publishable key');

if (!process.argv.includes('--check')) {
  console.log('Building the Android test app. This takes several minutes.');
  // --rerun: Gradle does not notice changed EXPO_PUBLIC_* values by itself.
  const built = spawnSync(`"${join(android, 'gradlew.bat')}"`, [':app:createBundleReleaseJsAndAssets', '--rerun', 'assembleRelease', '--console=plain'], {
    cwd: android,
    shell: true,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', ANDROID_HOME: sdk, EXPO_PUBLIC_SUPABASE_URL: url, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key, EXPO_PUBLIC_WEB_URL: web },
  });
  if (built.status !== 0) stop('the build failed; the reason is above');
}

if (!existsSync(apk)) stop('there is no app file yet');
const folder = mkdtempSync(join(tmpdir(), 'sinc-apk-'));
execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', apk, '-C', folder, 'assets/index.android.bundle']);
const code = readFileSync(join(folder, 'assets/index.android.bundle'), 'latin1');
rmSync(folder, { recursive: true });
const tools = join(sdk, 'build-tools');
const newest = readdirSync(tools).filter((v) => /^[\d.]+$/.test(v)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
const about = execFileSync(join(tools, newest, 'aapt.exe'), ['dump', 'badging', apk], { encoding: 'utf8', maxBuffer: 1 << 26 });
const [, id, build, version] = about.match(/^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/);
const wanted = JSON.parse(readFileSync(join(root, 'apps/mobile/package.json'), 'utf8')).version;

const checks = {
  [`version is ${wanted}`]: version === wanted,
  'talks to the live project and website': code.includes(url) && code.includes(key) && code.includes(web),
  'has no address of this computer': !code.includes('127.0.0.1:56321') && !code.includes('localhost:3100'),
  'has no secret key or database address': !Object.entries(live).some(([name, value]) => /SECRET|DATABASE_URL|DIRECT_URL/.test(name) && value && code.includes(value)),
};
for (const [name, good] of Object.entries(checks)) console.log(good ? 'PASS' : 'FAIL', name);
console.log(`\n${id} ${version} (${build})\n${apk}\nSHA-256 ${createHash('sha256').update(readFileSync(apk)).digest('hex')}`);
if (Object.values(checks).includes(false)) stop('do not hand out this file');
