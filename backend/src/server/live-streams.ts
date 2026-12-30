import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { playerDisplayName } from '@/lib/player-display-name';

export function streamDay(now: Date) {
  const day = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const start = new Date(`${day}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 86400000);
  return { day, start, end };
}

/** 北京时间凌晨六点前，正在进行的赛事可延续到次日。 */
export function streamWindow(now: Date) {
  const today = streamDay(now);
  const start = now.getTime() < today.start.getTime() + 6 * 3600000
    ? new Date(today.start.getTime() - 86400000)
    : today.start;
  return { ...today, start, midnight: today.start };
}

// 旧管理端凌晨建赛会默认排到前一天。仅修正这一日偏差，不延长旧赛事的结算窗口。
export function regularStreamDate({ date, createdAt }: { date: Date | null; createdAt: Date }) {
  if (!date) return createdAt;
  if (createdAt > date) {
    const nextDay = streamDay(date).end;
    if (createdAt >= nextDay && createdAt < streamDay(nextDay).end) return createdAt;
  }
  return date;
}

export function streamRoomStatus(
  room: { mode: 'AUTO' | 'LIVE' | 'OFFLINE'; manualDay: string | null },
  day: string,
  participating: boolean,
) {
  const mode = room.manualDay === day ? room.mode : 'AUTO';
  return { mode, live: mode === 'AUTO' ? participating : mode === 'LIVE' };
}

const seasonSide = {
  select: { members: { select: { userId: true, role: true } } },
} satisfies Prisma.TeamSeasonTeamDefaultArgs;

export const streamSeasonLineup = {
  teamOne: seasonSide,
  teamTwo: seasonSide,
  substitutions: { select: { starterUserId: true, substituteUserId: true } },
} satisfies Prisma.TeamSeasonMatchSelect;

export function seasonStreamPlayers(match: {
  teamOne: { members: { userId: number; role: string }[] };
  teamTwo: { members: { userId: number; role: string }[] };
  substitutions: { starterUserId: number; substituteUserId: number }[];
}) {
  const replaced = new Set(match.substitutions.map((sub) => sub.starterUserId));
  const starters = [...match.teamOne.members, ...match.teamTwo.members].filter(
    (member) => member.role !== 'SUB' && !replaced.has(member.userId),
  );
  return [
    ...starters.map((member) => member.userId),
    ...match.substitutions.map((sub) => sub.substituteUserId),
  ];
}

export async function listStreamRooms(now = new Date()) {
  const rooms = await prisma.liveStreamRoom.findMany({
    where: { user: { status: 'APPROVED' } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      userId: true,
      url: true,
      mode: true,
      manualDay: true,
      user: { select: { username: true, profile: { select: { name: true, gameName: true } } } },
    },
  });
  if (!rooms.length) return [];
  const { day, start, end, midnight } = streamWindow(now);
  const userIds = [...new Set(rooms.map((room) => room.userId))];
  const regularDate = { gte: start, lt: end };
  const onTeams = { members: { some: { userId: { in: userIds }, role: { not: 'SUB' as const } } } };
  const [regular, season] = await Promise.all([
    prisma.matchSignup.findMany({
      where: {
        userId: { in: userIds },
        isWaitlisted: false,
        teamId: { not: null },
        match: {
          status: 'LIVE',
          OR: [{ date: regularDate }, { date: null, createdAt: regularDate },
            { date: { lt: start }, createdAt: regularDate }],
        },
      },
      select: { userId: true, match: { select: { date: true, createdAt: true } } },
    }),
    prisma.teamSeasonMatch.findMany({
      where: {
        scheduledAt: { gte: start, lt: end },
        season: { status: { in: ['POINTS', 'SWISS', 'PLAYOFFS'] } },
        AND: [
          { OR: [{ status: 'LIVE' }, { status: 'CREATED', scheduledAt: { lte: now } }] },
          {
            OR: [
              { teamOne: onTeams },
              { teamTwo: onTeams },
              { substitutions: { some: { substituteUserId: { in: userIds } } } },
            ],
          },
        ],
      },
      select: { ...streamSeasonLineup, scheduledAt: true },
    }),
  ]);
  // 同时参加多场时优先按今天的赛事展示；跨夜场沿用开赛日的手动状态。
  const participants = new Map<number, Date>();
  function add(userId: number, date: Date) {
    if (!participants.has(userId) || date >= midnight) participants.set(userId, date);
  }
  for (const signup of regular) {
    const date = regularStreamDate(signup.match);
    if (date >= start && date < end) add(signup.userId, date);
  }
  for (const match of season) {
    for (const id of seasonStreamPlayers(match)) add(id, match.scheduledAt);
  }
  const previousDay = streamDay(start).day;
  return rooms
    .map(({ id, userId, url, mode, manualDay, user }) => ({
      id,
      userId,
      url,
      name: playerDisplayName(user.profile?.gameName, user.profile?.name || user.username),
      ...streamRoomStatus(
        { mode, manualDay },
        manualDay !== day && (participants.get(userId) ?? now) < midnight ? previousDay : day,
        participants.has(userId),
      ),
    }))
    .sort((one, two) => Number(two.live) - Number(one.live) || one.id - two.id);
}
