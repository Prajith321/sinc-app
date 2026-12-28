// The team works on the website only. The app may show a member their own verification, and nothing of the team's side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (dir) => readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && /\.(tsx?|json)$/.test(f.name))
  .map((f) => join(f.parentPath, f.name))
  .map((f) => [relative(root, f).replaceAll('\\', '/'), readFileSync(f, 'utf8')]);
const app = [...read('apps/mobile/src'), ...['app.config.ts', 'package.json', 'eas.json'].map((f) => [`apps/mobile/${f}`, readFileSync(join(root, 'apps/mobile', f), 'utf8')])];
// The shared code is built into the app as well; its database types are gone after the build.
const shared = read('packages/shared/src').filter(([file]) => !file.endsWith('types/database.ts'));

const FORBIDDEN = {
  'an admin database function': /\badmin_[a-z_]+\s*['"`(]/,
  'the admin API of the website': /\/(api\/)?admin\b/,
  'a team role': /\b(verification_team|team_members|admin_private|verification_events|verification_notes)\b/,
  'the service key': /service_role|SERVICE_ROLE/,
  'website admin code': /src\/admin|@\/admin/,
  'a request or a badge written past the member functions': /from\(['"`]verification_|is_verified:/,
};

test('the app was read', () => assert.ok(app.length > 60 && shared.length > 10, `only ${app.length} and ${shared.length} files`));
for (const [what, pattern] of Object.entries(FORBIDDEN)) {
  test(`the app contains no trace of ${what}`, () => {
    assert.deepEqual([...app, ...shared].filter(([, text]) => pattern.test(text)).map(([file, text]) => `${file}: ${text.match(pattern)[0]}`), []);
  });
}
test('no screen of the app is for the team', () => {
  assert.deepEqual(app.map(([file]) => file).filter((f) => f.startsWith('apps/mobile/src/app/') && /admin|verif(ication|y-members)|reviewer|moderat|team/i.test(f)), []);
});
