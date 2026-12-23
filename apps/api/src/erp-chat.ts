import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard } from './auth';
import { assembleThreads, dmKey } from './chat-core';
import { bad, db, id, notFound, plain } from './erp-core';
import { PlatformDb } from './platform-db';
import { PermissionGuard, TenantGuard } from './tenant-db';
import type { AppRequest } from './types';
import { parse } from './validation';

const Body_ = z.object({ body: z.string().trim().min(1).max(4000) }).strict();
const Peer = z.object({ userId: z.string().uuid() }).strict();
const After = z.object({ after: z.coerce.date().optional() }).passthrough();

/**
 * Internal team chat used by the web app (all staff) and the CEO mobile app. 1:1 direct messages.
 * No permission is required (any authenticated tenant user may chat) — every thread operation is
 * membership-checked, so a user can only read/post in threads they belong to.
 */
@Controller('t/:tenantSlug')
@UseGuards(AuthGuard, TenantGuard, PermissionGuard)
export class ChatController {
  constructor(private pdb: PlatformDb) {}

  private me = (req: AppRequest) => req.user!.id;

  /**
   * Resolve global user ids → display names from the platform user (displayName || username || email),
   * the same source /context and the admin Users screen use — the tenant copy is null for owners/bootstrap users.
   */
  private async names(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const users = await this.pdb.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true, username: true, email: true } });
    return new Map(users.map((u) => [u.id, u.displayName || u.username || u.email || 'User']));
  }

  /** Throw 404 (not 403) if the caller is not a member — never reveal a thread exists. */
  private async requireMember(req: AppRequest, threadId: string) {
    const m = await db(req).chatMember.findUnique({ where: { threadId_userId: { threadId, userId: this.me(req) } } });
    if (!m) throw notFound();
    return m;
  }

  /** People this user can message: other active tenant users. */
  @Get('chat/contacts')
  async contacts(@Req() req: AppRequest) {
    const me = this.me(req);
    const users = await db(req).tenantUser.findMany({
      where: { status: 'ACTIVE', globalUserId: { not: me } },
      select: { globalUserId: true, designation: true },
    });
    const names = await this.names(users.map((u) => u.globalUserId));
    return plain(users
      .map((u) => ({ userId: u.globalUserId, name: names.get(u.globalUserId) || 'User', designation: u.designation }))
      .sort((a, b) => a.name.localeCompare(b.name)));
  }

  /** This user's conversations, newest activity first, with the other party, last message and unread count. */
  @Get('chat/threads')
  async threads(@Req() req: AppRequest) {
    const me = this.me(req);
    const tdb = db(req);
    const mine = await tdb.chatMember.findMany({ where: { userId: me }, select: { threadId: true } });
    const threadIds = mine.map((m) => m.threadId);
    if (!threadIds.length) return [];
    const [peers, lasts, unread] = await Promise.all([
      tdb.chatMember.findMany({ where: { threadId: { in: threadIds }, userId: { not: me } }, select: { threadId: true, userId: true } }),
      tdb.$queryRaw<{ thread_id: string; body: string; sender_id: string; created_at: Date }[]>`
        SELECT DISTINCT ON (thread_id) thread_id, body, sender_id, created_at
        FROM chat_messages WHERE thread_id = ANY(${threadIds}::uuid[]) ORDER BY thread_id, created_at DESC`,
      tdb.$queryRaw<{ thread_id: string; n: number }[]>`
        SELECT cm.thread_id, count(msg.id)::int AS n FROM chat_members cm
        LEFT JOIN chat_messages msg ON msg.thread_id = cm.thread_id AND msg.sender_id <> cm.user_id
          AND (cm.last_read_at IS NULL OR msg.created_at > cm.last_read_at)
        WHERE cm.user_id = ${me}::uuid AND cm.thread_id = ANY(${threadIds}::uuid[]) GROUP BY cm.thread_id`,
    ]);
    const unreadBy = new Map(unread.map((u) => [u.thread_id, u.n]));
    const names = await this.names([...new Set(peers.map((p) => p.userId))]);
    return plain(assembleThreads(me, threadIds, peers, lasts, unreadBy, names));
  }

  /** Total unread across all conversations (for a badge). */
  @Get('chat/unread-count')
  async unreadCount(@Req() req: AppRequest) {
    const [{ n }] = await db(req).$queryRaw<{ n: number }[]>`
      SELECT coalesce(count(msg.id), 0)::int AS n FROM chat_members cm
      JOIN chat_messages msg ON msg.thread_id = cm.thread_id AND msg.sender_id <> cm.user_id
        AND (cm.last_read_at IS NULL OR msg.created_at > cm.last_read_at)
      WHERE cm.user_id = ${this.me(req)}::uuid`;
    return { count: n };
  }

  /** Open (or create) the 1:1 thread with another user. */
  @Post('chat/threads')
  async openThread(@Req() req: AppRequest, @Body() body: unknown) {
    const me = this.me(req);
    const { userId } = parse(Peer, body);
    if (userId === me) throw bad('BAD_PEER', 'Cannot message yourself');
    const tdb = db(req);
    const peer = await tdb.tenantUser.findUnique({ where: { globalUserId: userId }, select: { status: true } });
    if (!peer || peer.status !== 'ACTIVE') throw notFound();
    const key = dmKey(me, userId);
    const existing = await tdb.chatThread.findUnique({ where: { dmKey: key }, select: { id: true } });
    if (existing) return { id: existing.id };
    try {
      const thread = await tdb.chatThread.create({
        data: { dmKey: key, members: { create: [{ userId: me }, { userId }] } },
        select: { id: true },
      });
      return { id: thread.id };
    } catch (e: any) {
      // Two simultaneous "open" calls race on the unique dm_key — re-read the winner's thread.
      if (e?.code === 'P2002') {
        const t = await tdb.chatThread.findUnique({ where: { dmKey: key }, select: { id: true } });
        if (t) return { id: t.id };
      }
      throw e;
    }
  }

  /** Messages in a thread (oldest first). Marks the thread read for this user. `after` returns only newer ones (polling). */
  @Get('chat/threads/:id/messages')
  async messages(@Req() req: AppRequest, @Param('id') tid: string, @Query() query: unknown) {
    const me = this.me(req);
    const threadId = id(tid);
    await this.requireMember(req, threadId);
    const { after } = parse(After, query);
    const tdb = db(req);
    const [msgs, peerMember] = await Promise.all([
      tdb.chatMessage.findMany({
        where: { threadId, ...(after ? { createdAt: { gt: after } } : {}) },
        orderBy: { createdAt: 'asc' }, take: 500,
        select: { id: true, body: true, senderId: true, createdAt: true },
      }),
      tdb.chatMember.findFirst({ where: { threadId, userId: { not: me } }, select: { userId: true } }),
    ]);
    await tdb.chatMember.update({ where: { threadId_userId: { threadId, userId: me } }, data: { lastReadAt: new Date() } });
    const peerName = peerMember ? (await this.names([peerMember.userId])).get(peerMember.userId) ?? 'User' : 'User';
    return plain({
      peer: peerMember ? { userId: peerMember.userId, name: peerName } : null,
      messages: msgs.map((m) => ({ id: m.id, body: m.body, createdAt: m.createdAt, mine: m.senderId === me })),
    });
  }

  /** Post a message to a thread. */
  @Post('chat/threads/:id/messages')
  async send(@Req() req: AppRequest, @Param('id') tid: string, @Body() body: unknown) {
    const me = this.me(req);
    const threadId = id(tid);
    await this.requireMember(req, threadId);
    const { body: text } = parse(Body_, body);
    const tdb = db(req);
    const msg = await tdb.chatMessage.create({ data: { threadId, senderId: me, body: text }, select: { id: true, body: true, createdAt: true } });
    await tdb.chatMember.update({ where: { threadId_userId: { threadId, userId: me } }, data: { lastReadAt: new Date() } });
    return plain({ id: msg.id, body: msg.body, createdAt: msg.createdAt, mine: true });
  }
}
