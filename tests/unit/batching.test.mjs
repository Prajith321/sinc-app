// Unit tests for reading and sending many things in one request.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import { batchLoader } from '../../packages/shared/src/batch.ts';
import { pushMessage } from '../../packages/shared/src/messaging/model.ts';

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

test('a group message is one push request; the old server still gets one per member', async () => {
  const run = async (type, ids, accepts) => {
    const one = [];
    const group = [];
    await pushMessage('me', message, conversation(type, ids), (n) => one.push(n.recipientId), async (n) => { group.push(n.recipientIds); return accepts; });
    return { one, group };
  };
  assert.deepEqual(await run('group', ['me', 'a', 'b'], true), { one: [], group: [['a', 'b']] });
  assert.deepEqual(await run('group', ['me', 'a', 'b'], false), { one: ['a', 'b'], group: [['a', 'b']] });
  assert.deepEqual(await run('direct', ['me', 'a'], true), { one: ['a'], group: [] });
});

/** Loads the push function with a stand-in database, push service and server. */
async function pushFunction(tables) {
  const source = await readFile(new URL('../../supabase/functions/send-web-push/index.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText.replace(/^import .*$/gm, '');
  const queries = [];
  const sent = [];
  let handler;
  const from = (table) => {
    const filters = [];
    const query = {
      select: () => query,
      eq: (k, v) => { filters.push((r) => r[k] === v); return query; },
      in: (k, v) => { filters.push((r) => v.includes(r[k])); return query; },
      gt: (k, v) => { filters.push((r) => r[k] > v); return query; },
      then: (done) => { queries.push(table); return Promise.resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(done); },
    };
    return query;
  };
  new Function('serve', 'createClient', 'webpush', 'Deno', js)(
    (h) => { handler = h; },
    () => ({ from, auth: { getUser: async () => ({ data: { user: { id: 'me' } }, error: null }) } }),
    { setVapidDetails() {}, sendNotification: async (s) => { sent.push(s.endpoint); } },
    { env: { get: () => 'set' } },
  );
  const call = async (body) => {
    queries.length = 0;
    sent.length = 0;
    const res = await handler(new Request('http://localhost/', { method: 'POST', headers: { Authorization: 'Bearer x' }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json(), queries: [...queries], sent: [...sent].sort() };
  };
  return call;
}

const people = ['a', 'b', 'muted', 'off', 'stranger'];
const tables = {
  conversation_members: ['me', 'a', 'b', 'muted', 'off'].map((user_id) => ({ conversation_id: 'c1', user_id })),
  user_private_details: [{ user_id: 'off', notification_preferences: { direct_messages: false } }],
  conversation_settings: [{ conversation_id: 'c1', user_id: 'muted', muted_until: '2999-01-01T00:00:00.000Z' }],
  push_subscriptions: people.map((user_id) => ({ id: user_id, user_id, endpoint: user_id, is_active: true })),
};

test('push function: a group takes four queries and skips strangers, muted chats and switched-off members', async () => {
  const call = await pushFunction(tables);
  const res = await call({ recipientIds: people, type: 'message', entityId: 'c1' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.sent, ['a', 'b']);
  assert.equal(res.queries.length, 4);
});

test('push function: lists are only for messages, and a member outside the conversation gets nothing', async () => {
  const call = await pushFunction(tables);
  assert.equal((await call({ recipientIds: ['a'], type: 'post_like' })).status, 400);
  assert.equal((await call({ recipientIds: Array(51).fill('a'), type: 'message', entityId: 'c1' })).status, 400);
  assert.equal((await call({ recipientIds: ['a', 'me'], type: 'message', entityId: 'c1' })).status, 400);
  assert.equal((await call({ recipientIds: [], type: 'message', entityId: 'c1' })).status, 400);
  const refused = await call({ recipientIds: ['stranger'], type: 'message', entityId: 'c1' });
  assert.deepEqual([refused.status, refused.sent], [403, []]);
});

test('push function: one recipient works as before', async () => {
  const call = await pushFunction(tables);
  assert.deepEqual((await call({ recipientId: 'a', type: 'message', entityId: 'c1' })).sent, ['a']);
  assert.equal((await call({ recipientId: 'stranger', type: 'message', entityId: 'c1' })).status, 403);
  assert.deepEqual((await call({ recipientId: 'stranger', type: 'post_like', entityId: 'p' })).sent, ['stranger']);
  assert.equal((await call({ type: 'post_like' })).status, 400);
});
