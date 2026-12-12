import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatScheduleTime, groupByScheduleSlot } from '../src/api/seasons.ts';

test('round-robin matches share a Beijing date group and keep independent kickoff times', () => {
  const early = { id: 1, scheduled_at: '2026-12-14T16:30:00Z' };
  const late = { id: 2, scheduled_at: '2026-12-15T12:00:00Z' };
  const nextDay = { id: 3, scheduled_at: '2026-12-15T16:00:00Z' };
  const unscheduled = { id: 4, scheduled_at: null };
  const matches = [late, unscheduled, nextDay, early];

  const [first, second, unset] = groupByScheduleSlot(matches, true);
  assert.match(first.label, /12\/15/);
  assert.deepEqual(
    first.matches.map((match) => match.id),
    [1, 2],
  );
  assert.deepEqual(
    first.matches.map((match) => formatScheduleTime(match.scheduled_at)),
    ['00:30', '20:00'],
  );
  assert.deepEqual(second.matches, [nextDay]);
  assert.deepEqual(unset.matches, [unscheduled]);
  assert.equal(groupByScheduleSlot(matches).length, 4);
});
