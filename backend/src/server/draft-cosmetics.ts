import { prisma } from '@/lib/prisma';
import { nameplateImage, nameplateValue } from '@/lib/nameplates';

type Outfit = {
  frame?: string;
  title?: { text: string; icon: string; background: string };
  card?: string;
  plate?: string;
};

/** 一次读取报名者佩戴状态，再按背包记录批量校验归属和有效期。 */
export async function draftCosmetics(ids: number[]) {
  const result = new Map<number, Outfit>();
  if (!ids.length) return result;
  const users = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, avatarFrame: true, avatarFrameInventoryId: true, title: true,
      titleInventoryId: true, nameplateInventoryId: true, cardBackgroundInventoryId: true,
    },
  });
  const worn = users.flatMap(u => [u.avatarFrameInventoryId, u.titleInventoryId,
    u.nameplateInventoryId, u.cardBackgroundInventoryId]).filter((id): id is number => id !== null);
  const legacy = users.filter(u => (u.avatarFrame && !u.avatarFrameInventoryId) ||
    (u.title && !u.titleInventoryId)).map(u => u.id);
  if (!worn.length && !legacy.length) return result;
  const inventory = await prisma.userInventory.findMany({
    where: {
      userId: { in: ids }, status: 'UNUSED',
      item: { effectType: 'DECORATION', deleted: false },
      AND: [
        { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        { OR: [{ id: { in: worn } }, { userId: { in: legacy }, item: { category: { in: ['TITLE', 'AVATAR_FRAME'] } } }] },
      ],
    },
    select: { id: true, userId: true, item: { select: { category: true, effectJson: true, icon: true } } },
    orderBy: { id: 'desc' },
  });
  const owners = new Map(users.map(u => [u.id, u]));
  for (const { id, userId, item } of inventory) {
    const u = owners.get(userId);
    if (!u) continue;
    const outfit = result.get(userId) ?? {};
    let effect;
    try { effect = JSON.parse(item.effectJson); } catch { continue; }
    const value = effect?.value;
    if (typeof value !== 'string' || !value) continue;
    if (item.category === 'AVATAR_FRAME' && effect.type === 'avatar_frame' && u.avatarFrame &&
        (u.avatarFrameInventoryId ? id === u.avatarFrameInventoryId : value === u.avatarFrame)) {
      outfit.frame ??= value;
    } else if (item.category === 'TITLE' && effect.type === 'title' && u.title &&
        (u.titleInventoryId ? id === u.titleInventoryId : value === u.title)) {
      outfit.title ??= { text: value, icon: item.icon, background: typeof effect.background === 'string' ? effect.background : '' };
    } else if (item.category === 'CARD_BACKGROUND' && effect.type === 'card_background' && id === u.cardBackgroundInventoryId) {
      outfit.card = value;
    } else if (item.category === 'NAMEPLATE' && id === u.nameplateInventoryId) {
      outfit.plate = nameplateImage(nameplateValue(item.effectJson));
    } else continue;
    result.set(userId, outfit);
  }
  return result;
}
