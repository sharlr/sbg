import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assembleThreads, dmKey } from './chat-core';

test('dmKey is order-independent and pair-unique', () => {
  assert.equal(dmKey('a', 'b'), dmKey('b', 'a'), 'same thread regardless of who opens it');
  assert.notEqual(dmKey('a', 'b'), dmKey('a', 'c'));
});

test('thread rows: peer name, mine-flag, unread, newest first', () => {
  const me = 'me';
  const names = new Map([['u1', 'Alice'], ['u2', 'Bob']]);
  const rows = assembleThreads(
    me, ['t1', 't2'],
    [{ threadId: 't1', userId: 'u1' }, { threadId: 't2', userId: 'u2' }],
    [
      { thread_id: 't1', body: 'older', sender_id: 'u1', created_at: new Date('2026-12-01T10:00:00Z') },
      { thread_id: 't2', body: 'newer', sender_id: 'me', created_at: new Date('2026-12-02T10:00:00Z') },
    ],
    new Map([['t1', 3]]),
    names,
  );
  assert.deepEqual(rows.map((r) => r.id), ['t2', 't1'], 'most recent activity first');
  assert.equal(rows[0].peer!.name, 'Bob');
  assert.equal(rows[0].lastMessage!.mine, true, 'own message flagged mine');
  assert.equal(rows[0].unread, 0, 'no unread entry → 0');
  assert.equal(rows[1].lastMessage!.mine, false);
  assert.equal(rows[1].unread, 3);
});

test('thread with no messages sorts last and has null lastMessage', () => {
  const rows = assembleThreads('me', ['empty', 'hasMsg'],
    [{ threadId: 'empty', userId: 'u1' }, { threadId: 'hasMsg', userId: 'u2' }],
    [{ thread_id: 'hasMsg', body: 'hi', sender_id: 'u2', created_at: new Date('2026-12-02T10:00:00Z') }],
    new Map(), new Map([['u1', 'Alice'], ['u2', 'Bob']]));
  assert.deepEqual(rows.map((r) => r.id), ['hasMsg', 'empty']);
  assert.equal(rows[1].lastMessage, null);
});
