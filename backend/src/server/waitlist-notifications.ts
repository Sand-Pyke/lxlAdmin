import type { Prisma } from '@prisma/client';

export async function notifyWaitlistPromotion(
  tx: Prisma.TransactionClient,
  userId: number,
  matchName: string,
  teamName?: string,
) {
  await tx.userNotification.create({
    data: {
      userId,
      type: 'WAITLIST_PROMOTED',
      title: '候补成功',
      content: teamName
        ? `你已从候补名单加入「${matchName}」的「${teamName}」，请查看赛事详情。`
        : `你已递补为「${matchName}」的正式选手，请查看赛事详情。`,
    },
  });
}
