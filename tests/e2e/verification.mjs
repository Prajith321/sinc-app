// The verified badge from the member's profile to the team and back, in a real browser against the LOCAL stack:
// completion, asking by hand and by itself, questions, approval, decline, removal, reviewers and what they may not see.
// Usage: as for admin-team.mjs. Brings its own people.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { api, checker, leaveTeam, member, ok, openAs, service, sessionOf, signedIn, sql, teamLogin, tooWide, WEB } from './admin-people.mjs';

const { check, done } = checker();
const people = await Promise.all([member('qa_vowner', 'Asha Rao'), member('qa_vreviewer', 'Noor Haddad'), member('qa_vasker', 'Bela Nair'), member('qa_vauto', 'Ivo Marsh'), member('qa_vplain', 'Dara Quinn')]);
const [owner, reviewer, asker, auto, plain] = people;
const members = `('${asker.id}', '${auto.id}')`;
const cleanUp = () => sql(`set session_replication_role = replica;
  delete from public.verification_events where request_id in (select id from public.verification_requests where user_id in ${members});
  delete from public.verification_requests where user_id in ${members}; delete from public.verification_preferences where user_id in ${members};
  delete from public.member_notices where user_id in ${members};
  update public.profiles set is_verified = false, role = 'Member', profession_type = null, skills = '{}', domains = '{}', location_city = null, location_country = null where id in ${members};
  update public.user_private_details set location_city = null, location_country = null where user_id in ${members};
  update admin_private.verification_settings set mode = 'both';`);
const wholeProfile = { role: 'Product designer', profession_type: 'professional', skills: ['Figma', 'Research', 'Writing'], domains: ['design'] };
cleanUp();

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const shot = async (page, name) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
const problems = [];
const watch = (page) => {
  page.on('console', (m) => m.type() === 'error' && problems.push(`${m.text()} on ${page.url()}`));
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url().split('?')[0]}`));
  page.setDefaultTimeout(10_000);
  return page;
};
const requestOf = (person) => sql(`select status || '|' || source from public.verification_requests where user_id = '${person.id}' order by created_at`);
const card = (page) => page.locator('.verification-card[data-status]');
const badge = (scope) => scope.getByRole('img', { name: 'Verified member' });
/** Fills in the reason of the open dialog and confirms. */
const decide = async (page, open, confirm, text, label) => {
  await page.locator('.adm-decide').getByRole('button', { name: open, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(label).fill(text);
  await dialog.getByRole('button', { name: confirm, exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
};
/** The notice in front of the member's page. */
const readNotice = async (page, text) => {
  const notice = page.getByRole('dialog');
  await notice.getByText(text).waitFor();
  await notice.getByRole('button', { name: 'I understand' }).click();
  await notice.waitFor({ state: 'detached' });
};

try {
  const [{ client: ownerClient }, { client: reviewerClient }] = await Promise.all([teamLogin(owner, 'owner'), teamLogin(reviewer, 'verification_team')]);
  const [askerClient, autoClient, plainClient] = await Promise.all([signedIn(asker), signedIn(auto), signedIn(plain)]);
  const mine = watch(await (await openAs(browser, askerClient)).newPage());

  await check('an incomplete profile: what is missing is listed, and nothing can be asked', async () => {
    await mine.goto(`${WEB}/profile`);
    await card(mine).getByText('Profile completion: 0%').waitFor();
    assert.equal(await card(mine).locator('.incomplete-sec-pill').count(), 5);
    assert.equal(await mine.getByRole('button', { name: 'Request verification' }).count(), 0);
    await shot(mine, 'member-incomplete');
    const { error } = await askerClient.rpc('request_verification', { p_consent: true });
    assert.equal(error?.hint, 'incomplete');
    await card(mine).getByRole('button', { name: /Skills/ }).click();
    await mine.getByText('Step 4 of 8').first().waitFor();
  });
  await check('a complete profile: consent first, one request, still there after a reload', async () => {
    ok(await askerClient.from('profiles').update(wholeProfile).eq('id', asker.id));
    ok(await askerClient.from('user_private_details').update({ location_city: 'Pune', location_country: 'India' }).eq('user_id', asker.id));
    await mine.goto(`${WEB}/profile`);
    await card(mine).getByText('Profile completion: 100%').waitFor();
    assert.equal(requestOf(asker), '', 'complete is not the same as asked');
    const ask = card(mine).getByRole('button', { name: 'Request verification' });
    assert.ok(await ask.isDisabled());
    await card(mine).getByLabel('I agree that the SINC team reviews my profile').check();
    await shot(mine, 'member-eligible');
    await ask.click();
    await card(mine).getByText('Your request was sent').waitFor();
    await Promise.all([1, 2, 3].map(() => askerClient.rpc('request_verification', { p_consent: true })));
    assert.equal(requestOf(asker), 'pending|manual');
    await mine.reload();
    await card(mine).getByText('Your request was sent').waitFor();
    await shot(mine, 'member-pending');
  });
  await check('by itself: switched on by the member, sent once when the profile is complete, not again after edits', async () => {
    const page = watch(await (await openAs(browser, autoClient)).newPage());
    await page.goto(`${WEB}/profile`);
    await card(page).getByLabel(/Send my request when my profile is complete/).click();
    await page.waitForFunction(() => document.querySelector('.verification-check input')?.checked);
    ok(await autoClient.from('profiles').update(wholeProfile).eq('id', auto.id));
    assert.equal(requestOf(auto), '');
    ok(await autoClient.from('user_private_details').update({ location_city: 'Oslo', location_country: 'Norway' }).eq('user_id', auto.id));
    await Promise.all(['Writer', 'Editor', 'Author'].map((role) => autoClient.from('profiles').update({ role }).eq('id', auto.id)));
    assert.equal(requestOf(auto), 'pending|automatic');
    await page.reload();
    await readNotice(page, /complete/);
    await card(page).getByText('when your profile was complete').waitFor();
    await page.context().close();
  });

  const work = watch(await (await openAs(browser, reviewerClient)).newPage());
  await check('a reviewer: lands on the queue, sees what is new, and no other part of the admin area', async () => {
    await work.goto(`${WEB}/admin`);
    await work.waitForURL('**/admin/verification');
    await work.getByRole('heading', { name: 'New for you' }).waitFor();
    await work.locator('.adm-request', { hasText: '@qa_vasker' }).waitFor();
    assert.deepEqual((await work.locator('.adm-nav a').evaluateAll((all) => all.map((a) => a.getAttribute('href')))).filter((h) => h.startsWith('/admin')).sort(), ['/admin/activity', '/admin/verification']);
    assert.equal(await work.getByRole('link', { name: 'Reviewers and settings' }).count(), 0);
    for (const path of ['members', 'reports', 'words', 'team', 'verification/team']) {
      await work.goto(`${WEB}/admin/${path}`);
      await work.getByText('Your role cannot open this').waitFor().catch(() => assert.fail(`${path} is open`));
    }
    const token = (await sessionOf(reviewerClient)).access_token;
    for (const [call, body] of [['members', { p_search: 'qa', p_before: null, p_before_id: null }], ['team', {}], ['change-role', { p_user_id: reviewer.id, p_role: 'owner', p_reason: 'let me' }], ['verification-mode', { p_mode: 'manual' }], ['verification-assign', { p_id: sql(`select id from public.verification_requests where user_id = '${asker.id}'`), p_user_id: owner.id }]]) {
      assert.equal((await api(call, token, body)).status, 403, call);
    }
  });
  await check('review: start, a note only the team sees, a question', async () => {
    await work.goto(`${WEB}/admin/verification`);
    await work.getByLabel('Username or name').fill('qa_vasker');
    await work.locator('.adm-request', { hasText: '@qa_vauto' }).waitFor({ state: 'detached' });
    await work.locator('.adm-request', { hasText: '@qa_vasker' }).click();
    await shot(work, 'review');
    await work.locator('.adm-decide').getByRole('button', { name: 'Start review' }).click();
    await work.locator('.adm-request-head').getByText('Under review').waitFor();
    await decide(work, 'Add a note', 'Save note', 'Internal: compare with the portfolio.', 'Note');
    await work.getByText('Internal: compare with the portfolio.').waitFor();
    await decide(work, 'Ask for information', 'Send question', 'Which of the linked projects are yours?', 'What you need to know');
    assert.equal(requestOf(asker), 'needs_info|manual');
  });
  await check('the member reads the question, never the note, and answers it', async () => {
    await mine.goto(`${WEB}/profile`);
    await readNotice(mine, 'Which of the linked projects are yours?');
    await card(mine).getByText('The SINC team has a question').waitFor();
    const all = JSON.stringify([ok(await askerClient.rpc('my_verification')), (await askerClient.from('verification_requests').select('*')).data, (await askerClient.from('verification_events').select('*')).data, (await askerClient.from('verification_events').select('*')).error?.code]);
    assert.ok(!all.includes('portfolio.') && !all.includes('qa_vreviewer') && !all.includes(reviewer.id), all);
    await card(mine).getByLabel('Your answer').fill('The first two, I made them in 2025.');
    await shot(mine, 'member-question');
    await card(mine).getByRole('button', { name: 'Send answer' }).click();
    await card(mine).getByText('The SINC team is reviewing your profile').waitFor();
    assert.equal(requestOf(asker), 'in_review|manual');
  });
  const other = watch(await (await openAs(browser, plainClient)).newPage());
  await check('approved: the badge is next to the name for everyone, and the member is told', async () => {
    await other.goto(`${WEB}/profile/${asker.id}`);
    await other.getByRole('heading', { level: 1, name: /Bela Nair/ }).waitFor();
    assert.equal(await badge(other).count(), 0);
    await work.reload();
    await work.getByText('The first two, I made them in 2025.').first().waitFor();
    await shot(work, 'review-answered');
    await decide(work, 'Approve', 'Approve', 'Portfolio and profile match.', 'How you checked');
    await work.locator('.adm-request-head').getByText('Has the badge').waitFor();
    assert.equal(sql(`select is_verified from public.profiles where id = '${asker.id}'`), 't');
    await other.reload();
    await badge(other.getByRole('heading', { level: 1, name: /Bela Nair/ })).waitFor();
    await shot(other, 'badge-profile');
    await mine.goto(`${WEB}/profile`);
    await readNotice(mine, /verified/i);
    await card(mine).getByText('You are verified').waitFor();
    await shot(mine, 'member-approved');
  });

  const lead = watch(await (await openAs(browser, ownerClient)).newPage());
  await check('an owner: overview figures open the lists they count', async () => {
    await lead.goto(`${WEB}/admin`);
    await lead.locator('.adm-verify .adm-share-key a').waitFor();
    const verified = sql('select count(*) from public.profiles where is_verified');
    assert.equal((await lead.locator('.adm-verify .adm-share-key a').innerText()).replace(/\D/g, ''), verified);
    await lead.locator('.adm-verify').scrollIntoViewIfNeeded();
    await shot(lead, 'owner-overview');
    await lead.locator('.adm-verify .adm-share-key a').click();
    await lead.waitForURL('**/admin/verification?show=approved');
    await lead.locator('.adm-request', { hasText: '@qa_vasker' }).waitFor();
  });
  await check('an owner assigns a request; the reviewer sees it as new and declines it', async () => {
    await lead.goto(`${WEB}/admin/verification?show=unassigned`);
    await lead.locator('.adm-request', { hasText: '@qa_vauto' }).click();
    await lead.locator('.adm-decide').getByRole('button', { name: 'Assign' }).click();
    await lead.getByRole('dialog').getByLabel('Reviewer').selectOption({ label: await lead.getByRole('dialog').locator('option', { hasText: '@qa_vreviewer' }).innerText() });
    await lead.getByRole('dialog').getByRole('button', { name: 'Assign' }).click();
    await lead.getByRole('dialog').waitFor({ state: 'detached' });
    await work.goto(`${WEB}/admin/verification?show=mine`);
    await work.locator('.adm-news').getByText('was assigned to you').waitFor();
    await work.locator('.adm-request', { hasText: '@qa_vauto' }).click();
    await decide(work, 'Decline', 'Decline', 'The profile does not show who you are yet.', 'Reason');
    assert.equal(requestOf(auto), 'declined|automatic');
    const page = watch(await (await openAs(browser, autoClient)).newPage());
    await page.goto(`${WEB}/profile`);
    await readNotice(page, 'The profile does not show who you are yet.');
    await card(page).getByText(/You can ask again from/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Request verification' }).count(), 0);
    assert.equal((await autoClient.rpc('request_verification', { p_consent: true })).error?.hint, 'wait');
    await shot(page, 'member-declined');
    sql(`set session_replication_role = replica; update public.verification_requests set decided_at = now() - interval '8 days' where user_id = '${auto.id}';`);
    await page.reload();
    await card(page).getByLabel('I agree that the SINC team reviews my profile').check();
    await card(page).getByRole('button', { name: 'Request verification' }).click();
    await card(page).getByText('Your request was sent').waitFor();
    assert.equal(requestOf(auto), 'declined|automatic\npending|manual', 'the first decision stays');
    await page.context().close();
  });
  await check('reviewers and settings: workload, the way requests are sent', async () => {
    await lead.goto(`${WEB}/admin/verification/team`);
    const row = lead.locator('.adm-reviewer', { hasText: '@qa_vreviewer' });
    await row.waitFor();
    assert.match(await row.innerText(), /Approved\s*1[\s\S]*Declined\s*1/);
    await shot(lead, 'reviewers');
    await lead.getByRole('button', { name: /Only by hand/ }).click();
    await lead.getByRole('dialog').getByRole('button', { name: 'Change' }).click();
    await lead.getByRole('dialog').waitFor({ state: 'detached' });
    assert.equal(sql('select mode from admin_private.verification_settings'), 'manual');
  });
  await check('an owner removes the badge: gone for everyone, explained to the member, all of it in the history', async () => {
    await lead.goto(`${WEB}/admin/verification?show=approved`);
    await lead.locator('.adm-request', { hasText: '@qa_vasker' }).click();
    await decide(lead, 'Remove the badge', 'Remove the badge', 'The account changed hands.', 'Reason');
    await other.reload();
    await other.getByRole('heading', { level: 1, name: /Bela Nair/ }).waitFor();
    await other.waitForLoadState('networkidle');
    assert.equal(await badge(other).count(), 0);
    await mine.goto(`${WEB}/profile`);
    await readNotice(mine, 'The account changed hands.');
    await card(mine).getByText('Your badge was removed').waitFor();
    assert.equal(sql(`select string_agg(event, ',' order by e.created_at) from public.verification_events e join public.verification_requests r on r.id = e.request_id where r.user_id = '${asker.id}'`), 'submitted,started,note,info_requested,info_sent,approved,revoked');
  });
  await check('a member cannot give the badge to anyone, change a request, or call the team\'s functions', async () => {
    const id = sql(`select id from public.verification_requests where user_id = '${asker.id}'`);
    await askerClient.from('profiles').update({ is_verified: true }).eq('id', asker.id);
    await askerClient.from('verification_requests').update({ status: 'approved' }).eq('id', id);
    await askerClient.from('verification_requests').insert({ user_id: asker.id, status: 'approved' });
    await askerClient.from('verification_requests').delete().eq('id', id);
    const { data, error } = await askerClient.rpc('admin_verification_decide', { p_id: id, p_decision: 'approve', p_message: null, p_note: 'me' });
    assert.ok(error || (data.ok === false && data.code === 'not_found'), JSON.stringify(data));
    assert.equal(requestOf(asker), 'revoked|manual');
    assert.equal(sql(`select is_verified from public.profiles where id = '${asker.id}'`), 'f');
    assert.deepEqual((await plainClient.from('verification_requests').select('id')).data ?? [], []);
  });
  for (const [name, width, height, theme] of [['phone', 375, 740, 'dark'], ['tablet', 768, 1024, 'light'], ['desktop', 1440, 900, 'dark']]) {
    await check(`${name} (${width} px, ${theme}): nothing sticks out`, async () => {
      sql(`update public.profiles set appearance = '${theme}' where id in ('${owner.id}', '${asker.id}')`);
      const [adminContext, memberContext] = await Promise.all([ownerClient, askerClient].map((c) => openAs(browser, c, { viewport: { width, height }, colorScheme: theme })));
      const page = watch(await adminContext.newPage());
      const item = sql(`select id from public.verification_requests where user_id = '${asker.id}'`);
      for (const [path, ready] of [['?show=all', '.adm-request'], [`?show=all&item=${item}`, '.adm-decide'], ['/team', '.adm-reviewer']]) {
        await page.goto(`${WEB}/admin/verification${path}`);
        await page.locator(ready).first().waitFor();
        assert.deepEqual(await tooWide(page), [], path);
        await shot(page, `${name}-${ready.slice(1)}`);
      }
      const own = watch(await memberContext.newPage());
      await own.goto(`${WEB}/profile`);
      await card(own).waitFor();
      assert.deepEqual(await tooWide(own), []);
      await shot(own, `${name}-member`);
      await Promise.all([adminContext.close(), memberContext.close()]);
    });
  }
  await check('no browser errors on the way', () => assert.deepEqual([...new Set(problems)].filter((p) => !p.includes('/api/admin/')), []));
} finally {
  await browser.close();
  cleanUp();
  people.forEach(leaveTeam);
  ok(await service.from('profiles').update({ appearance: 'system' }).in('id', people.map((p) => p.id)));
}
process.exit(done() ? 1 : 0);
