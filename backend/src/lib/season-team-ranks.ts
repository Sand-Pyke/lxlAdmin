import { normalizeRank, RANKS } from '@/lib/admin-options';

export type SeasonTeamRankLimits = {
  teamMaxRank: string;
  teamMaxRankCount: number;
};

export function seasonTeamRankError(
  limits: SeasonTeamRankLimits,
  ranks: (string | null | undefined)[],
) {
  const { teamMaxRank: highest, teamMaxRankCount: maximum } = limits;
  if (!highest) return null;
  const teamRanks = ranks.map(normalizeRank);
  if (teamRanks.includes('')) return '战队队员须有有效段位';
  if (teamRanks.some((rank) => RANKS.indexOf(rank) < RANKS.indexOf(highest))) {
    return `战队队员最高段位为${highest}`;
  }
  if (teamRanks.filter((rank) => rank === highest).length > maximum) {
    return `每队最多 ${maximum} 名${highest}选手（含队长、首发和替补）`;
  }
  return null;
}
