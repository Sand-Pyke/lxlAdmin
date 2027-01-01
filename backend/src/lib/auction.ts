// Older rooms store the playing captain's lane. Managers never occupy a lane.
export const MANAGER = "MANAGER";
export const seats = (r: Room) => (r.captain === MANAGER ? 5 : 4);
export const budget = (_r: Room) => 100;
export const lanes = ["TOP", "JUG", "MID", "ADC", "SUP"];
export const laneName: Record<string, string> = {
  TOP: "上单",
  JUG: "打野",
  MID: "中单",
  ADC: "射手",
  SUP: "辅助",
};
export type Player = {
  id: number;
  name: string;
  role: string;
  avatar: string;
  frame: string;
  rank: string;
  intro: string;
  heroes: string;
  games: number;
  win: number;
  kda: string;
  recent: boolean[];
  team: string;
  logo: string;
  teamId: number;
};
export type Bid = { team: number; amount: number; time: number; lot: number; id: number };
export type Deal = {
  id: number;
  team: number;
  amount: number;
  kind: "成交" | "流拍" | "补位" | "保底";
  batch: number;
  time: number;
};
export type Room = {
  name: string;
  size: number;
  captain: string;
  players: Player[];
  deals: Deal[];
  bids: Bid[];
  lot: number;
  active: number;
  opens: number;
  end: number;
  left: number;
  paused: number;
  limit: number;
  order: number[];
  finished: boolean;
  auto: boolean;
  next: number;
  history: string[];
};
export function room(name: string, size: number, captain: string, players: Player[]): Room {
  return {
    name,
    size,
    captain,
    players,
    deals: [],
    bids: [],
    lot: 0,
    active: 0,
    opens: 0,
    end: 0,
    left: 0,
    paused: 0,
    limit: 0,
    order: [],
    finished: false,
    auto: false,
    next: 0,
    history: [],
  };
}
export const captains = (r: Room) => r.players.filter((x) => x.role === r.captain);
export const members = (r: Room, t: number) => r.deals.filter((d) => d.team === t);
export const balance = (r: Room, t: number) =>
  budget(r) - members(r, t).reduce((v, d) => v + d.amount, 0);
export const get = (r: Room, id: number) => r.players.find((x) => x.id === id)!;
export const pool = (r: Room) =>
  r.deals.filter((d) => !d.team && !r.deals.some((a) => a.id === d.id && a.team));
export const remaining = (r: Room) =>
  r.players.filter((p) => p.role !== r.captain && !r.deals.some((d) => d.id === p.id));
function openLanes(r: Room) {
  const sold = r.deals.filter((d) => d.team);
  return lanes.filter(
    (role) => role !== r.captain && sold.filter((d) => get(r, d.id).role === role).length < r.size,
  );
}
// Between lots this is only a completion check, never a prediction of the next draw.
export const lane = (r: Room) => (r.active ? get(r, r.active).role : openLanes(r)[0]);
export const available = (r: Room) => {
  const open = openLanes(r);
  return remaining(r).filter((p) => open.includes(p.role));
};
export const leading = (r: Room) =>
  r.active && r.bids.at(-1)?.lot === r.lot ? r.bids.at(-1) : undefined;
export function maximum(r: Room, t: number, role = r.active ? get(r, r.active).role : undefined) {
  const roster = members(r, t);
  if (
    !captains(r).some((x) => x.id === t) ||
    roster.length >= seats(r) ||
    roster.some((d) => get(r, d.id).role === role)
  )
    return 0;
  return Math.min(60, balance(r, t) - 10 * (seats(r) - 1 - roster.length));
}
// Keep position counts for the deck, without sending future players or past spending.
export function publicRoom(r: Room, me: number): Room {
  const visible = new Set(r.deals.map((d) => d.id));
  visible.add(r.active);
  const report = r.order.length > 0;
  return {
    ...r,
    history: [],
    players: r.players.map((p, i) =>
      p.role === r.captain || visible.has(p.id)
        ? p
        : {
            id: -i - 1, role: p.role, name: "", avatar: "", frame: "", rank: "", intro: "",
            heroes: "", games: 0, win: 0, kda: "", recent: [], team: "", logo: "", teamId: 0,
          },
    ),
    bids: r.bids.filter((b) => r.active && b.lot === r.lot),
    deals: r.deals.map((d) => report || d.team === me ? d : { ...d, amount: 0 }),
  };
}

export function ready(r: Room) {
  if (r.captain === MANAGER) {
    const teams = captains(r);
    return (
      [6, 8].includes(r.size) &&
      teams.length === r.size &&
      new Set(teams.map((t) => t.teamId)).size === r.size &&
      teams.every((t) => t.team && t.logo && t.teamId) &&
      lanes.every((l) => r.players.filter((p) => p.role === l).length >= r.size) &&
      r.players.every(
        (p) =>
          p.role === MANAGER || (lanes.includes(p.role) && Array.from(p.intro.trim()).length >= 5),
      )
    );
  }
  return (
    [6, 8].includes(r.size) &&
    lanes.includes(r.captain) &&
    r.players.length === r.size * 5 &&
    lanes.every((l) => r.players.filter((p) => p.role === l).length === r.size) &&
    r.players.every((p) => Array.from(p.intro.trim()).length >= 5) &&
    captains(r).every((p) => p.team && p.logo && p.teamId)
  );
}
export class AuctionError extends Error {}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new AuctionError(message);
}
export function shuffle<T>(items: T[], pick: (n: number) => number) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = pick(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function complete(r: Room, now: number, pick: (n: number) => number) {
  if (!lane(r)) {
    r.order = shuffle(
      captains(r).map((p) => p.id),
      pick,
    );
    r.auto = false;
  }
  const open = openLanes(r);
  r.next =
    r.auto || (open.length === 1 && available(r).length === 1 &&
      !pool(r).some((d) => get(r, d.id).role === open[0]))
      ? now + 3500
      : 0;
}
function close(r: Room, now: number, pick: (n: number) => number) {
  const b = leading(r);
  r.deals.push({
    id: r.active,
    team: b?.team || 0,
    amount: b?.amount || 0,
    kind: b ? "成交" : "流拍",
    batch: r.lot,
    time: now,
  });
  r.active = r.end = r.opens = r.paused = r.limit = 0;
  complete(r, now, pick);
}
export function advance(r: Room, now: number, pick: (n: number) => number) {
  if (r.finished) return false;
  if (r.end && now >= r.end) {
    close(r, now, pick);
    return true;
  }
  if (r.next && now >= r.next) {
    operate(r, "start", now, pick);
    return true;
  }
  return false;
}
export function bid(
  r: Room,
  team: number,
  lot: unknown,
  amount: unknown,
  now: number,
  pick: (n: number) => number,
) {
  check(
    r.active && lot === r.lot && !r.paused && now >= r.opens && now < r.end,
    "本轮暂不可出价，请刷新",
  );
  const b = leading(r);
  check(team && b?.team !== team, "仅未领先的队长可出价");
  check(
    typeof amount === "number" &&
      Number.isInteger(amount) &&
      amount > (b?.amount ?? 9) &&
      amount <= maximum(r, team),
    "价格已变化、位置已满或余额不足",
  );
  r.bids.push({ team, amount, time: now, lot: r.lot, id: r.active });
  r.end = Math.min(r.limit, Math.max(r.end, now + 5000));
  if (amount === 60) close(r, now, pick);
}
// 只替换分配记录中的报名 ID，保留流拍记录、批次、价格和对阵顺序。
export function replaceAutoPick(
  r: Room,
  team: unknown,
  outgoing: unknown,
  incoming: unknown,
  actorId: number,
  now: number,
) {
  check(
    r.captain === MANAGER &&
      !r.finished &&
      !r.active &&
      !lane(r) &&
      r.order.length === r.size &&
      r.order.some((id) => id === team),
    "只能在竞拍结束且开赛前调整阵容",
  );
  const deal = r.deals.find((d) => d.team === team && d.id === outgoing);
  check(
    deal && (deal.kind === "保底" || deal.kind === "补位") && deal.amount === 10,
    "只能更换原价 10 万的保底或补位选手",
  );
  const next = r.players.find((p) => p.id === incoming);
  check(
    next && lanes.includes(next.role) && next.role === get(r, deal.id).role,
    "只能更换同位置选手",
  );
  check(!r.deals.some((d) => d.team && d.id === next.id), "该选手已经入队");
  r.history.push(
    JSON.stringify({
      action: "replace",
      actorId,
      now,
      team,
      outgoing,
      incoming,
      batch: deal.batch,
    }),
  );
  deal.id = next.id;
}
export function operate(
  r: Room,
  action: string,
  now: number,
  pick: (n: number) => number,
  order?: unknown,
) {
  check(!r.finished, "已生成赛程");
  if (action === "auto") {
    check(lane(r), "阵容已齐");
    r.auto = !r.auto;
    if (!r.active) complete(r, now, pick);
  } else if (action === "pause") {
    check(r.active && r.end > now && !r.paused, "未在竞拍");
    r.left = r.end - now;
    r.paused = now;
    r.end = 0;
  } else if (action === "resume") {
    check(r.paused, "尚未暂停");
    const elapsed = now - r.paused;
    r.opens += elapsed;
    r.limit += elapsed;
    r.end = now + r.left;
    r.paused = 0;
  } else if (action === "sell") {
    check(leading(r), "暂无出价");
    close(r, now, pick);
  } else if (action === "undo") {
    check(!r.active && r.deals.length, "只能撤销最近一轮已结束的竞拍");
    const batch = r.deals.at(-1)!.batch;
    r.history.push(
      "撤销 #" + batch + " " + JSON.stringify(r.deals.filter((d) => d.batch === batch)),
    );
    r.deals = r.deals.filter((d) => d.batch !== batch);
    r.order = [];
    r.auto = false;
    r.next = 0;
  } else if (action === "order" || action === "finish") {
    check(r.order.length === r.size && !lane(r) && !r.active, "阵容尚未集齐");
    if (action === "order") {
      check(
        Array.isArray(order) &&
          order.length === r.size &&
          new Set(order).size === r.size &&
          order.every((id) => r.order.includes(id)),
        "对阵顺序无效",
      );
      r.order = order;
    } else r.finished = true;
  } else if (action === "start") {
    check(!r.active && lane(r) && ready(r), "请确认名单完整且上一轮已结束");
    // Uniform draw across all unauctioned players whose position still has a vacancy.
    const eligible = available(r);
    const open = openLanes(r);
    const drawn = eligible.length ? eligible[pick(eligible.length)] : undefined;
    const role = drawn?.role ?? open[pick(open.length)];
    const list = eligible.filter((p) => p.role === role);
    const teams = captains(r).filter((t) => maximum(r, t.id, role) > 0);
    r.lot++;
    r.next = 0;
    if (!list.length || (teams.length === 1 && (r.captain !== MANAGER || list.length === 1))) {
      const ids = shuffle(
        list.length
          ? list.map((x) => x.id)
          : pool(r)
              .filter((d) => get(r, d.id).role === role)
              .map((d) => d.id),
        pick,
      );
      check(teams.length > 0 && ids.length >= teams.length, "流拍人数与空位不符");
      teams.forEach((t, i) =>
        r.deals.push({
          id: ids[i],
          team: t.id,
          amount: 10,
          kind: list.length ? "保底" : "补位",
          batch: r.lot,
          time: now,
        }),
      );
      complete(r, now, pick);
    } else {
      r.active = drawn!.id;
      r.opens = now + 2200;
      r.end = r.opens + 60000;
      r.limit = r.end + 30000;
    }
  } else throw new Error("操作无效");
}
