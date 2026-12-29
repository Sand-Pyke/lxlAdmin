import type { LiveStreamSource, Prisma } from '@prisma/client';
import { applyLedger } from '@/server/points';
import {
  seasonStreamPlayers,
  streamDay,
  streamWindow,
  streamRoomStatus,
  streamSeasonLineup,
} from '@/server/live-streams';

const STREAM_REWARD = 100;

export async function rewardLiveStreamers(
  tx: Prisma.TransactionClient,
  entry: { source: LiveStreamSource; matchId: number; roundNo: number; name: string },
  participants: number[],
  scheduledAt: Date,
  now: Date,
) {
  if (!participants.length) return;
  const rooms = await tx.liveStreamRoom.findMany({
    where: { userId: { in: participants }, user: { status: 'APPROVED' } },
    select: { userId: true, mode: true, manualDay: true },
  });
  const day = streamDay(now).day;
  const matchDay = streamDay(scheduledAt).day;
  const streamers = [
    ...new Set(
      rooms
        .filter((room) => streamRoomStatus(room, room.manualDay === day ? day : matchDay, true).live)
        .map((room) => room.userId),
    ),
  ].sort((one, two) => one - two);
  if (!streamers.length) return;

  const grants = await tx.liveStreamReward.createManyAndReturn({
    data: streamers.map((userId) => ({
      userId,
      source: entry.source,
      matchId: entry.matchId,
      roundNo: entry.roundNo,
    })),
    skipDuplicates: true,
    select: { id: true, userId: true },
  });
  for (const grant of grants.sort((one, two) => one.userId - two.userId)) {
    await applyLedger(
      tx,
      grant.userId,
      STREAM_REWARD,
      'STREAM_REWARD',
      'STREAM_ROUND',
      grant.id,
      `直播奖励 · ${entry.name} · 第 ${entry.roundNo} 轮`,
    );
  }
}

export async function rewardSeasonStreamRound(
  tx: Prisma.TransactionClient,
  matchId: number,
  now = new Date(),
) {
  const { start, end } = streamWindow(now);
  const match = await tx.teamSeasonMatch.findFirst({
    where: {
      id: matchId,
      scheduledAt: { gte: start, lt: end, lte: now },
      status: { in: ['LIVE', 'CREATED'] },
      season: { status: { in: ['POINTS', 'SWISS', 'PLAYOFFS'] } },
    },
    select: { ...streamSeasonLineup, scheduledAt: true, roundNo: true, season: { select: { name: true } } },
  });
  if (!match) return;
  await rewardLiveStreamers(
    tx,
    {
      source: 'SEASON',
      matchId,
      roundNo: match.roundNo,
      name: match.season.name,
    },
    seasonStreamPlayers(match),
    match.scheduledAt,
    now,
  );
}
