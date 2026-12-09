/**
 * 后台管理的前端可复用选项与文案。
 * 放在 lib 下（而非 server 下）是因为客户端组件也要用，不能依赖 Prisma。
 */

/** 段位白名单（后台校验与下拉共用）。 */
export const RANKS: readonly string[] = [
  '王者',
  '宗师',
  '大师+',
  '大师',
  '钻石+',
  '钻石',
  '翡翠',
  '铂金',
  '黄金',
  '白银',
  '青铜',
  '黑铁',
  '未定段',
  '',
];

export const RANK_OPTIONS = RANKS.map((rank) => ({
  value: rank,
  label: rank || '未设置',
}));

/**
 * 注册表单可选段位：只列常规大段（「未定段」/空串/「大师+」不是可选项）。
 * 段位是**选填**的，注册时没选也没关系，之后可在个人中心提交修改申请。
 */
export const REGISTER_RANK_OPTIONS = RANK_OPTIONS.filter(
  (option) => option.value && option.value !== '未定段' && option.value !== '大师+',
);

/**
 * 归一化段位：库里统一用空串表示「未填写」，「未定段」折算成空串，
 * 白名单以外的值当作未填写。
 */
export function normalizeRank(value: unknown): string {
  const rank = typeof value === 'string' ? value.trim() : '';
  if (!rank || rank === '未定段') return '';
  return RANKS.includes(rank) ? rank : '';
}

/**
 * 段位图标：资源在 public/assets/rank 下，按英文大段命名。
 * 键与上面的 RANKS 中文词表一一对应（王者 = 嘴强王者 / Challenge）。
 * 「未定段」与空串没有对应资源，按无图标处理。
 */
export const RANK_ICON: Record<string, string> = {
  王者: '/assets/rank/Challenge.png',
  宗师: '/assets/rank/Grandmaster.png',
  '大师+': '/assets/rank/Master.png',
  大师: '/assets/rank/Master.png',
  '钻石+': '/assets/rank/Diamond.png',
  钻石: '/assets/rank/Diamond.png',
  翡翠: '/assets/rank/Emerald.png',
  铂金: '/assets/rank/Platinum.png',
  黄金: '/assets/rank/Gold.png',
  白银: '/assets/rank/Silver.png',
  青铜: '/assets/rank/Bronze.png',
  黑铁: '/assets/rank/Iron.png',
};

/** 段位图标地址；未设置、未定段或词表以外的段位返回空串。 */
export const rankIcon = (rank: string | null | undefined) => RANK_ICON[(rank ?? '').trim()] ?? '';

export const SIX_TEAM_FORMAT = '六队模式';
/** 六队模式2.0：6 队单败淘汰，分两天进行，第一天 6进4 与 4进2（BO3），第二天决赛（BO5）。 */
export const SIX_TEAM_FORMAT_V2 = '六队模式2.0';
/** 历史八队赛制：8 队单败淘汰，第一天 8进4 与 4进2（BO3），第二天决赛（BO5）。 */
export const EIGHT_TEAM_FORMAT = '八队模式';
/** 现行八队模式保留已存储的赛制标识。8 队单败淘汰，一天打完，四分之一决赛 BO3、半决赛 BO1、决赛 BO3。 */
export const EIGHT_TEAM_FORMAT_V2 = '八队模式2.0';
export function matchFormatLabel(bo: string) {
  return bo === EIGHT_TEAM_FORMAT_V2 ? EIGHT_TEAM_FORMAT : bo;
}

export const CUSTOM_FORMAT = '自定义赛事';
export const BO_OPTIONS = ['BO3', 'BO5', SIX_TEAM_FORMAT, EIGHT_TEAM_FORMAT_V2, CUSTOM_FORMAT];
export const CUSTOM_TEAM_COUNTS = [4, 6, 8];
export const ROUND_FORMATS = ['BO1', 'BO3', 'BO5'];

export function matchTeamLimit(bo: string, customTeamCount = 0): number | null {
  if (bo === CUSTOM_FORMAT) return customTeamCount || null;
  if (bo === 'BO5') return 2;
  if (bo === 'BO3') return 4;
  if (bo === SIX_TEAM_FORMAT || bo === SIX_TEAM_FORMAT_V2) return 6;
  if (bo === EIGHT_TEAM_FORMAT || bo === EIGHT_TEAM_FORMAT_V2) return 8;
  return null;
}

export function meetsSignupRank(rank: unknown, minimum: string) {
  if (!minimum) return true;
  const normalized = normalizeRank(rank);
  return Boolean(normalized) && RANKS.indexOf(normalized) <= RANKS.indexOf(minimum);
}

export function signupRankError(rank: unknown, minimum: string, maximum: string) {
  const normalized = normalizeRank(rank);
  if (!meetsSignupRank(normalized, minimum)) return `最低报名段位为${minimum}`;
  if (maximum && (!normalized || !meetsSignupRank(maximum, normalized))) {
    return `最高报名段位为${maximum}`;
  }
  return null;
}

/** 按赛制和轮次返回本轮 BO；普通 BO 赛制直接原样返回。 */
export function boForRound(format: string, roundNo: number, roundFormats?: readonly string[]) {
  if (format === CUSTOM_FORMAT) return roundFormats?.[roundNo - 1] ?? 'BO3';
  if (format === SIX_TEAM_FORMAT) return roundNo === 2 ? 'BO1' : 'BO3';
  // 六队模式2.0：第一天两轮 BO3，第二天决赛 BO5。
  if (format === SIX_TEAM_FORMAT_V2) return roundNo >= 3 ? 'BO5' : 'BO3';
  // 八队模式：前两轮 BO3，决赛 BO5。
  if (format === EIGHT_TEAM_FORMAT) return roundNo >= 3 ? 'BO5' : 'BO3';
  // 现行八队模式：四分之一决赛 BO3、半决赛 BO1、决赛 BO3。
  if (format === EIGHT_TEAM_FORMAT_V2) return roundNo === 2 ? 'BO1' : 'BO3';
  return format;
}

/** 各赛制一方获胜所需的局数（BO2 平局制，最多胜 2 局）。 */
export const BO_WINS: Record<string, number> = { BO1: 1, BO2: 2, BO3: 2, BO5: 3 };

/**
 * 普通 BO 赛制的小场局数（最多可能打的局）：BO1=1、BO2=2、BO3=3、BO5=5。
 * 战队赛制字符串（六队模式等）不是普通 BO，无法按局拆盘，返回 0。
 */
export const BO_GAME_COUNT: Record<string, number> = { BO1: 1, BO2: 2, BO3: 3, BO5: 5 };

export function gameCountForBo(bo: string): number {
  return BO_GAME_COUNT[bo] ?? 0;
}

/** 盘口的小场局次展示名：GAME_WIN 显示「第 N 局」，否则为「大场」。 */
export function marketRoundLabel(marketKind: string, roundNo: number | null | undefined): string {
  if (marketKind === 'GAME_WIN' && roundNo != null && roundNo > 0) return `第 ${roundNo} 局`;
  return '大场';
}

/**
 * 各赛制允许的最终比分（不区分蓝红队，两种顺序都合法）。
 * BO1 必须 1-0，BO2 必须 2-0 / 0-2 / 1-1，BO3 必须 2-0 / 2-1，BO5 必须 3-0 / 3-1 / 3-2。
 */
export const BO_VALID_SCORES: Record<string, [number, number][]> = {
  BO1: [
    [1, 0],
    [0, 1],
  ],
  BO2: [
    [2, 0],
    [0, 2],
    [1, 1],
  ],
  BO3: [
    [2, 0],
    [0, 2],
    [2, 1],
    [1, 2],
  ],
  BO5: [
    [3, 0],
    [0, 3],
    [3, 1],
    [1, 3],
    [3, 2],
    [2, 3],
  ],
};

/** 比分是否符合该赛制。未知赛制一律视为不合法，避免瞎写。 */
export function isValidBoScore(bo: string, scoreOne: number, scoreTwo: number): boolean {
  const valid = BO_VALID_SCORES[bo];
  return Boolean(valid) && valid.some(([a, b]) => a === scoreOne && b === scoreTwo);
}

/** 给用户的比分规则提示。 */
export function boScoreHint(bo: string): string {
  if (bo === 'BO1') return 'BO1 的比分只能是 1-0';
  if (bo === 'BO2') return 'BO2 的比分只能是 2-0、0-2 或 1-1';
  if (bo === 'BO3') return 'BO3 的比分只能是 2-0 或 2-1';
  if (bo === 'BO5') return 'BO5 的比分只能是 3-0、3-1 或 3-2';
  return '比分不符合当前赛制';
}

export const MATCH_STATUSES = ['CREATED', 'LIVE', 'FINISHED'] as const;
export type MatchStatus = (typeof MATCH_STATUSES)[number];

export const MATCH_STATUS_LABEL: Record<MatchStatus, string> = {
  CREATED: '待选人',
  LIVE: '进行中',
  FINISHED: '已结束',
};

export const MATCH_STATUS_COLOR: Record<MatchStatus, string> = {
  CREATED: 'gold',
  LIVE: 'green',
  FINISHED: 'default',
};

export const REVIEW_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEW_STATUS_LABEL: Record<ReviewStatus, string> = {
  PENDING: '待审核',
  APPROVED: '已通过',
  REJECTED: '已拒绝',
};

export const REVIEW_STATUS_COLOR: Record<ReviewStatus, string> = {
  PENDING: 'gold',
  APPROVED: 'green',
  REJECTED: 'red',
};

/** 队伍位置槽，与 roster.ts 的 POSITIONS 保持一致（客户端不能 import server 模块）。 */
export const POSITION_OPTIONS = ['TOP', 'JUG', 'MID', 'ADC', 'SUP'];

/** 报名位置在个人主、副位置之外时标记补位；资料未填写时不推断。 */
export function isOffRole(position: string, main?: string | null, sub?: string | null) {
  return (
    POSITION_OPTIONS.includes(position) &&
    [main, sub].some((value) => value != null && POSITION_OPTIONS.includes(value)) &&
    position !== main &&
    position !== sub
  );
}

/** 预设战队代号：后台「点击代号建队」用（照抄旧 admin.html 的 TEAM_CODES）。 */
export const TEAM_CODES = ['BLG', 'C9', 'DK', 'DRX', 'EDG', 'G2', 'GEN', 'HLE', 'T1', 'TES'];

export const POSITION_LABEL: Record<string, string> = {
  TOP: '上单',
  JUG: '打野',
  MID: '中单',
  ADC: '射手',
  SUP: '辅助',
};

/**
 * 位置槽只有 TOP/JUG/MID/ADC/SUP（与 roster.ts 的 POSITIONS 一致，旧项目 update_pos 同理）。
 * 数据库用 "FILL" 作默认值，语义是「未设置」，展示时与空串一样按未填写处理。
 */
export const isUnsetPosition = (position: string | null | undefined) =>
  !position || position === 'FILL';

export const positionText = (position: string) =>
  isUnsetPosition(position) ? '未填写' : (POSITION_LABEL[position] ?? position);

/** 副位置留空的哨兵值：库里与旧数据保持一致存「无」。 */
export const NO_SUB_POSITION = '无';

/** 主位置是否已经选了真实位置（未设置 / 未填 / 「无」都算没选）。 */
export const hasRealPosition = (position: string | null | undefined) =>
  !isUnsetPosition(position) && position !== NO_SUB_POSITION;

/**
 * 副位置不能与主位置相同：主位置选了真实位置时，副位置撞上就落成「无」，
 * 防止个人资料与报名表里出现「上单 + 上单」这种自相矛盾的数据。
 */
export function normalizeSubPosition(mainPosition: string, subPosition: string) {
  return hasRealPosition(mainPosition) && subPosition === mainPosition
    ? NO_SUB_POSITION
    : subPosition;
}

/** 副位置可选项：主位置选了真实位置时，把它从副位置列表里过滤掉。 */
export function subPositionChoices(mainPosition: string) {
  return hasRealPosition(mainPosition)
    ? POSITION_OPTIONS.filter((position) => position !== mainPosition)
    : POSITION_OPTIONS;
}
