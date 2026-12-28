// The overview figures, the verified badge from request to decision, and scrolling on every admin page with
// wheel, touch and keyboard, against the LOCAL stack. Usage: as for admin-team.mjs. Brings its own team.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { checker, leaveTeam, member, openAs, signedIn, sql, teamLogin, tooWide, WEB } from './admin-people.mjs';

const { check, done } = checker();
const [owner, asker] = await Promise.all([member('qa_owner', 'Asha Rao'), member('qa_badge', 'Bela Nair')]);
const cleanUp = () => sql(`set session_replication_role = replica; delete from public.verification_requests where user_id = '${asker.id}'; delete from public.member_notices where user_id = '${asker.id}'; update public.profiles set is_verified = false, verification_status = 'none' where id = '${asker.id}';`);
cleanUp();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const shot = async (page, name, fullPage = true) => process.env.SHOTS && page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
const problems = [];
const watch = (page) => {
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url().split('?')[0]}`));
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && problems.push(`${r.failure()?.errorText} ${r.url().slice(0, 120)} on ${page.url()}`));
  page.setDefaultTimeout(10_000);
  return page;
};
const top = (page) => page.evaluate(() => scrollY);
const room = (page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);

try {
  const { client } = await teamLogin(owner, 'owner');

  await check('a member asks for the badge; asking is remembered after a reload', async () => {
    const page = watch(await (await openAs(browser, await signedIn(asker))).newPage());
    await page.goto(`${WEB}/profile/details`);
    await page.getByRole('button', { name: '+ Request Verification' }).click();
    await page.getByText('Verification Pending Review').waitFor();
    assert.equal(sql(`select status from public.verification_requests where user_id = '${asker.id}'`), 'pending');
    await page.reload();
    await page.getByText('Verification Pending Review').waitFor();
    await page.context().close();
  });

  const page = watch(await (await openAs(browser, client)).newPage());
  await check('the overview shows the real totals of the database', async () => {
    await page.goto(`${WEB}/admin`);
    await page.locator('.adm-week').waitFor();
    const shown = await page.locator('.adm-total strong').allInnerTexts();
    const real = sql('select (select count(*) from public.profiles), (select count(*) from public.posts)').split('|');
    assert.deepEqual(shown.map((t) => t.replace(/\D/g, '')), real);
    const comments = await page.locator('.adm-week > div', { hasText: 'Comments' }).locator('dd').innerText();
    assert.equal(comments.replace(/\D/g, ''), sql('select count(*) from public.post_comments'));
    await shot(page, 'overview-real');
  });
  await check('daily, weekly and monthly: columns, reading with the arrow keys, and the table agree', async () => {
    for (const [name, columns] of [['Weekly', 12], ['Monthly', 12], ['Daily', 30]]) {
      await page.getByRole('button', { name, exact: true }).click();
      const chart = page.locator('.adm-chart').first();
      assert.equal(await chart.locator('.adm-chart-columns > span').count(), columns, name);
      await chart.locator('.adm-chart-columns').focus();
      await page.keyboard.press('End');
      const said = await chart.getByRole('status').innerText();
      await chart.getByText('Show as a table').click();
      const row = await chart.locator('tbody td').first().innerText();
      assert.ok(said.includes(`: ${row} `), `${said} / ${row}`);
      await chart.getByText('Show as a table').click();
    }
  });
  await check('the badge: decided from the overview, seen by everyone, and the member is told', async () => {
    await page.getByRole('link', { name: 'Decide about @qa_badge' }).click();
    await page.getByRole('button', { name: 'Give the badge' }).click();
    await page.getByRole('dialog').getByLabel('How you checked').fill('Checked by the browser test.');
    await page.getByRole('dialog').getByRole('button', { name: 'Give the badge' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    await page.locator('.adm-member-head').getByText('Verified', { exact: true }).waitFor();
    assert.equal(sql(`select p.is_verified, r.status from public.profiles p join public.verification_requests r on r.user_id = p.id where p.id = '${asker.id}'`), 't|approved');
    await page.getByRole('button', { name: 'Remove the badge' }).waitFor();
    const told = watch(await (await openAs(browser, await signedIn(asker))).newPage());
    await told.goto(`${WEB}/`);
    await told.getByText('Your profile is verified').waitFor();
    await told.context().close();
  });

  // A busy community, so the charts have shapes and the page is long.
  const step = (i) => { const d = new Date(); d.setDate(d.getDate() - i); return d.toLocaleDateString('sv'); };
  const wave = (n, size) => Array.from({ length: n }, (_, i) => ({ from: step((n - 1 - i) * size), members: Math.round(40 + 30 * Math.sin(i / 2) + i * 2), posts: Math.round(220 + 160 * Math.cos(i / 3) + i * 9) }));
  const person = (i) => ({ id: `00000000-0000-4000-8000-00000000000${i}`, username: `someone_with_a_name_${i}`, name: 'A Rather Long Member Name', avatar_url: null, on_team: false });
  const busy = {
    totals: { members: 128437, verified: 312, posts: 1048576, comments: 3210456, likes: 9876543, messages: 12345678, stories: 843 },
    joined: { today: 41, yesterday: 38, week: 512, week_before: 620, month: 2204, month_before: 2204 }, posted: { today: 1204, yesterday: 1377, week: 9120, week_before: 8400, month: 38012, month_before: 30100 },
    seen: { today: 20311, week: 61022, month: 90411 }, over_time: { day: wave(30, 1), week: wave(12, 7), month: wave(12, 30) },
    hubs: [['tech', 5200], ['ai', 4100], ['design', 1900], ['food', 820], ['business', 400], ['ml', 9]].map(([id, posts]) => ({ id, posts })),
    verification: { waiting: 3, oldest: [1, 2, 3].map((i) => ({ person: person(i), at: new Date(Date.now() - i * 9e6).toISOString() })) },
    suspended: 17, reports: { waiting: 0, late: 0, owner: 0, line: [] },
  };
  for (const [name, width, height, theme] of [['phone', 375, 740, 'light'], ['phone-dark', 360, 740, 'dark'], ['tablet', 768, 1024, 'light'], ['laptop', 1280, 720, 'dark'], ['desktop', 1440, 900, 'light']]) {
    await check(`${name} (${width} px, ${theme}): nothing sticks out; wheel, touch and keys reach the end of every page`, async () => {
      sql(`update public.profiles set appearance = '${theme}' where id = '${owner.id}'`); // the account's choice wins over the device's
      const context = await openAs(browser, client, { viewport: { width, height }, colorScheme: theme, hasTouch: true });
      const p = watch(await context.newPage());
      await p.route('**/api/admin/dashboard', (r) => r.fulfill({ json: busy }));
      await p.goto(`${WEB}/admin`);
      await p.locator('.adm-bars').waitFor();
      assert.equal(await p.locator('html').getAttribute('data-theme'), theme);
      assert.deepEqual(await tooWide(p), []);
      const widths = await p.locator('.adm-bar i').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().width));
      assert.ok(Math.abs(widths[1] / widths[0] - 4100 / 5200) < 0.01, 'the bars are in proportion');
      const end = await room(p);
      assert.ok(end > 200, 'the page is longer than the screen');
      await p.mouse.move(width / 2, height / 2);
      for (let i = 0; i < 12; i++) await p.mouse.wheel(0, end / 6);
      await p.waitForFunction((e) => scrollY >= e - 2, end);
      await p.evaluate(() => scrollTo(0, 0));
      const cdp = await context.newCDPSession(p);
      const finger = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: y ? [{ x: width / 2, y }] : [] });
      await finger('touchStart', height - 120);
      for (let y = height - 140; y >= height - 600; y -= 20) await finger('touchMove', y);
      await finger('touchEnd');
      assert.ok((await top(p)) > 300, `touch moved ${await top(p)}`);
      await p.evaluate(() => { scrollTo(0, 0); document.activeElement?.blur(); });
      await p.keyboard.press('End');
      await p.waitForFunction((e) => scrollY >= e - 2, end);
      const last = await p.getByRole('link', { name: 'Find a member' }).boundingBox();
      const nav = width <= 800 ? await p.locator('.adm-nav').boundingBox() : { y: height };
      assert.ok(last.y + last.height <= nav.y, 'the last button is not under the menu');
      await p.evaluate(() => scrollTo(0, 0));
      await shot(p, `overview-${name}`);
      await p.unroute('**/api/admin/dashboard');
      for (const path of ['/members', `/members/${asker.id}`, '/reports', '/words', '/team', '/activity']) {
        await p.goto(`${WEB}/admin${path}`);
        await p.locator('.adm-page').waitFor();
        await p.locator('[role=status][aria-label^=Loading]').first().waitFor({ state: 'detached' });
        assert.deepEqual(await tooWide(p), [], path);
        const left = await room(p);
        await p.mouse.move(width / 2, height / 2);
        for (let i = 0; i < 4; i++) await p.mouse.wheel(0, left);
        await p.waitForFunction((e) => scrollY >= e - 2, Math.max(0, left), { timeout: 4_000 }).catch(() => assert.fail(`${path} stops before its end`));
      }
      await context.close();
    });
  }
  await check('no browser errors and no failed requests on the way', () => assert.deepEqual([...new Set(problems)], []));
} finally {
  await browser.close();
  cleanUp();
  leaveTeam(owner);
}
process.exit(done() ? 1 : 0);
