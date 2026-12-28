// The admin area, part 3, in a real browser against the LOCAL stack: overview, member search, the member page,
// the emails support can send (read from the local mail catcher), unfinished work, and deleting an account.
// Usage: as for admin-team.mjs. Brings its own team.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { signedInClient } from '../../scripts/local-supabase.mjs';
import { api, checker, leaveTeam, member, ok, openAs, service, sessionOf, sql, stack, teamLogin, tooWide, WEB } from './admin-people.mjs';

const MAIL = process.env.MAIL_URL ?? 'http://127.0.0.1:56324';
const { check, done } = checker();
const [owner, mod, sup, lost, fresh, leaving] = await Promise.all([
  member('qa_owner', 'Asha Rao'), member('qa_mod', 'Ben Ortiz'), member('qa_support', 'Chen Li'),
  member('qa_lost', 'Hana Kovac'), member('qa_fresh', 'Ivo Brandt'), member('qa_leaving', 'Jonas Weber'),
]);
const people = [lost, fresh, leaving].map((p) => `'${p.id}'`).join(',');
const cleanUp = () => sql(`set session_replication_role = replica; delete from public.admin_operations where target_id in (${people}); delete from public.member_suspensions where user_id in (${people}); delete from public.content_reports where target_user_id in (${people});`);
cleanUp();
sql(`update auth.users set email_confirmed_at = null, confirmation_sent_at = null where id = '${fresh.id}'; update auth.users set recovery_sent_at = null where id = '${lost.id}'; update public.profiles set community_terms_accepted_at = now(), bio = 'I repair old radios.' where id in (${people});`);

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const problems = [];
const shot = async (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
const watch = (page) => {
  page.setDefaultTimeout(8_000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/40[0349]|422/.test(m.text()) && !m.location().url.includes(':56399/') && problems.push(m.text().slice(0, 200)));
  return page;
};
const dialog = (page) => page.getByRole('dialog');
const token = async (client) => (await sessionOf(client)).access_token;
/** The newest email to someone that was sent after `since`. */
const mail = async (to, since) => {
  for (let i = 0; i < 20; i++) {
    const { messages } = await (await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json();
    const found = messages.find((m) => new Date(m.Created) >= since);
    if (found) return (await fetch(`${MAIL}/api/v1/message/${found.ID}`)).json();
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('no email arrived');
};

try {
  const [{ client: ownerClient }, { client: modClient }, { client: supClient }] = await Promise.all([teamLogin(owner, 'owner'), teamLogin(mod, 'moderator'), teamLogin(sup, 'support')]);
  const [ownerPage, modPage, supPage] = await Promise.all([ownerClient, modClient, supClient].map(async (c) => watch(await (await openAs(browser, c)).newPage())));

  await check('overview: report line for owners and moderators, member figures only for support', async () => {
    const reporterClient = await signedInClient(stack, lost.email, lost.password);
    ok(await reporterClient.from('content_reports').insert({ target_type: 'profile', target_id: leaving.id, reason: 'impersonation' }));
    await modPage.goto(`${WEB}/admin`);
    await modPage.getByRole('heading', { name: /waiting$/ }).waitFor();
    await shot(modPage, 'overview-desktop');
    await modPage.getByRole('link', { name: 'Open the oldest' }).click();
    await modPage.locator('.adm-detail').waitFor();
    await supPage.goto(`${WEB}/admin`);
    await supPage.getByRole('heading', { name: 'New members per day' }).waitFor();
    assert.equal(await supPage.locator('.adm-day').count(), 0);
  });
  await check('moderator: finds by name, never receives an email address, cannot send emails', async () => {
    const answers = [];
    modPage.on('response', async (r) => r.url().includes('/api/admin/') && answers.push(await r.text().catch(() => '')));
    await modPage.goto(`${WEB}/admin/members`);
    await modPage.getByLabel('Username or name').fill('kovac');
    await modPage.getByRole('link', { name: /qa_lost/ }).click();
    await modPage.getByText('I repair old radios.').waitFor();
    await modPage.getByText('Confirmed', { exact: true }).waitFor();
    assert.equal(await modPage.getByRole('button', { name: /email/ }).count(), 0);
    assert.doesNotMatch(answers.join(), /@sinc\.test/);
    assert.doesNotMatch(modPage.url(), /kovac/);
    const access = await token(modClient);
    assert.deepEqual((await api('members', access, { p_search: lost.email })).body, []);
    assert.equal((await api('send-email', access, { p_user_id: lost.id, p_kind: 'send_password_reset', p_reason: 'a good reason' })).status, 403);
    await modPage.getByRole('link', { name: 'Members', exact: true }).last().click();
    assert.equal(await modPage.getByLabel('Username or name').inputValue(), 'kovac', 'the search is kept');
  });
  await check('support: finds by email, sends a password reset that reaches only the member', async () => {
    await supPage.goto(`${WEB}/admin/members`);
    await supPage.getByLabel(/complete email/).fill(lost.email);
    await supPage.getByRole('link', { name: /qa_lost/ }).click();
    await supPage.getByText(lost.email).waitFor();
    assert.equal(await supPage.getByRole('button', { name: /Warn|Suspend|Delete/ }).count(), 0);
    await shot(supPage, 'member-support');
    const since = new Date(Date.now() - 1_000);
    await supPage.getByRole('button', { name: 'Send password reset email' }).click();
    await dialog(supPage).getByLabel('Note').fill('Wrote from their own address.');
    const [res] = await Promise.all([supPage.waitForResponse(/send-email/), dialog(supPage).getByRole('button', { name: 'Send email' }).click()]);
    assert.deepEqual(await res.json(), { ok: true, unfinished: false });
    await dialog(supPage).waitFor({ state: 'detached' });
    const text = (await mail(lost.email, since)).HTML;
    assert.match(text, /type=recovery/);
    // The local auth service lists port 3000 only and falls back to it; the live one lists the real website.
    assert.match(text, /redirect_to=http:\/\/(localhost:3100|127\.0\.0\.1:3000)"/);
  });
  await check('support: confirmation email for an unconfirmed address', async () => {
    const since = new Date(Date.now() - 1_000);
    await supPage.goto(`${WEB}/admin/members/${fresh.id}`);
    await supPage.getByText('Not confirmed').waitFor();
    assert.equal(await supPage.getByRole('button', { name: /password reset/ }).count(), 0);
    await supPage.getByRole('button', { name: 'Send confirmation email' }).click();
    await dialog(supPage).getByLabel('Note').fill('The first email did not arrive.');
    await dialog(supPage).getByRole('button', { name: 'Send email' }).click();
    await dialog(supPage).waitFor({ state: 'detached' });
    assert.match((await mail(fresh.email, since)).HTML, /type=signup/);
  });
  await check('support passes a member on and sees it in their list', async () => {
    await supPage.getByRole('button', { name: 'Pass to a moderator' }).click();
    await dialog(supPage).getByLabel('What it is about').selectOption('spam');
    await dialog(supPage).getByLabel('Note').fill('Two people complained about messages.');
    await dialog(supPage).getByRole('button', { name: 'Pass on' }).click();
    await dialog(supPage).waitFor({ state: 'detached' });
    await supPage.goto(`${WEB}/admin/reports`);
    await supPage.getByText('Two people complained about messages.').waitFor();
  });
  await check('moderator suspends and lifts from the member page', async () => {
    await modPage.goto(`${WEB}/admin/members/${fresh.id}`);
    await modPage.getByRole('button', { name: 'Suspend', exact: true }).click();
    await dialog(modPage).getByLabel('Reason').fill('Unwanted messages to many members.');
    await dialog(modPage).getByRole('button', { name: /Suspend for 7 days/ }).click();
    await modPage.getByText(/Suspended until/).waitFor();
    await shot(modPage, 'member-moderator');
    await modPage.getByRole('button', { name: 'Lift suspension' }).click();
    await dialog(modPage).getByLabel('Note').fill('Talked to them, it was a mistake.');
    await dialog(modPage).getByRole('button', { name: 'Lift suspension' }).click();
    await modPage.getByText(/Suspended until/).waitFor({ state: 'detached' });
  });
  await check('a step that failed can be run again from the overview, once', async () => {
    const id = randomUUID();
    sql(`insert into public.admin_operations (id, kind, action, target_id, target_username, reason, status, attempts, created_by, request_id) values ('${id}', 'unblock_login', 'lift_suspension', '${lost.id}', 'qa_lost', 'Wrong person', 'failed', 1, '${owner.id}', gen_random_uuid());`);
    sql(`update auth.users set banned_until = now() + interval '1 year' where id = '${lost.id}'`);
    await ownerPage.goto(`${WEB}/admin`);
    await ownerPage.locator('.adm-row').getByText('Unblock the login, @qa_lost').waitFor();
    await shot(ownerPage, 'overview-unfinished');
    await ownerPage.getByRole('button', { name: 'Run again' }).click();
    await dialog(ownerPage).getByRole('button', { name: 'Run again' }).click();
    await ownerPage.locator('.adm-row').getByText('Unblock the login, @qa_lost').waitFor({ state: 'detached' });
    await signedInClient(stack, lost.email, lost.password);
    assert.equal(sql(`select status || attempts from public.admin_operations where id = '${id}'`), 'done2');
  });
  await check('owner deletes an account: name typed, person and files gone, log stays', async () => {
    const client = await signedInClient(stack, leaving.email, leaving.password);
    const path = `posts/${leaving.id}/${randomUUID()}/a.png`;
    ok(await client.storage.from('post-media').upload(path, Buffer.from('iVBORw0KGgo=', 'base64'), { contentType: 'image/png' }));
    await ownerPage.goto(`${WEB}/admin/members/${leaving.id}`);
    await ownerPage.getByRole('button', { name: 'Delete account' }).click();
    await dialog(ownerPage).getByLabel('Reason').fill('Pretends to be a real company.');
    await dialog(ownerPage).getByLabel(/qa_leaving/).fill('qa_leaving');
    await dialog(ownerPage).getByRole('button', { name: 'Delete account' }).click();
    await ownerPage.waitForURL(`${WEB}/admin/members`);
    assert.equal(sql(`select count(*) from auth.users where id = '${leaving.id}'`), '0');
    assert.equal(sql(`select count(*) from storage.objects where name = '${path}'`), '0');
    await ownerPage.goto(`${WEB}/admin/activity`);
    await ownerPage.getByText('@qa_leaving').first().waitFor();
  });
  await check('the last owner cannot delete their own account, not even through the member app', async () => {
    const res = await fetch(`${stack.url}/functions/v1/delete-account`, { method: 'POST', headers: { Authorization: `Bearer ${await token(ownerClient)}`, apikey: stack.anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: 'DELETE' }) });
    assert.equal(res.status, 409, await res.text());
    assert.equal(sql(`select count(*) from auth.users where id = '${owner.id}'`), '1');
  });
  await check('phone and tablet widths, both themes', async () => {
    for (const [width, height, colorScheme] of [[375, 812, 'light'], [768, 1024, 'dark']]) {
      const p = watch(await (await openAs(browser, ownerClient, { viewport: { width, height }, colorScheme })).newPage());
      for (const [path, wait, name] of [['', '.adm-week', 'overview'], ['/members', '.adm-member-row', 'members'], [`/members/${lost.id}`, '.adm-facts', 'member']]) {
        await p.goto(`${WEB}/admin${path}`);
        await p.locator(wait).first().waitFor();
        assert.deepEqual(await tooWide(p), [], `${path} at ${width}`);
        await shot(p, `${name}-${width}`);
      }
      await p.context().close();
    }
  });
  await check('no errors in any browser console', async () => assert.deepEqual(problems, []));
} finally {
  await browser.close();
  cleanUp();
  [owner, mod, sup].forEach(leaveTeam);
}
process.exit(done() ? 1 : 0);
