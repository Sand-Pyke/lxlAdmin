import { prisma } from '@/lib/prisma';
import { adminRoute, requiredId } from '@/server/api';
import { assertSecondaryAdmin } from '@/server/permissions';
import { regroupMatch } from '@/server/regroup-match';

export const dynamic = 'force-dynamic';

export const GET = adminRoute<{ id: string }>(async ({ params, adminId }) => {
  await assertSecondaryAdmin(adminId);
  const matches = await prisma.match.findMany({
    where: { id: { not: requiredId(params.id) }, type: 'REGULAR', status: 'CREATED' },
    select: {
      id: true,
      name: true,
      date: true,
      bo: true,
      minSignupRank: true,
      maxSignupRank: true,
      _count: { select: { signups: true } },
    },
    orderBy: { id: 'desc' },
  });
  return { matches };
});

export const POST = adminRoute<{ id: string }>(async ({ params, body, adminId }) =>
  regroupMatch(requiredId(params.id), adminId, body),
);
