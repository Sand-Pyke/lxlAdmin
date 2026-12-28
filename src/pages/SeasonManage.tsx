import { Fragment, useMemo, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Card,
  Collapse,
  Empty,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import {
  CalendarOutlined,
  EditOutlined,
  HolderOutlined,
  ReloadOutlined,
  SwapOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { post } from '../api/client';
import { isValidBoScore, PRIZE_PLACE_LABELS, prizePoolFromJson } from '../api/matches';
import {
  fetchSeasonBoard,
  formatScheduleTime,
  groupByScheduleSlot,
  SEASON_SCHEDULE_MODE_LABEL,
  seasonMatchStageLabel,
  type SeasonMatch,
} from '../api/seasons';
import { useViewer } from '../auth';
import { QueryError, Refresh, Status, dateText } from '../components/shared';
import SeasonTeams from '../components/SeasonTeams';
import SeasonLineup from '../components/SeasonLineup';
import SeasonEditor from '../components/SeasonEditor';

const TIME_ZONE = 'Asia/Shanghai';
const PRIZE_PLACES = [1, 2, 4, 8] as const;
function beijingLocalInput(iso: string): string {
  const parts = new Map(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value]),
  );
  return `${parts.get('year')}-${parts.get('month')}-${parts.get('day')}T${parts.get('hour')}:${parts.get('minute')}`;
}

export default function SeasonManage() {
  const { id = '' } = useParams();
  const seasonId = Number(id);
  const viewer = useViewer();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { message } = App.useApp();
  const isCoreAdmin = Boolean(viewer?.is_core_admin);

  const [editingSeason, setEditingSeason] = useState(false);
  const [scoreMatchId, setScoreMatchId] = useState<number | null>(null);
  const [lineupMatchId, setLineupMatchId] = useState<number | null>(null);
  const [scoreOne, setScoreOne] = useState(0);
  const [scoreTwo, setScoreTwo] = useState(0);
  const [scheduleMatchId, setScheduleMatchId] = useState<number | null>(null);
  const [scheduleValue, setScheduleValue] = useState('');
  const [dragMatchId, setDragMatchId] = useState<number | null>(null);
  const [dropMatchId, setDropMatchId] = useState<number | null>(null);
  const [selectedSwapId, setSelectedSwapId] = useState<number | null>(null);
  const [pairMode, setPairMode] = useState<'create' | 'adjust' | 'nirvana' | null>(null);
  const [pairForm, setPairForm] = useState<
    { matchId?: number; teamOneId: number; teamTwoId: number }[]
  >([]);
  const [prizeOpen, setPrizeOpen] = useState(false);
  const [prizeForm, setPrizeForm] = useState<Record<number, number>>({});

  const boardQuery = useQuery({
    queryKey: ['season-board', seasonId],
    queryFn: ({ signal }) => fetchSeasonBoard(seasonId),
    enabled: Number.isInteger(seasonId) && seasonId > 0,
  });
  const board = boardQuery.data;
  const roundRobin = board?.season.schedule_mode === 'ROUND_ROBIN';
  const canSwapSchedule =
    isCoreAdmin &&
    (board?.matches ?? []).filter((match) => match.status !== 'FINISHED').length >= 2;
  const drafting = board?.season.status === 'DRAFTING';
  const locked = board?.season.status === 'LOCKED';
  const swissMode = board?.season.schedule_mode === 'SWISS';
  const hasDraft = (roundRobin || swissMode) && (drafting || locked) && !!board?.matches.length;
  const canToggleLock =
    isCoreAdmin &&
    (roundRobin || swissMode) &&
    (drafting ||
      locked ||
      (board?.season.status === (swissMode ? 'SWISS' : 'POINTS') &&
        board.matches.every(
          (m) =>
            (swissMode ? m.phase === 'SWISS' && m.round_no === 1 : m.phase === 'POINTS') &&
            m.status === 'CREATED' &&
            !m.import_target &&
            !m.record_count &&
            !m.records_confirmed &&
            !m.score_one &&
            !m.score_two,
        )));
  const canGenerateSchedule = isCoreAdmin && locked && (roundRobin || swissMode);
  const prizePool = prizePoolFromJson(board?.season.prize_pool_json ?? '');
  const prizePlaces = PRIZE_PLACES.filter((place) => (prizePool[place] ?? 0) > 0);

  const invalidate = () => client.invalidateQueries({ queryKey: ['season-board', seasonId] });
  const run = useMutation({
    mutationFn: (payload: { url: string; body?: unknown; fallback: string }) =>
      post<{ msg?: string }>(payload.url, payload.body),
    onSuccess: (data, payload) => {
      void message.success(data.msg || payload.fallback);
      void client.invalidateQueries({ queryKey: ['seasons'] });
      return invalidate();
    },
    onError: (error) => void message.error(error.message),
  });

  const pointsMatches = (board?.matches ?? []).filter((match) => match.phase === 'POINTS');
  const pointsDone =
    pointsMatches.length > 0 && pointsMatches.every((match) => match.status === 'FINISHED');
  const roundRobinPlayoffsReady = pointsDone && roundRobin;
  const legacyPointsReady =
    pointsDone &&
    !roundRobin &&
    !swissMode &&
    (board?.teams ?? []).filter((team) => team.division === 'NIRVANA').length >= 4;
  const swissMatches = useMemo(
    () => (board?.matches ?? []).filter((match) => match.phase === 'SWISS'),
    [board],
  );
  const swissRound = swissMatches.length ? Math.max(...swissMatches.map((m) => m.round_no)) : 0;
  const swissRoundDone =
    swissMatches.length > 0 &&
    swissMatches
      .filter((match) => match.round_no === swissRound)
      .every((m) => m.status === 'FINISHED');
  const swissStandingsRows = board?.swiss_standings ?? [];
  const swissQualifiedCount = swissStandingsRows.filter((row) => row.wins >= 3).length;
  const swissEliminatedCount = swissStandingsRows.filter((row) => row.losses >= 3).length;
  const swissActiveCount = swissStandingsRows.filter(
    (row) => row.wins < 3 && row.losses < 3,
  ).length;
  const swissFinished = swissRoundDone && swissActiveCount === 0 && swissQualifiedCount === 4;

  const playoffMatches = (board?.matches ?? []).filter((match) => match.phase === 'PLAYOFF');
  const semifinals = playoffMatches.filter((match) => match.stage === 'SEMIFINAL');
  const final = playoffMatches.find((match) => match.stage === 'FINAL');
  const hasFinal = Boolean(final);
  const canFinish =
    final?.status === 'FINISHED' &&
    final.team_one &&
    final.team_two &&
    isValidBoScore(final.bo, final.score_one, final.score_two);
  const firstWon = final && final.score_one > final.score_two;
  const semifinalsDone = semifinals.length > 0 && semifinals.every((m) => m.status === 'FINISHED');
  const nirvanaSemifinals = playoffMatches.filter((match) => match.stage === 'NIRVANA_SEMIFINAL');
  const nirvanaSemifinalsDone =
    nirvanaSemifinals.length === 2 && nirvanaSemifinals.every((m) => m.status === 'FINISHED');

  const championTeam =
    board?.season.status === 'FINISHED'
      ? (board.teams.find((team) => team.final_rank === 1) ?? null)
      : null;

  const scheduleGroups = useMemo(
    () => groupByScheduleSlot(board?.matches ?? [], roundRobin),
    [board, roundRobin],
  );
  const canRealignSchedule = (board?.matches ?? []).some(
    (match) => !roundRobin || match.phase !== 'POINTS',
  );

  const pairTeams = (board?.teams ?? []).filter((team) =>
    pairForm.some((p) => p.teamOneId === team.id || p.teamTwoId === team.id),
  );
  const canAdjustSemis =
    board?.season.status === 'PLAYOFFS' &&
    !hasFinal &&
    semifinals.length === 2 &&
    semifinals.every(
      (m) =>
        m.status === 'CREATED' &&
        !m.score_one &&
        !m.score_two &&
        !m.import_target &&
        !m.records_confirmed &&
        !m.record_count,
    );

  function openScore(match: SeasonMatch) {
    setScoreMatchId(match.id);
    setScoreOne(match.score_one);
    setScoreTwo(match.score_two);
  }
  function openSchedule(match: SeasonMatch) {
    setScheduleMatchId(match.id);
    setScheduleValue(match.scheduled_at ? beijingLocalInput(match.scheduled_at) : '');
  }
  function clearDrag() {
    setDragMatchId(null);
    setDropMatchId(null);
  }
  function swapMatches(sourceMatchId: number, targetMatchId: number) {
    if (!canSwapSchedule || run.isPending || sourceMatchId === targetMatchId) return;
    run.mutate({
      url: '/api/admin/season/match/swap-schedule',
      body: { seasonId, sourceMatchId, targetMatchId },
      fallback: '两场赛程已对调',
    });
  }
  function selectSwap(matchId: number) {
    if (selectedSwapId === null) {
      setSelectedSwapId(matchId);
    } else {
      setSelectedSwapId(null);
      swapMatches(selectedSwapId, matchId);
    }
  }
  function openPairing(mode: 'create' | 'adjust' | 'nirvana') {
    if (mode === 'create') {
      const participants = new Set(pointsMatches.flatMap((m) => [m.team_one_id, m.team_two_id]));
      const ids = roundRobin
        ? (board?.standings ?? [])
            .filter((row) => participants.has(row.team_id))
            .slice(0, 4)
            .map((row) => row.team_id)
        : swissStandingsRows
            .filter((row) => row.wins >= 3)
            .sort((a, b) => a.losses - b.losses || b.diff - a.diff || a.team_id - b.team_id)
            .map((row) => row.team_id);
      if (ids.length !== 4) return void message.error('请先确认四支晋级战队');
      setPairForm([
        { teamOneId: ids[0], teamTwoId: ids[3] },
        { teamOneId: ids[1], teamTwoId: ids[2] },
      ]);
    } else {
      setPairForm(
        (mode === 'nirvana' ? nirvanaSemifinals : semifinals).map((m) => ({
          matchId: m.id,
          teamOneId: m.team_one_id,
          teamTwoId: m.team_two_id,
        })),
      );
    }
    setPairMode(mode);
  }

  function swapPairTeam(from: number, to: number) {
    const swap = (id: number) => (id === from ? to : id === to ? from : id);
    setPairForm((prev) =>
      prev.map((p) => ({ ...p, teamOneId: swap(p.teamOneId), teamTwoId: swap(p.teamTwoId) })),
    );
  }
  function openPrize() {
    setPrizeForm(Object.fromEntries(PRIZE_PLACES.map((place) => [place, prizePool[place] ?? 0])));
    setPrizeOpen(true);
  }

  if (!Number.isInteger(seasonId) || seasonId <= 0) {
    return (
      <Alert
        type="error"
        showIcon
        title="赛事编号无效"
        action={<Button href="/seasons">返回列表</Button>}
      />
    );
  }

  const scoreMatch =
    scoreMatchId !== null
      ? (board?.matches ?? []).find((match) => match.id === scoreMatchId)
      : null;
  const scheduleMatch =
    scheduleMatchId !== null
      ? (board?.matches ?? []).find((match) => match.id === scheduleMatchId)
      : null;
  const lineupMatch = board?.matches.find((match) => match.id === lineupMatchId);

  return (
    <>
      <div className="page-title">
        <div>
          <Typography.Title level={2}>战队赛管理</Typography.Title>
          <p>
            <Link to="/seasons">战队赛事</Link> ·{' '}
            {board ? `${board.season.name}（#${seasonId}）` : '加载中…'}
          </p>
        </div>
        <Space wrap>
          {isCoreAdmin && board && (
            <Button icon={<EditOutlined />} onClick={() => setEditingSeason(true)}>
              编辑赛事
            </Button>
          )}
          <Refresh run={boardQuery.refetch} loading={boardQuery.isFetching} />
          <Button onClick={() => navigate('/seasons')}>返回列表</Button>
        </Space>
      </div>
      {isCoreAdmin && board && editingSeason && (
        <SeasonEditor season={board.season} onClose={() => setEditingSeason(false)} />
      )}
      <QueryError error={boardQuery.error} retry={boardQuery.refetch} />
      {boardQuery.isPending ? (
        <Card className="content-card">
          <div className="loading-state">
            <Spin />
          </div>
        </Card>
      ) : board ? (
        <>
          <Card className="content-card">
            <Space orientation="vertical" size={16} style={{ width: '100%' }}>
              <Space wrap>
                <Status value={board.season.status} />
                {board.season.schedule_mode && (
                  <Tag>{SEASON_SCHEDULE_MODE_LABEL[board.season.schedule_mode]}</Tag>
                )}
                {board.season.start_date ? (
                  <Typography.Text type="secondary">
                    {dateText(board.season.start_date)}
                  </Typography.Text>
                ) : null}
                {championTeam ? (
                  <Tag color="gold" icon={<TrophyOutlined />}>
                    周冠军：{championTeam.name}
                    {championTeam.abbr ? `（${championTeam.abbr}）` : ''}
                  </Tag>
                ) : null}
              </Space>

              {canToggleLock || (isCoreAdmin && board.matches.length > 0) ? (
                <Space wrap>
                  <Typography.Text type="secondary">开赛与晋级</Typography.Text>
                  {swissMode && (drafting || locked) && (
                    <Typography.Text type="secondary">
                      登峰组 {board.teams.length}/8 队 · 首轮随机抽签
                    </Typography.Text>
                  )}
                  {canToggleLock && (
                    <Popconfirm
                      title={drafting ? '锁定名单并截止报名？' : '解锁名单并重新开放报名？'}
                      description={
                        swissMode
                          ? drafting
                            ? '锁定后截止报名，可生成瑞士轮首轮对阵。'
                            : '重新开放报名，保留已有首轮对阵和排期。'
                          : drafting
                            ? '锁定后可以生成赛程。如需增补战队，可再次解锁。'
                            : '已排的对阵、时间和顺序会保留为草稿。重新锁定后生成赛程，只补排缺少的对阵。'
                      }
                      okText="确认"
                      cancelText="取消"
                      onConfirm={() =>
                        run.mutate({
                          url: '/api/admin/season/roster/lock',
                          body: { seasonId, locked: drafting },
                          fallback: '名单状态已更新',
                        })
                      }
                    >
                      <Button
                        size="small"
                        type={drafting ? 'primary' : 'default'}
                        disabled={swissMode && drafting && board.teams.length !== 8}
                        loading={run.isPending}
                      >
                        {drafting ? '锁定名单' : '解锁名单'}
                      </Button>
                    </Popconfirm>
                  )}
                  {canGenerateSchedule && (
                    <Popconfirm
                      title={
                        swissMode
                          ? hasDraft
                            ? '恢复瑞士轮首轮赛程？'
                            : '抽签生成瑞士轮首轮？'
                          : '生成 BO3 单循环赛程？'
                      }
                      description={
                        swissMode
                          ? hasDraft
                            ? '沿用已保存的对阵和时间，不重新抽签。'
                            : '8 队随机配对，共 4 场 BO3。起始周六 19:30 开赛，每轮打完后可生成下一轮，默认安排在次日 19:30。'
                          : hasDraft
                            ? '保留草稿中的全部排期，缺少的对阵从最后一场的次日开始每天补排一场。确认后进入积分赛。'
                            : '所有战队两两交手一次。生成后进入积分赛，可逐场修改开赛时间。'
                      }
                      okText="生成"
                      cancelText="取消"
                      onConfirm={() =>
                        run
                          .mutateAsync({
                            url: '/api/admin/season/schedule/generate',
                            body: { seasonId },
                            fallback: '赛程已生成',
                          })
                          .catch(() => undefined)
                      }
                    >
                      <Button
                        type="primary"
                        size="small"
                        loading={run.isPending}
                        disabled={swissMode ? board.teams.length !== 8 : board.teams.length < 4}
                      >
                        {swissMode
                          ? hasDraft
                            ? '恢复首轮赛程'
                            : '生成瑞士轮首轮赛程'
                          : '生成赛程'}
                      </Button>
                    </Popconfirm>
                  )}
                  {canRealignSchedule ? (
                    <Popconfirm
                      title="修正赛程时间？"
                      description={
                        roundRobin
                          ? '按本届起始日期修正淘汰赛的默认开赛时间，保留组内循环的逐场排期。'
                          : '按本届起始日期修正为北京时间，不影响对阵、比分、战绩或阵容。'
                      }
                      okText="确认修正"
                      cancelText="取消"
                      onConfirm={() =>
                        run.mutate({
                          url: `/api/admin/season/reschedule`,
                          body: { seasonId },
                          fallback: '赛程时间已修正',
                        })
                      }
                    >
                      <Button size="small" icon={<CalendarOutlined />} loading={run.isPending}>
                        修正赛程时间
                      </Button>
                    </Popconfirm>
                  ) : null}
                  {isCoreAdmin &&
                    board.season.status === 'PLAYOFFS' &&
                    (canFinish && final ? (
                      <Popconfirm
                        title="确认结束赛事？"
                        description={
                          <Space direction="vertical" size={4}>
                            <span>
                              决赛 · {final.team_one?.name} {final.score_one} : {final.score_two}{' '}
                              {final.team_two?.name}
                            </span>
                            <strong>
                              冠军 · {firstWon ? final.team_one?.name : final.team_two?.name}
                            </strong>
                            <span>
                              亚军 · {firstWon ? final.team_two?.name : final.team_one?.name}
                            </span>
                            {prizePlaces.map((place) => (
                              <span key={place}>
                                {PRIZE_PLACE_LABELS[place]} · 每人 {prizePool[place]} 冠军币
                              </span>
                            ))}
                            <span>
                              {board.season.prize_distributed
                                ? '奖励已发放，不会重复发放。'
                                : prizePlaces.length
                                  ? '确认后将结算名次并发放奖励。'
                                  : '未设置奖励，仅结算名次。'}
                            </span>
                          </Space>
                        }
                        okText="确认结束"
                        cancelText="取消"
                        onConfirm={() =>
                          run.mutate({
                            url: '/api/admin/season/finish',
                            body: {
                              seasonId,
                              finalId: final.id,
                              winnerId: firstWon ? final.team_one_id : final.team_two_id,
                              runnerUpId: firstWon ? final.team_two_id : final.team_one_id,
                              scoreOne: final.score_one,
                              scoreTwo: final.score_two,
                              prizePoolJson: board.season.prize_pool_json,
                            },
                            fallback: '赛事已结束',
                          })
                        }
                      >
                        <Button
                          size="small"
                          type="primary"
                          icon={<TrophyOutlined />}
                          loading={run.isPending}
                        >
                          结束赛事
                        </Button>
                      </Popconfirm>
                    ) : (
                      <Space size={6}>
                        <Button size="small" disabled icon={<TrophyOutlined />}>
                          结束赛事
                        </Button>
                        <Typography.Text type="secondary">
                          {hasFinal ? '请先录入有效的决赛比分' : '请先生成决赛'}
                        </Typography.Text>
                      </Space>
                    ))}
                  {board.season.status === 'POINTS' && legacyPointsReady ? (
                    <Button
                      size="small"
                      type="primary"
                      loading={run.isPending}
                      onClick={() =>
                        run.mutate({
                          url: `/api/admin/season/nirvana-playoffs`,
                          body: { seasonId },
                          fallback: '涅槃组四强已生成',
                        })
                      }
                    >
                      生成涅槃组四强（BO5）
                    </Button>
                  ) : null}
                  {!swissMode &&
                  board.season.status === 'PLAYOFFS' &&
                  nirvanaSemifinalsDone &&
                  !swissMatches.length ? (
                    <Button
                      size="small"
                      type="primary"
                      loading={run.isPending}
                      onClick={() =>
                        run.mutate({
                          url: `/api/admin/season/swiss/start`,
                          body: { seasonId },
                          fallback: '瑞士轮第 1 轮已生成',
                        })
                      }
                    >
                      开始瑞士轮
                    </Button>
                  ) : null}
                  {board.season.status === 'SWISS' && swissRoundDone && swissActiveCount > 0 ? (
                    <Button
                      size="small"
                      type="primary"
                      loading={run.isPending}
                      onClick={() =>
                        run.mutate({
                          url: `/api/admin/season/swiss/advance`,
                          body: { seasonId },
                          fallback: '瑞士轮已推进',
                        })
                      }
                    >
                      瑞士轮下一轮
                    </Button>
                  ) : null}
                  {(board.season.status === 'SWISS' && swissFinished) ||
                  (board.season.status === 'POINTS' && roundRobinPlayoffsReady) ? (
                    <Button
                      size="small"
                      type="primary"
                      loading={run.isPending}
                      onClick={() => openPairing('create')}
                    >
                      安排 BO5 半决赛
                    </Button>
                  ) : null}
                  {canAdjustSemis && (
                    <Button
                      size="small"
                      icon={<SwapOutlined />}
                      onClick={() => openPairing('adjust')}
                    >
                      调整四强对阵
                    </Button>
                  )}
                  {board.season.status === 'PLAYOFFS' && semifinals.length > 0 && !hasFinal ? (
                    <Button
                      size="small"
                      type="primary"
                      disabled={!semifinalsDone}
                      loading={run.isPending}
                      onClick={() =>
                        run.mutate({
                          url: `/api/admin/season/final`,
                          body: { seasonId },
                          fallback: '决赛已生成',
                        })
                      }
                    >
                      生成决赛
                    </Button>
                  ) : null}
                </Space>
              ) : null}

              {board.season.status === 'SWISS' && swissMatches.length > 0 ? (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  瑞士轮为 BO3：赢 3 场晋级，输 3 场淘汰。当前已晋级 {swissQualifiedCount} 支 /
                  已淘汰 {swissEliminatedCount} 支 / 待定 {swissActiveCount} 支
                </Typography.Text>
              ) : null}
            </Space>
          </Card>

          <Collapse
            key={board.season.id}
            className="content-card season-panel"
            expandIconPlacement="end"
            items={[
              {
                key: 'schedule',
                label: `${hasDraft ? '赛程草稿' : '赛程和战果'}（${board.matches.length} 场）`,
                children: (
                  <>
                    {isCoreAdmin && board.matches.some((m) => m.status !== 'FINISHED') ? (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12, display: 'block', marginBottom: 8 }}
                      >
                        {canSwapSchedule
                          ? '拖住左侧手柄放到另一场未结束的比赛上即可交换赛程，也可依次点击两个手柄。'
                          : '可调整未结束场次的开赛时间。'}
                      </Typography.Text>
                    ) : null}
                    {swissStandingsRows.length ? (
                      <Space wrap style={{ marginBottom: 12 }}>
                        {swissStandingsRows.map((row) => (
                          <Tag
                            key={row.team_id}
                            color={row.wins >= 3 ? 'green' : row.losses >= 3 ? 'red' : 'default'}
                          >
                            {row.name} {row.wins}-{row.losses}
                            {row.wins >= 3 ? ' · 已晋级四强' : row.losses >= 3 ? ' · 已淘汰' : ''}
                          </Tag>
                        ))}
                      </Space>
                    ) : null}
                    {scheduleGroups.length ? (
                      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
                        {nirvanaSemifinals.length === 2 &&
                        nirvanaSemifinals.every((match) => match.status === 'CREATED') &&
                        isCoreAdmin ? (
                          <Button
                            size="small"
                            icon={<SwapOutlined />}
                            style={{ marginInlineStart: 10 }}
                            onClick={() => openPairing('nirvana')}
                          >
                            调整四强对阵
                          </Button>
                        ) : null}
                        {scheduleGroups.map((group) => (
                          <div key={group.key} style={{ marginTop: 8 }}>
                            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                              {group.label}
                            </Typography.Text>
                            <div
                              style={{
                                marginTop: 4,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 8,
                              }}
                            >
                              {group.matches.map((match) => (
                                <div
                                  key={match.id}
                                  className="season-schedule-match"
                                  data-swap-source={
                                    dragMatchId === match.id || selectedSwapId === match.id
                                      ? true
                                      : undefined
                                  }
                                  data-swap-target={dropMatchId === match.id ? true : undefined}
                                  onDragOver={(event) => {
                                    if (
                                      !canSwapSchedule ||
                                      run.isPending ||
                                      match.status === 'FINISHED' ||
                                      dragMatchId === null ||
                                      dragMatchId === match.id
                                    )
                                      return;
                                    event.preventDefault();
                                    event.dataTransfer.dropEffect = 'move';
                                    setDropMatchId(match.id);
                                  }}
                                  onDragLeave={(event) => {
                                    if (
                                      event.relatedTarget instanceof Node &&
                                      event.currentTarget.contains(event.relatedTarget)
                                    )
                                      return;
                                    setDropMatchId((current) =>
                                      current === match.id ? null : current,
                                    );
                                  }}
                                  onDrop={(event) => {
                                    if (dragMatchId === null || match.status === 'FINISHED') return;
                                    event.preventDefault();
                                    swapMatches(dragMatchId, match.id);
                                    clearDrag();
                                  }}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    flexWrap: 'wrap',
                                    padding: '8px 12px',
                                  }}
                                >
                                  {canSwapSchedule && match.status !== 'FINISHED' && (
                                    <Button
                                      className="season-schedule-drag-handle"
                                      size="small"
                                      type="text"
                                      icon={<HolderOutlined />}
                                      aria-label={`交换赛程：${match.team_one?.name ?? '待定'} 对 ${match.team_two?.name ?? '待定'}`}
                                      aria-pressed={selectedSwapId === match.id}
                                      title="拖拽交换赛程"
                                      disabled={run.isPending}
                                      draggable={!run.isPending}
                                      onDragStart={(event) => {
                                        event.dataTransfer.setData('text/plain', String(match.id));
                                        event.dataTransfer.effectAllowed = 'move';
                                        setSelectedSwapId(null);
                                        setDragMatchId(match.id);
                                      }}
                                      onDragEnd={clearDrag}
                                      onClick={() => selectSwap(match.id)}
                                      onKeyDown={(event) => {
                                        if (event.key === 'Escape') setSelectedSwapId(null);
                                      }}
                                    />
                                  )}
                                  {roundRobin && group.key !== 'unset' && (
                                    <Typography.Text type="secondary">
                                      {formatScheduleTime(match.scheduled_at)}
                                    </Typography.Text>
                                  )}
                                  <span style={{ minWidth: 130 }}>
                                    {match.team_one?.name ?? '待定'}
                                    {match.team_one?.abbr ? `（${match.team_one.abbr}）` : ''}
                                  </span>
                                  <Tag>{match.bo}</Tag>
                                  {(!roundRobin || match.phase !== 'POINTS') && (
                                    <Tag color="blue">{seasonMatchStageLabel(match)}</Tag>
                                  )}
                                  <span style={{ minWidth: 130 }}>
                                    {match.team_two?.name ?? '待定'}
                                    {match.team_two?.abbr ? `（${match.team_two.abbr}）` : ''}
                                  </span>
                                  {match.status === 'FINISHED' ? (
                                    <Typography.Text strong>
                                      {match.score_one} : {match.score_two}
                                    </Typography.Text>
                                  ) : (
                                    <Typography.Text type="secondary">未打</Typography.Text>
                                  )}
                                  <Space size={4} style={{ marginInlineStart: 'auto' }}>
                                    {isCoreAdmin &&
                                      match.status !== 'FINISHED' &&
                                      !match.score_one &&
                                      !match.score_two &&
                                      match.team_one &&
                                      match.team_two && (
                                        <Button
                                          size="small"
                                          type="link"
                                          onClick={() => setLineupMatchId(match.id)}
                                        >
                                          调整阵容
                                        </Button>
                                      )}
                                    {isCoreAdmin &&
                                    ['POINTS', 'SWISS', 'PLAYOFFS'].includes(board.season.status) &&
                                    match.status !== 'FINISHED' ? (
                                      <Button
                                        size="small"
                                        type="link"
                                        onClick={() => openScore(match)}
                                      >
                                        录入战果
                                      </Button>
                                    ) : null}
                                    {isCoreAdmin && match.status === 'FINISHED' ? (
                                      <Button
                                        size="small"
                                        type="link"
                                        icon={<EditOutlined />}
                                        onClick={() => openScore(match)}
                                      >
                                        修改比分
                                      </Button>
                                    ) : null}
                                    {isCoreAdmin ? (
                                      <Button
                                        size="small"
                                        type="link"
                                        icon={<CalendarOutlined />}
                                        onClick={() => openSchedule(match)}
                                      >
                                        开赛时间
                                      </Button>
                                    ) : null}
                                    {isCoreAdmin && match.status === 'FINISHED' ? (
                                      <Popconfirm
                                        title="重置到开赛前？"
                                        description="将清空本场比分与已录入战绩，并恢复到未开赛状态。"
                                        okText="重置"
                                        okButtonProps={{ danger: true }}
                                        cancelText="取消"
                                        onConfirm={() =>
                                          run.mutate({
                                            url: `/api/admin/season/match/reset`,
                                            body: { matchId: match.id },
                                            fallback: '场次已重置到开赛前',
                                          })
                                        }
                                      >
                                        <Button
                                          size="small"
                                          type="link"
                                          danger
                                          icon={<ReloadOutlined />}
                                        >
                                          重置
                                        </Button>
                                      </Popconfirm>
                                    ) : null}
                                  </Space>
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </Space>
                    ) : (
                      <Empty description="暂无赛程" />
                    )}
                  </>
                ),
              },
            ]}
          />

          <SeasonTeams
            key={board.season.id}
            board={board}
            core={isCoreAdmin}
            onChanged={invalidate}
          />
          {lineupMatch && (
            <SeasonLineup
              key={lineupMatch.id}
              match={lineupMatch}
              teams={board.teams}
              onClose={() => setLineupMatchId(null)}
              onChanged={invalidate}
            />
          )}

          <Card className="content-card" title="冠军池">
            <Space wrap>
              {prizePlaces.length ? (
                prizePlaces.map((place) => (
                  <Tag key={place}>
                    {PRIZE_PLACE_LABELS[place]} {prizePool[place]} 冠军币 / 人
                  </Tag>
                ))
              ) : (
                <Typography.Text type="secondary">未设置</Typography.Text>
              )}
              {isCoreAdmin && (
                <Button size="small" onClick={openPrize}>
                  设置冠军池
                </Button>
              )}
              {board.season.prize_distributed ? <Tag color="green">奖金已发放</Tag> : null}
            </Space>
          </Card>

          <Modal
            title={`录入战果 · ${scoreMatch ? `${scoreMatch.team_one?.name ?? '待定'} vs ${scoreMatch.team_two?.name ?? '待定'}` : ''}`}
            open={scoreMatchId !== null}
            okText={scoreMatch?.status === 'FINISHED' ? '保存比分' : '确认录入'}
            cancelText="取消"
            confirmLoading={run.isPending}
            onCancel={() => setScoreMatchId(null)}
            onOk={() => {
              if (scoreMatchId === null) return;
              run.mutate(
                {
                  url: `/api/admin/season/match/finish`,
                  body: { matchId: scoreMatchId, scoreOne, scoreTwo },
                  fallback: scoreMatch?.status === 'FINISHED' ? '比分已修改' : '战果已录入',
                },
                { onSuccess: () => setScoreMatchId(null) },
              );
            }}
          >
            <Space size={12}>
              <InputNumber
                min={0}
                max={3}
                value={scoreOne}
                onChange={(v) => setScoreOne(Number(v) || 0)}
              />
              <span>:</span>
              <InputNumber
                min={0}
                max={3}
                value={scoreTwo}
                onChange={(v) => setScoreTwo(Number(v) || 0)}
              />
            </Space>
          </Modal>

          <Modal
            title={`修改开赛时间 · ${scheduleMatch ? `${scheduleMatch.team_one?.name ?? '待定'} vs ${scheduleMatch.team_two?.name ?? '待定'}` : ''}`}
            open={scheduleMatchId !== null}
            okText="保存时间"
            cancelText="取消"
            confirmLoading={run.isPending}
            onCancel={() => setScheduleMatchId(null)}
            onOk={() => {
              if (scheduleMatchId === null || !scheduleValue) {
                void message.error('请选择开赛时间');
                return;
              }
              run.mutate(
                {
                  url: `/api/admin/season/match/reschedule`,
                  body: { matchId: scheduleMatchId, scheduledAt: scheduleValue.replace('T', ' ') },
                  fallback: '开赛时间已更新',
                },
                { onSuccess: () => setScheduleMatchId(null) },
              );
            }}
          >
            <Space orientation="vertical" size={8} style={{ width: '100%' }}>
              <input
                type="datetime-local"
                value={scheduleValue}
                onChange={(event) => setScheduleValue(event.target.value)}
                style={{ width: '100%' }}
              />
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                时间按北京时间（UTC+8）保存，不影响比分、战绩或对阵。
              </Typography.Text>
            </Space>
          </Modal>

          <Modal
            title={
              pairMode === 'nirvana'
                ? '调整涅槃组四强对阵'
                : pairMode === 'create'
                  ? '安排 BO5 半决赛'
                  : '调整四强对阵'
            }
            open={pairMode !== null}
            okText={pairMode === 'create' ? '生成半决赛' : '保存对阵'}
            cancelText="取消"
            confirmLoading={run.isPending}
            onCancel={() => setPairMode(null)}
            onOk={() => {
              const flat = pairForm.flatMap((pair) => [pair.teamOneId, pair.teamTwoId]);
              if (flat.some((teamId) => teamId === null)) {
                void message.error('请为每场半决赛选择双方战队');
                return;
              }
              if (new Set(flat).size !== 4) {
                void message.error('四支战队不能重复');
                return;
              }
              run.mutate(
                {
                  url:
                    pairMode === 'nirvana'
                      ? '/api/admin/season/nirvana-pairing'
                      : '/api/admin/season/playoffs',
                  body: { seasonId, action: pairMode, pairs: pairForm },
                  fallback: '对阵已调整',
                },
                { onSuccess: () => setPairMode(null) },
              );
            }}
          >
            <Space orientation="vertical" size={12} style={{ width: '100%' }}>
              <Typography.Text type="secondary">
                选择其他战队会自动交换双方位置，确保每队只出场一次。
                {pairMode === 'adjust' ? '保存后保留原场次和开赛时间。' : ''}
              </Typography.Text>
              {pairForm.map((pair, index) => {
                const match = semifinals.find((m) => m.id === pair.matchId);
                return (
                  <div key={pair.matchId ?? index}>
                    <Typography.Text strong>
                      半决赛 {index + 1}
                      {match ? ' · ' + dateText(match.scheduled_at) : ''}
                    </Typography.Text>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                      {[pair.teamOneId, pair.teamTwoId].map((id, side) => (
                        <Fragment key={side}>
                          {side === 1 && <span>VS</span>}
                          <Select
                            aria-label={'半决赛 ' + (index + 1) + ' 战队 ' + (side + 1)}
                            style={{ flex: 1, minWidth: 0 }}
                            value={id}
                            options={pairTeams.map((team) => ({
                              value: team.id,
                              label: team.name + (team.abbr ? '（' + team.abbr + '）' : ''),
                            }))}
                            onChange={(to) => swapPairTeam(id, to)}
                          />
                        </Fragment>
                      ))}
                    </div>
                  </div>
                );
              })}
            </Space>
          </Modal>

          <Modal
            title={`冠军池 · ${board.season.name}`}
            open={isCoreAdmin && prizeOpen}
            okText="保存"
            cancelText="取消"
            confirmLoading={run.isPending}
            onCancel={() => setPrizeOpen(false)}
            onOk={() =>
              run.mutate(
                {
                  url: `/api/admin/season/prize/${seasonId}`,
                  body: { prize_pool: prizeForm },
                  fallback: '冠军池已保存',
                },
                { onSuccess: () => setPrizeOpen(false) },
              )
            }
          >
            <Space orientation="vertical" size={12} style={{ width: '100%' }}>
              {PRIZE_PLACES.map((place) => (
                <div key={place} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <Typography.Text style={{ width: 72 }}>
                    {PRIZE_PLACE_LABELS[place]}
                  </Typography.Text>
                  <InputNumber
                    min={0}
                    max={1000000}
                    style={{ width: 180 }}
                    value={prizeForm[place] ?? 0}
                    onChange={(value) =>
                      setPrizeForm((prev) => ({ ...prev, [place]: Number(value ?? 0) }))
                    }
                    suffix="冠军币 / 人"
                  />
                </div>
              ))}
            </Space>
          </Modal>
        </>
      ) : null}
    </>
  );
}
