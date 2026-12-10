import { isValidBoScore } from '@/lib/admin-options';

type Quarterfinal = { teamOneId: number; teamTwoId: number; scoreOne: number; scoreTwo: number };

export function eightTeamSemifinals(
  quarterfinals: readonly (readonly [number, number | null])[],
  scores: readonly Quarterfinal[],
) {
  if (quarterfinals.length !== 4) return [];
  const winners = quarterfinals.map(([one, two]) => {
    const score = scores.find(
      (row) =>
        (row.teamOneId === one && row.teamTwoId === two) ||
        (row.teamOneId === two && row.teamTwoId === one),
    );
    if (!score || !isValidBoScore('BO3', score.scoreOne, score.scoreTwo)) return null;
    return score.scoreOne > score.scoreTwo ? score.teamOneId : score.teamTwoId;
  });

  return [0, 2].flatMap((index) => {
    const [teamOneId, teamTwoId] = winners.slice(index, index + 2);
    return teamOneId != null && teamTwoId != null
      ? [{ slot: index / 2, roundNo: 2, teamOneId, teamTwoId }]
      : [];
  });
}
