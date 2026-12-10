import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { playerDisplayName } from '@/lib/player-display-name';

export function streamDay(now: Date) {
  const day = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const start = new Date(`${day}T00:00:00+08:00`);
  const end = new Date(start.getTime() + 86400000);
  return { day, start, end };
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
  const { day, start, end } = streamDay(now);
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
          OR: [{ date: regularDate }, { date: null, createdAt: regularDate }],
        },
      },
      select: { userId: true },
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
      select: streamSeasonLineup,
    }),
  ]);
  const participants = new Set([
    ...regular.map((signup) => signup.userId),
    ...season.flatMap(seasonStreamPlayers),
  ]);
  return rooms
    .map(({ id, userId, url, mode, manualDay, user }) => ({
      id,
      userId,
      url,
      name: playerDisplayName(user.profile?.gameName, user.profile?.name || user.username),
      ...streamRoomStatus({ mode, manualDay }, day, participants.has(userId)),
    }))
    .sort((one, two) => Number(two.live) - Number(one.live) || one.id - two.id);
}
