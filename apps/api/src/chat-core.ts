// Pure chat helpers — no Nest/Prisma/config imports, so they are unit-testable in isolation.

/** Canonical 1:1 key: same for (a,b) and (b,a), so a DM thread is never duplicated. */
export const dmKey = (a: string, b: string) => [a, b].sort().join(':');

interface Peer { threadId: string; userId: string }
interface Last { thread_id: string; body: string; sender_id: string; created_at: Date }

/** Build the thread list rows (peer, last message with mine-flag, unread), newest activity first. */
export function assembleThreads(me: string, threadIds: string[], peers: Peer[], lasts: Last[], unread: Map<string, number>, names: Map<string, string>) {
  const peerBy = new Map(peers.map((p) => [p.threadId, p.userId]));
  const lastBy = new Map(lasts.map((l) => [l.thread_id, l]));
  const rows = threadIds.map((tid) => {
    const peer = peerBy.get(tid);
    const last = lastBy.get(tid);
    return {
      id: tid,
      peer: peer ? { userId: peer, name: names.get(peer) || 'User' } : null,
      lastMessage: last ? { body: last.body, createdAt: last.created_at, mine: last.sender_id === me } : null,
      unread: unread.get(tid) ?? 0,
    };
  });
  rows.sort((a, b) => (b.lastMessage?.createdAt?.getTime() ?? 0) - (a.lastMessage?.createdAt?.getTime() ?? 0));
  return rows;
}
