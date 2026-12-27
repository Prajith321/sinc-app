// Opening the site, signing in, reloading and signing out, against the LOCAL Supabase stack.
// Usage: node scripts/web-local.mjs dev, then: node tests/e2e/auth-entry.mjs
// CHROMIUM=<path> uses an installed browser, SHOTS=<folder> saves screenshots.
import { chromium } from 'playwright';
import { adminClient, ensureUser, getLocalStack } from '../../scripts/local-supabase.mjs';
import { must } from './chat-people.mjs';

const WEB = process.env.BASE_URL ?? 'http://localhost:3100';
const admin = adminClient(getLocalStack());
const email = 'qa-auth-entry@sinc.test';
const { id, password } = await ensureUser(admin, email, 'Entry Tester');
must(await admin.from('profiles').update({ onboarding_completed: true }).eq('id', id));
must(await admin.from('user_private_details').update({ terms_required: false }).eq('user_id', id));

let failed = 0;
const problems = [];
const assert = (ok, why) => {
  if (!ok) throw new Error(why);
};
async function check(name, work) {
  try {
    await work();
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 4).join('\n     ')}`);
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
// Records any full-screen canvas from the first moment of every page, however briefly it shows.
async function newContext(options) {
  const context = await browser.newContext({ reducedMotion: 'no-preference', ...options });
  await context.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector('canvas')) sessionStorage.setItem('qa_canvas_seen', '1');
    }).observe(document, { childList: true, subtree: true });
  });
  context.on('page', (page) => {
    page.setDefaultTimeout(12_000);
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('response', (r) => r.url().includes('/sinc-intro/') && problems.push(`requested ${r.url()}`));
  });
  return context;
}
const noAnimation = async (page) => assert(!(await page.evaluate(() => sessionStorage.getItem('qa_canvas_seen'))), 'a canvas animation was shown');
const shell = (page) => page.locator('.sinc-app-shell');
const signIn = async (page, secret) => {
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(secret);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
};

const context = await newContext({ viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
await check('opening the site signed out goes straight to the sign-in form', async () => {
  await page.goto(WEB);
  await page.locator('#email').waitFor();
  assert(new URL(page.url()).pathname === '/login', page.url());
  assert(!(await page.getByRole('button', { name: 'Skip', exact: true }).count()), 'Skip button shown');
  await noAnimation(page);
  await page.waitForFunction(() => [...document.querySelectorAll('.login-page img')].every((i) => i.naturalWidth > 0));
  assert((await page.locator('.login-photo img').count()) === 3, 'photos missing');
  const moving = await page.evaluate(() => document.getAnimations().filter((x) => x instanceof CSSAnimation).map((x) => x.animationName));
  assert(!moving.length, `still animating: ${moving}`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/entry-login.png` });
});
await check('sign-up and forgot password open, and back to sign-in', async () => {
  await page.goto(`${WEB}/signup`);
  await page.locator('#signup-submit-btn').waitFor();
  await page.locator('#auth-switch-to-signin-btn').click();
  await page.getByRole('button', { name: 'Sign In', exact: true }).waitFor();
  await page.goto(`${WEB}/forgot-password`);
  await page.getByText(/reset|forgot/i).first().waitFor();
  await noAnimation(page);
});
await check('a wrong password keeps the form and says so', async () => {
  await page.goto(`${WEB}/settings`);
  await page.locator('#email').waitFor();
  await signIn(page, 'not-the-password-1');
  await page.getByText(/invalid|incorrect/i).first().waitFor();
  assert(!(await shell(page).count()), 'the app opened');
});
await check('signing in opens the page first asked for', async () => {
  await signIn(page, password);
  await shell(page).waitFor();
  await page.waitForURL(`${WEB}/settings`);
  await noAnimation(page);
});
await check('reload and a new tab open the app directly', async () => {
  await page.reload();
  await shell(page).waitFor();
  assert(new URL(page.url()).pathname === '/settings', page.url());
  await noAnimation(page);
  const tab = await context.newPage();
  await tab.goto(WEB);
  await shell(tab).waitFor();
  await noAnimation(tab);
  if (process.env.SHOTS) await tab.screenshot({ path: `${process.env.SHOTS}/entry-home.png` });
  await tab.close();
});
await check('the intro is gone from Settings and the profile menu', async () => {
  await page.goto(`${WEB}/profile/menu`);
  await shell(page).waitFor();
  await page.getByText('Log Out').first().waitFor();
  assert(!(await page.getByText(/SINC Intro|Play Intro|Welcome Film/i).count()), 'replay option still there');
});
await check('signing out goes straight to the form, and signing in again opens Home', async () => {
  await page.goto(WEB);
  await page.locator('.sidebar-logout-btn').click();
  await page.locator('#email').waitFor();
  await noAnimation(page);
  await page.reload();
  await page.locator('#email').waitFor();
  await signIn(page, password);
  await shell(page).waitFor();
  assert(!new URL(page.url()).pathname.startsWith('/login'), page.url());
  await noAnimation(page);
});
await check('phone: opens straight to the form', async () => {
  const phone = await (await newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true })).newPage();
  await phone.goto(WEB);
  await phone.locator('#email').waitFor();
  assert(!(await phone.locator('.login-photo').first().isVisible()), 'photos shown on a phone');
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page scrolls sideways');
  await noAnimation(phone);
  if (process.env.SHOTS) await phone.screenshot({ path: `${process.env.SHOTS}/entry-login-phone.png` });
});
await check('no page errors', async () => assert(!problems.length, [...new Set(problems)].join('; ')));

await browser.close();
process.exit(failed ? 1 : 0);
