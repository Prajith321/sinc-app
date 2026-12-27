import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveFollowStatus } from '../../src/lib/followStatus.ts';

const row = (from, to, status) => ({ id: `${from}-${to}`, follower_user_id: from, following_user_id: to, status });

test('a request reads as sent for the sender and received for the other member', () => {
  assert.equal(resolveFollowStatus([row('me', 'them', 'pending')], 'me').status, 'pending_sent');
  assert.equal(resolveFollowStatus([row('me', 'them', 'pending')], 'them').status, 'pending_received');
});

test('no row, or a declined one, can be requested again', () => {
  assert.equal(resolveFollowStatus([], 'me').status, 'none');
  assert.equal(resolveFollowStatus(null, 'me').status, 'none');
  assert.equal(resolveFollowStatus([row('me', 'them', 'rejected')], 'me').status, 'none');
});

test('requests in both directions give the same answer in any order', () => {
  const both = [row('them', 'me', 'pending'), row('me', 'them', 'pending')];
  for (const rows of [both, [...both].reverse()]) {
    const res = resolveFollowStatus(rows, 'me');
    assert.equal(res.status, 'pending_sent');
    assert.equal(res.request.id, 'me-them');
  }
  const accepted = [row('me', 'them', 'pending'), row('them', 'me', 'accepted')];
  for (const rows of [accepted, [...accepted].reverse()]) assert.equal(resolveFollowStatus(rows, 'me').status, 'accepted');
});

test('the profile button reads the statuses the follow service returns', () => {
  const header = readFileSync(new URL('../../src/components/profile/ProfileHeader.tsx', import.meta.url), 'utf8');
  assert.match(header, /isPending = followStatus === 'pending_sent'/);
  assert.match(header, /hasIncomingRequest = followStatus === 'pending_received'/);
});
