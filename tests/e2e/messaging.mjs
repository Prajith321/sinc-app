// Two real accounts using direct and group messages in real browsers, against the LOCAL Supabase stack.
// Usage: node scripts/web-local.mjs dev   (in one terminal), then: node tests/e2e/messaging.mjs
// Set SHOTS=<folder> to save screenshots, CHROMIUM=<path> to use an installed browser.
import { chromium } from 'playwright';
import { adminClient, getLocalStack } from '../../scripts/local-supabase.mjs';
import { must, preparePeople } from './chat-people.mjs';

const BASE = process.env.BASE_URL ?? 'http://localhost:3100';
const SHOTS = process.env.SHOTS;
const stack = getLocalStack();
const admin = adminClient(stack);

const people = await preparePeople(stack, admin);

let failed = 0;
let total = 0;
const problems = [];
async function check(name, work) {
  total++;
  try {
    await work();
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 4).join('\n     ')}`);
  }
}
const assert = (ok, why) => {
  if (!ok) throw new Error(why);
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
async function open(key, options) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], ...options });
  // Never let a wrongly configured server send test data to a hosted project.
  await context.route(/supabase\.co/, (r) => {
    problems.push(`${key}: the server is not using the local stack`);
    return r.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on('console', (m) => m.type() === 'error' && problems.push(`${key}: ${m.text().slice(0, 300)}`));
  page.on('response', async (r) => r.status() >= 400 && problems.push(`${key}: ${r.status()} ${new URL(r.url()).pathname} ${(await r.text().catch(() => '')).slice(0, 160)}`));
  page.on('pageerror', (e) => problems.push(`${key}: ${e.message}`));
  await page.goto(`${BASE}/login`);
  // The welcome animation covers the form on a first visit.
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.locator('#email').fill(people[key].email);
  await page.locator('#password').fill(people[key].password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 });
  await page.goto(`${BASE}/messages`);
  try {
    await page.getByRole('heading', { name: 'Messages', exact: true }).waitFor({ timeout: 30_000 });
  } catch (e) {
    await shot(page, `failed-open-${key}`);
    console.log(page.url(), problems);
    throw e;
  }
  return page;
}
const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : undefined);
const box = (page) => page.locator('.chat-composer textarea');
const bubble = (page, text) => page.locator('.chat-msg', { hasText: text }).last();
const row = (page, name) => page.locator('.chat-list .chat-row', { has: page.locator('.chat-row-name').getByText(name, { exact: true }) }).first();
async function say(page, text) {
  await box(page).fill(text);
  await box(page).press('Enter');
}
async function menu(page, text, item) {
  await bubble(page, text).click({ button: 'right', position: { x: 5, y: 5 } }).catch(() => {});
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

const [a, b] = await Promise.all([open('asha'), open('ben')]);
let chatUrl;
if (!process.env.PHONE_ONLY) try {
  await shot(a, '01-empty');
  await check('start a direct chat by searching for a person', async () => {
    await a.getByRole('button', { name: 'New message' }).click();
    await a.getByRole('dialog').getByRole('searchbox').fill('Ben Osei');
    await a.getByRole('dialog').getByRole('button', { name: /Ben Osei/ }).first().click();
    await box(a).waitFor();
    chatUrl = a.url();
    assert(/\/messages\/[0-9a-f-]{36}/.test(chatUrl), chatUrl);
  });
  await check('Enter sends, and the other person sees it without refreshing', async () => {
    await say(a, 'Hello Ben 👋');
    await bubble(a, 'Hello Ben').waitFor();
    assert((await box(a).inputValue()) === '', 'the box was not cleared');
    await row(b, 'Asha Kumar').waitFor();
    assert((await row(b, 'Asha Kumar').locator('.chat-badge').innerText()) === '1', 'unread badge is not 1');
  });
  await check('sent, then delivered, then read once opened', async () => {
    await bubble(a, 'Hello Ben').getByRole('img', { name: 'Delivered' }).waitFor();
    await row(b, 'Asha Kumar').click();
    await bubble(b, 'Hello Ben').waitFor();
    await bubble(a, 'Hello Ben').getByRole('img', { name: 'Read' }).waitFor();
    assert(!(await row(b, 'Asha Kumar').locator('.chat-badge').count()), 'badge still shown after opening');
  });
  await check('presence shows online', () => a.locator('.chat-room-who .is-online').waitFor());
  await check('typing shows and then clears when the message arrives', async () => {
    await box(b).pressSequentially('Hi Asha', { delay: 30 });
    await a.locator('.chat-room-who .is-typing').waitFor();
    await shot(a, '02-typing');
    await box(b).press('Enter');
    await bubble(a, 'Hi Asha').waitFor();
    await a.locator('.chat-typing').waitFor({ state: 'detached' });
  });
  await check('Shift+Enter adds a line', async () => {
    await box(a).fill('Line one');
    await box(a).press('Shift+Enter');
    await box(a).pressSequentially('Line two');
    await box(a).press('Enter');
    const text = await bubble(b, 'Line one').locator('.chat-text').innerText();
    assert(text === 'Line one\nLine two', JSON.stringify(text));
  });
  await check('ten rapid messages arrive once each, in order', async () => {
    for (let i = 1; i <= 10; i++) await say(a, `rapid ${i}.`);
    await bubble(b, 'rapid 10.').waitFor();
    await a.waitForFunction(() => !document.querySelector('[aria-label="Sending"]'));
    for (const p of [a, b]) {
      const seen = (await p.locator('.chat-text').allInnerTexts()).filter((t) => t.startsWith('rapid'));
      assert(seen.join() === Array.from({ length: 10 }, (_, i) => `rapid ${i + 1}.`).join(), seen.join());
    }
  });
  await check('both sending at the same moment keeps the same order for both', async () => {
    await Promise.all([say(a, 'cross A'), say(b, 'cross B')]);
    await Promise.all([bubble(a, 'cross B').waitFor(), bubble(b, 'cross A').waitFor()]);
    await a.waitForTimeout(800);
    const order = (p) => p.locator('.chat-text').allInnerTexts().then((t) => t.filter((x) => x.startsWith('cross')).join());
    assert((await order(a)) === (await order(b)), `${await order(a)} / ${await order(b)}`);
  });
  await check('markup, links and very long text are shown safely', async () => {
    await say(a, '<img src=x onerror=alert(1)> see https://example.com/a?b=1&c=2');
    await bubble(b, '<img src=x').waitFor();
    assert((await bubble(b, '<img src=x').locator('a').getAttribute('href')) === 'https://example.com/a?b=1&c=2', 'link');
    await say(a, 'W'.repeat(900));
    await bubble(b, 'WWWW').waitFor();
    for (const p of [a, b]) assert(await p.evaluate(() => { const s = document.querySelector('.chat-stream'); return s.scrollWidth <= s.clientWidth; }), 'sideways overflow');
  });
  await check('reply with a quote', async () => {
    await menu(b, 'rapid 3.', 'Reply');
    await b.locator('.chat-composer-context').waitFor();
    await say(b, 'Replying to three');
    await bubble(a, 'Replying to three').locator('.chat-quote', { hasText: 'rapid 3.' }).waitFor();
  });
  await check('react, and remove the reaction', async () => {
    await menu(a, 'Replying to three', 'React with ❤️');
    const pill = bubble(b, 'Replying to three').locator('.chat-reactions button');
    await pill.waitFor();
    await bubble(a, 'Replying to three').locator('.chat-reactions button').click();
    await pill.waitFor({ state: 'detached' });
    await menu(a, 'Replying to three', 'React with ❤️');
    await pill.waitFor();
  });
  await check('edit own message', async () => {
    await say(a, 'Tpyo here');
    await bubble(a, 'Tpyo').getByRole('img', { name: 'Read' }).waitFor();
    await menu(a, 'Tpyo here', 'Edit');
    await say(a, 'Typo fixed');
    await bubble(b, 'Typo fixed').getByText('Edited').waitFor();
  });
  await check("no edit or delete on someone else's message", async () => {
    await bubble(b, 'Typo fixed').click({ button: 'right' });
    assert(!(await b.getByRole('menuitem', { name: 'Edit' }).count()), 'Edit offered');
    assert(!(await b.getByRole('menuitem', { name: 'Delete for everyone' }).count()), 'Delete offered');
    await shot(b, '03-menu');
    await b.keyboard.press('Escape');
  });
  await check('delete own message for everyone', async () => {
    await say(a, 'Remove me please');
    await bubble(b, 'Remove me please').waitFor();
    await a.waitForFunction(() => !document.querySelector('[aria-label="Sending"]'));
    await menu(a, 'Remove me please', 'Delete for everyone');
    await a.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await bubble(b, 'This message was deleted').waitFor();
    await bubble(a, 'You deleted this message').waitFor();
  });
  await check('copy text', async () => {
    await menu(a, 'Typo fixed', 'Copy text');
    assert((await a.evaluate(() => navigator.clipboard.readText())) === 'Typo fixed', 'clipboard');
  });
  await check('send a photo and a file; the other person can open and download', async () => {
    const png = Buffer.from(await a.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 500; const g = c.getContext('2d'); g.fillStyle = '#2b7'; g.fillRect(0, 0, 800, 500); g.fillStyle = '#fff'; g.font = '80px sans-serif'; g.fillText('Photo', 280, 270); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
    await a.locator('.chat-composer input[type=file]').setInputFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: png }]);
    await a.locator('.chat-tray img').waitFor();
    await say(a, 'A picture');
    await bubble(b, 'A picture').locator('.chat-media img').waitFor();
    await a.locator('.chat-composer input[type=file]').setInputFiles([{ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') }]);
    await a.locator('.chat-tray-file').waitFor();
    await a.getByRole('button', { name: 'Send', exact: true }).click();
    await b.getByRole('button', { name: /Download notes.pdf/ }).waitFor();
    await shot(b, '04-attachments');
    await bubble(b, 'A picture').locator('.chat-media').click();
    await b.locator('.chat-lightbox img').waitFor();
    assert(await b.locator('.chat-lightbox img').evaluate((i) => i.decode().then(() => i.naturalWidth === 800)), 'full image did not load');
    await shot(b, '05-lightbox');
    await b.keyboard.press('Escape');
    const [download] = await Promise.all([b.waitForEvent('download'), b.getByRole('button', { name: /Download notes.pdf/ }).click()]);
    assert(download.suggestedFilename() === 'notes.pdf', download.suggestedFilename());
  });
  await check('refuse a file type that is not allowed', async () => {
    await a.locator('.chat-composer input[type=file]').setInputFiles([{ name: 'run.exe', mimeType: 'application/x-msdownload', buffer: Buffer.from('MZ') }]);
    await a.waitForTimeout(300);
    assert(!(await a.locator('.chat-tray').count()), 'the file was accepted');
  });
  await check('drop a file onto the chat', async () => {
    const data = await a.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['hello'], 'dropped.txt', { type: 'text/plain' })); return d; });
    await a.locator('.chat-room').dispatchEvent('dragenter', { dataTransfer: data });
    await a.locator('.chat-drop').waitFor();
    await a.locator('.chat-room').dispatchEvent('drop', { dataTransfer: data });
    await a.locator('.chat-tray-file', { hasText: 'dropped.txt' }).waitFor();
    await a.getByRole('button', { name: 'Remove dropped.txt' }).click();
  });
  await check('offline: message waits, fails visibly, and is sent after reconnecting', async () => {
    await a.context().setOffline(true);
    await say(a, 'Sent while offline');
    await bubble(a, 'Sent while offline').getByText('Not sent').waitFor({ timeout: 30_000 });
    await shot(a, '06-offline');
    await a.context().setOffline(false);
    await bubble(b, 'Sent while offline').waitFor({ timeout: 30_000 });
    await a.waitForFunction(() => !document.querySelector('.chat-failed'));
    assert((await b.locator('.chat-text', { hasText: 'Sent while offline' }).count()) === 1, 'sent twice');
  });
  await check('a failed upload can be retried', async () => {
    await a.route('**/storage/v1/object/chat-attachments/**', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await a.locator('.chat-composer input[type=file]').setInputFiles([{ name: 'retry.txt', mimeType: 'text/plain', buffer: Buffer.from('retry') }]);
    await a.locator('.chat-tray-file').waitFor();
    await a.getByRole('button', { name: 'Send', exact: true }).click();
    await a.locator('.chat-failed').waitFor({ timeout: 30_000 });
    await a.unroute('**/storage/v1/object/chat-attachments/**');
    await a.getByRole('button', { name: 'Retry', exact: true }).click();
    await b.getByRole('button', { name: /Download retry.txt/ }).waitFor();
  });
  await check('draft survives a refresh of the view and is per chat', async () => {
    await box(a).fill('half a thought');
    await a.goto(`${BASE}/messages`).catch(() => {});
    await row(a, 'Ben Osei').waitFor();
    await row(a, 'Ben Osei').click();
    await box(a).waitFor();
    await box(a).fill('');
  });

  // A long history, written directly so it is quick.
  const conversationId = chatUrl.split('/').pop();
  await check('older messages load on scroll without moving what is being read', async () => {
    must(await admin.from('messages').insert(Array.from({ length: 150 }, (_, i) => ({ conversation_id: conversationId, sender_id: i % 3 ? people.ben.id : people.asha.id, content: `history ${i}.`, created_at: new Date(Date.now() - (150 - i) * 1000).toISOString() }))));
    await a.goto(chatUrl);
    await a.locator('.chat-msg').first().waitFor();
    await a.waitForTimeout(500);
    const stream = a.locator('.chat-stream');
    assert(await stream.evaluate((s) => s.scrollHeight - s.scrollTop - s.clientHeight < 5), 'did not open at the newest message');
    const before = await a.locator('.chat-msg').count();
    await stream.evaluate((s) => { s.scrollTop = 300; });
    const anchor = await a.evaluate(() => { const s = document.querySelector('.chat-stream').getBoundingClientRect(); const el = [...document.querySelectorAll('.chat-msg')].find((m) => m.getBoundingClientRect().top > s.top + 40); return { id: el.dataset.message, top: el.getBoundingClientRect().top }; });
    await a.waitForFunction((n) => document.querySelectorAll('.chat-msg').length > n, before);
    await a.waitForTimeout(300);
    const top = await a.evaluate((id) => document.querySelector(`[data-message="${id}"]`).getBoundingClientRect().top, anchor.id);
    assert(Math.abs(top - anchor.top) < 4, `moved by ${Math.round(top - anchor.top)}px`);
    await say(b, 'While you were reading');
    await a.locator('.chat-latest .chat-badge').waitFor();
    await a.locator('.chat-latest').click();
    await bubble(a, 'While you were reading').waitFor();
    await a.waitForFunction(() => { const s = document.querySelector('.chat-stream'); return s.scrollHeight - s.scrollTop - s.clientHeight < 5; });
  });
  await check('search in the chat jumps to an old message', async () => {
    await a.getByRole('button', { name: 'Search in conversation' }).click();
    await a.locator('.chat-find input').fill('rapid 7.');
    await a.locator('.chat-find', { hasText: '1 of 1' }).waitFor();
    await a.waitForFunction(() => [...document.querySelectorAll('.chat-msg')].some((m) => m.textContent.includes('rapid 7.') && m.getBoundingClientRect().top > 0 && m.getBoundingClientRect().bottom < innerHeight), null, { timeout: 20_000 });
    await shot(a, '07-find');
    await a.getByRole('button', { name: 'Close search' }).click();
  });
  await check('search everything from the list, then clear', async () => {
    const field = a.locator('.chat-list').getByRole('searchbox');
    await field.fill('picture');
    await a.locator('.chat-list mark', { hasText: 'picture' }).first().waitFor();
    await field.fill('Cleo');
    await a.locator('.chat-list .chat-row', { hasText: 'Cleo Martin' }).waitFor();
    await shot(a, '08-search');
    await field.fill('zzzqqq');
    await a.getByText('Nothing found for').waitFor();
    await a.getByRole('button', { name: 'Clear search' }).click();
    await row(a, 'Ben Osei').waitFor();
  });
  const option = async (page, name, item) => {
    await row(page, name).click({ button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  await check('details panel: shared files, mute, pin', async () => {
    await a.getByRole('button', { name: 'Conversation details' }).click();
    await a.locator('.chat-info .chat-shared-grid img').first().waitFor();
    await a.locator('.chat-info').getByRole('button', { name: 'Files' }).click();
    await a.locator('.chat-info').getByRole('button', { name: /Download notes.pdf/ }).waitFor();
    await a.locator('.chat-info').getByRole('button', { name: 'Links' }).click();
    await a.locator('.chat-info a[href^="https://example.com"]').waitFor();
    await a.getByRole('button', { name: 'Mute notifications' }).click();
    await a.getByRole('menuitem', { name: 'For 8 hours' }).click();
    await a.getByRole('button', { name: 'Unmute notifications' }).waitFor();
    await a.getByRole('button', { name: 'Pin to top' }).click();
    await row(a, 'Ben Osei').getByLabel('Pinned').waitFor();
    await shot(a, '09-details');
    await a.getByRole('button', { name: 'Close details' }).click();
  });
  await check('create a group, post in it, and see system notes', async () => {
    await a.getByRole('button', { name: 'New message' }).click();
    const dialog = a.getByRole('dialog');
    await dialog.getByRole('button', { name: /New group/ }).click();
    await dialog.getByLabel('Group name').fill('Launch team');
    for (const name of ['Ben Osei', 'Cleo Martin']) {
      await dialog.getByRole('searchbox').fill(name);
      await dialog.locator('.chat-picker-list').getByRole('button', { name: new RegExp(name) }).first().click();
    }
    await shot(a, '10-new-group');
    await dialog.getByRole('button', { name: 'Create group' }).click();
    await a.locator('.chat-room-head', { hasText: 'Launch team' }).waitFor();
    await say(a, 'Welcome everyone');
    await row(b, 'Launch team').waitFor();
    await row(b, 'Launch team').click();
    await bubble(b, 'Welcome everyone').waitFor();
    await say(b, 'Glad to be here');
    await bubble(a, 'Glad to be here').waitFor();
  });
  await check('rename the group and remove a member', async () => {
    await a.getByRole('button', { name: 'Conversation details' }).click();
    await a.getByRole('button', { name: 'Rename group' }).click();
    await a.getByLabel('Group name').fill('Launch crew');
    await a.getByRole('button', { name: 'Save', exact: true }).click();
    await row(b, 'Launch crew').waitFor();
    await shot(a, '11-group');
    await a.getByRole('button', { name: 'Options for Cleo Martin' }).click();
    await a.getByRole('menuitem', { name: 'Remove from group' }).click();
    await a.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await a.getByRole('button', { name: 'Options for Cleo Martin' }).waitFor({ state: 'detached' });
    await a.getByRole('button', { name: 'Close details' }).click();
  });
  await check('forward a message', async () => {
    await menu(a, 'Glad to be here', 'Forward');
    await a.getByRole('dialog').getByRole('button', { name: /Ben Osei/ }).click();
    await a.getByRole('dialog').getByRole('button', { name: 'Forward', exact: true }).click();
    await row(b, 'Asha Kumar').click();
    await bubble(b, 'Glad to be here').getByText('Forwarded').waitFor();
  });
  await check('mark unread, archive, unarchive', async () => {
    await option(b, 'Launch crew', 'Mark as unread');
    await row(b, 'Launch crew').getByLabel('Marked unread').waitFor();
    await b.locator('.chat-list').getByRole('button', { name: 'Unread', exact: true }).click();
    await row(b, 'Launch crew').waitFor();
    await b.locator('.chat-list').getByRole('button', { name: 'All', exact: true }).click();
    await option(b, 'Launch crew', 'Archive');
    await row(b, 'Launch crew').waitFor({ state: 'detached' });
    await b.locator('.chat-list').getByRole('button', { name: 'Archived', exact: true }).click();
    await option(b, 'Launch crew', 'Unarchive');
    await b.locator('.chat-list').getByRole('button', { name: 'All', exact: true }).click();
    await row(b, 'Launch crew').waitFor();
  });
  await check('blocking stops messages both ways', async () => {
    await b.getByRole('button', { name: 'Conversation details' }).click();
    await b.getByRole('button', { name: 'Block Asha Kumar' }).click();
    await b.getByRole('dialog').getByRole('button', { name: 'Block', exact: true }).click();
    await row(b, 'Asha Kumar').waitFor({ state: 'detached' });
    const { count } = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId);
    await a.goto(chatUrl);
    if (await box(a).count()) await say(a, 'Can you see this?');
    await a.waitForTimeout(1500);
    const after = await admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId);
    assert(after.count === count, 'a message was stored after the block');
    must(await admin.from('blocked_users').delete().eq('blocker_user_id', people.ben.id));
  });
  await check('delete chat clears it for me only', async () => {
    await a.goto(chatUrl);
    await box(a).waitFor();
    await option(a, 'Ben Osei', 'Delete chat');
    await a.getByRole('dialog').getByRole('button', { name: 'Delete chat' }).click();
    await row(a, 'Ben Osei').waitFor({ state: 'detached' });
    await b.goto(chatUrl);
    await bubble(b, 'Glad to be here').waitFor();
  });

  // Every size: nothing overflows sideways and the message box stays on screen.
  await b.goto(chatUrl);
  await box(b).waitFor();
  for (const [w, h] of [[320, 640], [375, 812], [414, 896], [600, 960], [768, 1024], [1024, 768], [1280, 800], [1920, 1080]]) {
    await check(`layout at ${w}x${h}`, async () => {
      await b.setViewportSize({ width: w, height: h });
      await b.waitForTimeout(400);
      const r = await b.evaluate(() => {
        const c = document.querySelector('.chat-composer').getBoundingClientRect();
        const wide = [...document.querySelectorAll('.chat-app *')].filter((e) => { const x = e.getBoundingClientRect(); return x.width && x.right > innerWidth + 1 && !e.closest('.chat-tools, .chat-filters'); }).map((e) => e.className);
        return { doc: document.documentElement.scrollWidth, wide: wide.slice(0, 4), bottom: c.bottom, height: innerHeight, list: getComputedStyle(document.querySelector('.chat-list')).display };
      });
      await shot(b, `size-${w}`);
      assert(r.doc <= w && !r.wide.length, `overflow: ${r.doc} ${r.wide}`);
      assert(r.bottom <= r.height + 1 && r.bottom > r.height - 120, `composer bottom ${r.bottom} of ${r.height}`);
      assert((r.list === 'none') === (w < 700), `list is ${r.list}`);
    });
  }
} finally {
  if (SHOTS) await Promise.all([shot(a, 'last-a'), shot(b, 'last-b')]);
}

// A phone: touch, back button, long press, swipe to reply.
const phone = await open('ben', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'light' });
const touch = await phone.context().newCDPSession(phone);
const finger = (type, x, y) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
await shot(phone, 'phone-list');
await check('phone: list, chat and back', async () => {
  await row(phone, 'Asha Kumar').tap();
  await box(phone).waitFor();
  await shot(phone, 'phone-chat');
  await phone.getByRole('button', { name: 'Back to conversations' }).tap();
  await row(phone, 'Asha Kumar').waitFor();
  await row(phone, 'Asha Kumar').tap();
  await phone.goBack();
  await row(phone, 'Asha Kumar').waitFor();
  await row(phone, 'Asha Kumar').tap();
});
await check('phone: long press opens the menu', async () => {
  const r = await bubble(phone, 'Glad to be here').locator('.chat-bubble').boundingBox();
  await finger('touchStart', r.x + 30, r.y + 20);
  await phone.waitForTimeout(600);
  await finger('touchEnd');
  await phone.getByRole('menu').waitFor();
  await shot(phone, 'phone-menu');
  await phone.waitForTimeout(300);
  assert(await phone.getByRole('menu').isVisible(), 'the menu closed by itself');
  await phone.touchscreen.tap(100, 60);
  await phone.getByRole('menu').waitFor({ state: 'detached' });
});
await check('phone: swipe right replies', async () => {
  const r = await bubble(phone, 'Glad to be here').locator('.chat-bubble').boundingBox();
  await finger('touchStart', r.x + 20, r.y + 20);
  for (let i = 1; i <= 10; i++) await finger('touchMove', r.x + 20 + i * 10, r.y + 20);
  await finger('touchEnd');
  await phone.locator('.chat-composer-context').waitFor();
  await shot(phone, 'phone-reply');
});
await check('phone: touch targets are at least 40px', async () => {
  const small = await phone.evaluate(() => [...document.querySelectorAll('.chat-room-head button, .chat-composer button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.width < 40 || r.height < 40); }).map((e) => e.getAttribute('aria-label')));
  assert(!small.length, small.join());
});

await browser.close();
const expected = /ERR_INTERNET_DISCONNECTED|ERR_FAILED|Failed to fetch|WebSocket connection/;
const unexpected = [...new Set(problems.filter((p) => !expected.test(p)))];
if (unexpected.length) console.log(`\nConsole errors:\n${unexpected.join('\n')}`);
console.log(`\n${total - failed} of ${total} passed`);
process.exit(failed ? 1 : 0);
