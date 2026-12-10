import { Hono } from 'hono';
import { z } from 'zod';
import { jsonBody } from '../lib/validate.js';
import type { AppEnv } from '../types.js';

const CHANNEL_TYPES = ['whatsapp', 'messenger', 'instagram', 'webchat'] as const;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

export const insights = new Hono<AppEnv>();

insights.get('/dashboard', async (c) => {
  const { repo, workspace } = c.var;
  const since = daysAgo(30);
  const [s, channels, counts, recent, docs] = await Promise.all([
    repo.stats(workspace.id, since),
    repo.listChannels(workspace.id),
    repo.channelCounts(workspace.id, since),
    repo.listConversations(workspace.id, { limit: 5 }),
    repo.hasKnowledge(workspace.id),
  ]);
  const byType = new Map(counts.map((r) => [r.type, r.n]));
  return c.json({
    workspaceName: workspace.name,
    stats: {
      totalConversations: s.total,
      resolved: s.resolved,
      resolutionRate: pct(s.resolved, s.total),
      escalated: s.escalated,
      escalationRate: pct(s.escalated, s.total),
      avgResponseSeconds: s.avgResponseMs === null ? null : Math.round(s.avgResponseMs / 100) / 10,
      channelsConnected: channels.filter((ch) => ch.status === 'connected').length,
    },
    topChannels: CHANNEL_TYPES.map((t) => ({ type: t, count: byType.get(t) ?? 0, available: t === 'whatsapp' })),
    recent,
    setup: {
      whatsappConnected: channels.some((ch) => ch.type === 'whatsapp' && ch.status === 'connected'),
      knowledgeAdded: docs,
      aiEnabled: workspace.aiEnabled,
    },
  });
});

insights.get('/analytics', async (c) => {
  const { repo, workspace } = c.var;
  const days = Math.min(90, Math.max(7, Number(c.req.query('days')) || 30));
  const since = daysAgo(days);
  const [s, perDay, gaps] = await Promise.all([repo.stats(workspace.id, since), repo.conversationsPerDay(workspace.id, since), repo.listGaps(workspace.id)]);
  // Fill missing days with zeros so the chart has a continuous x-axis.
  const map = new Map(perDay.map((d) => [d.day, d]));
  const series = Array.from({ length: days }, (_, i) => {
    const day = daysAgo(days - 1 - i).slice(0, 10);
    const d = map.get(day);
    return { day, total: d?.total ?? 0, escalated: d?.escalated ?? 0 };
  });
  return c.json({
    days,
    stats: {
      totalConversations: s.total,
      resolutionRate: pct(s.resolved, s.total),
      escalationRate: pct(s.escalated, s.total),
      avgResponseSeconds: s.avgResponseMs === null ? null : Math.round(s.avgResponseMs / 100) / 10,
      aiReplies: s.aiReplies,
      messagesIn: s.inbound,
      messagesOut: s.outbound,
      aiHandledRate: pct(s.total - s.escalated, s.total),
    },
    series,
    openQuestions: gaps.slice(0, 10),
  });
});

const WorkspaceSettings = z.object({
  name: z.string().trim().min(2).max(100),
  aiEnabled: z.boolean(),
  aiInstructions: z.string().max(4000).default(''),
});

insights.get('/settings', async (c) => {
  const { workspace, user, repo } = c.var;
  return c.json({
    workspace: { name: workspace.name, aiEnabled: workspace.aiEnabled, aiInstructions: workspace.aiInstructions },
    user: { email: user.email, name: user.name },
    audit: await repo.auditLog(workspace.id, 30),
  });
});

insights.put('/settings', async (c) => {
  const { repo, workspace, user } = c.var;
  const b = await jsonBody(c, WorkspaceSettings);
  await repo.updateWorkspace(workspace.id, b);
  await repo.audit(workspace.id, user.id, 'settings.updated', b.aiEnabled === workspace.aiEnabled ? 'profile' : `AI ${b.aiEnabled ? 'on' : 'off'}`);
  return c.json({ ok: true });
});
