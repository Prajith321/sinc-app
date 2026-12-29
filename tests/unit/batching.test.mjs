// Unit tests for reading and sending many things in one request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { batchLoader } from '../../packages/shared/src/batch.ts';
import { messagePush } from '../../packages/shared/src/messaging/model.ts';

const [a, b, c, gone] = [1, 2, 3, 4].map((n) => `7f7c2f5e-3f0b-4c52-9a43-0d3f3a1f8a1${n}`);

test('ids asked for together are read in one request, each once', async () => {
  const calls = [];
  const load = batchLoader(async (ids) => { calls.push(ids); return new Map(ids.filter((id) => id !== gone).map((id) => [id, `row ${id}`])); });
  assert.deepEqual(await Promise.all([a, b, a, gone].map(load)), [`row ${a}`, `row ${b}`, `row ${a}`, null]);
  assert.deepEqual(calls, [[a, b, gone]]);
  assert.equal(await load(c), `row ${c}`);
  assert.equal(calls.length, 2, 'a later id starts a new request');
});

test('a failed batch fails for everyone who asked, and the next one works', async () => {
  let fail = true;
  const load = batchLoader(async (ids) => { if (fail) throw new Error('offline'); return new Map(ids.map((id) => [id, id])); });
  const results = await Promise.allSettled([load(a), load(b)]);
  assert.deepEqual(results.map((r) => r.status), ['rejected', 'rejected']);
  fail = false;
  assert.equal(await load(a), a);
});

test('an id that is not a UUID finds nothing and is left out of the request', async () => {
  const calls = [];
  const load = batchLoader(async (ids) => { calls.push(ids); return new Map(ids.map((id) => [id, id])); });
  assert.deepEqual(await Promise.all([load('p1'), load(a)]), [null, a]);
  assert.deepEqual(calls, [[a]]);
});

const member = (id) => ({ id, name: id, username: id, avatar_url: null, headline: null, role: 'member', last_read_at: null, last_delivered_at: null, online: false, last_seen_at: null });
const conversation = (type, ids) => ({ id: 'c1', type, name: type === 'group' ? 'Team' : null, members: ids.map(member) });
const message = { id: 'm1', client_id: null, conversation_id: 'c1', sender_id: 'me', sender: null, kind: 'text', content: 'hi', attachments: [], forwarded: false, created_at: '2026-12-27T10:00:00Z', edited_at: null, deleted_at: null, reply_to: null, reactions: [] };

test('a message is one push request that names everyone else, and no text', () => {
  const push = (type, ids) => messagePush('me', message, conversation(type, ids));
  const event = { type: 'message', entityType: 'conversation', entityId: 'c1', eventId: 'm1' };
  assert.deepEqual(push('group', ['me', 'a', 'b']), { ...event, recipientIds: ['a', 'b'] });
  assert.deepEqual(push('direct', ['me', 'a']), { ...event, recipientIds: ['a'] });
});

/** Loads the push function with a stand-in database, push service and server. */
async function pushFunction(plan, deliver = async () => {}) {
  const source = await readFile(new URL('../../supabase/functions/send-web-push/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText.replace(/^import .*$/gm, '');
  const seen = { asked: [], sent: [], switchedOff: [] };
  let handler;
  new Function('serve', 'createClient', 'webpush', 'Deno', js)(
    (h) => { handler = h; },
    () => ({
      auth: { getUser: async (token) => (token === 'x' ? { data: { user: { id: ME } }, error: null } : { data: { user: null }, error: { message: 'no' } }) },
      rpc: async (name, args) => { seen.asked.push([name, args]); return { data: plan, error: null }; },
      from: (table) => ({ update: (values) => ({ in: async (_, ids) => { seen.switchedOff.push([table, values, ids]); return { error: null }; } }) }),
    }),
    { setVapidDetails() {}, sendNotification: async (s, payload) => { await deliver(s); seen.sent.push([s.endpoint, JSON.parse(payload)]); } },
    { env: { get: () => 'set' } },
  );
  return async (body, token = 'x') => {
    Object.values(seen).forEach((list) => { list.length = 0; });
    const res = await handler(new Request('http://localhost/', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json(), ...seen };
  };
}

const ME = '00000000-0000-4000-8000-000000000001';
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const subscription = (id, host = 'fcm.googleapis.com') => ({ id, endpoint: `https://${host}/${id}`, p256dh: 'k', auth: 'a' });

test('push function: the database decides who is told and what it says; the request cannot', async () => {
  const call = await pushFunction({ title: 'Ana', body: 'Hello', url: '/messages/c1', subscriptions: [subscription('one'), subscription('two', 'web.push.apple.com')] });
  const res = await call({ recipientIds: [A, B, A], type: 'message', entityId: 'c1', eventId: 'm1', title: 'Fake', body: 'Fake', url: 'https://evil.example' });
  assert.deepEqual([res.status, res.body], [200, { success: true, delivered: 2 }]);
  assert.deepEqual(res.asked, [['push_to_send', { p_actor: ME, p_type: 'message', p_entity_id: 'c1', p_event_id: 'm1', p_recipients: [A, B] }]]);
  assert.deepEqual(res.sent.map(([, payload]) => [payload.title, payload.body, payload.data.url]), Array(2).fill(['Ana', 'Hello', '/messages/c1']));
});

test('push function: an address that is not a browser push service is never called', async () => {
  const bad = ['127.0.0.1', 'evil.example', 'fcm.googleapis.com.evil.example', 'evilfcm.googleapis.com'].map((host, i) => subscription(`bad${i}`, host));
  const call = await pushFunction({ title: 't', body: 'b', url: '/', subscriptions: [...bad, { ...subscription('plain'), endpoint: 'http://fcm.googleapis.com/x' }] });
  const res = await call({ recipientId: A, type: 'post_like', entityId: 'p' });
  assert.deepEqual([res.status, res.body.delivered, res.sent], [200, 0, []]);
});

test('push function: refuses strangers, bad lists and events that did not happen', async () => {
  const call = await pushFunction({ refused: 'Nothing like this happened' });
  assert.equal((await call({ recipientId: A, type: 'post_like' }, 'other')).status, 401);
  for (const body of [{ recipientIds: [A], type: 'post_like' }, { recipientIds: Array(51).fill(A), type: 'message' }, { recipientIds: [], type: 'message' }, { recipientId: 'a', type: 'post_like' }, { type: 'post_like' }]) {
    const res = await call(body);
    assert.deepEqual([res.status, res.asked], [400, []]);
  }
  const res = await call({ recipientId: A, type: 'post_like', entityId: 'p' });
  assert.deepEqual([res.status, res.sent], [403, []]);
});

test('push function: a browser that is gone is switched off, a passing failure is not', async () => {
  const call = await pushFunction({ title: 't', body: 'b', url: '/', subscriptions: [subscription('gone'), subscription('busy'), subscription('fine')] }, async (s) => {
    const statusCode = { gone: 410, busy: 503 }[s.id ?? s.endpoint.split('/').pop()];
    if (statusCode) throw Object.assign(new Error('failed'), { statusCode });
  });
  const res = await call({ recipientId: A, type: 'post_like', entityId: 'p' });
  assert.equal(res.body.delivered, 1);
  assert.deepEqual(res.switchedOff, [['push_subscriptions', { is_active: false }, ['gone']]]);
});
