"use client";
import { Modal } from "antd";
import { useState, useEffect, useRef, type CSSProperties } from "react";
import {
  balance,
  budget,
  seats,
  MANAGER,
  captains,
  get,
  lanes,
  laneName,
  leading,
  maximum,
  members,
  pool,
  ready,
  available,
  type Player,
  type Room,
} from "../lib/auction";
import "./auction.css";
type Snapshot = {
  room: Room;
  revision: number;
  me: number;
  now: number;
  presence: Record<string, number>;
};
function face(p: Player, team = false) {
  const url = team ? p.logo : p.avatar;
  return (
    <span className="aq-face">
      {url ? <img alt="" src={url} /> : p.name.slice(0, 1)}
      {!team && p.frame && /^[\w-]+$/.test(p.frame) && (
        <img
          className="aq-frame"
          src={"/assets/avatar-frames/" + p.frame + ".svg"}
          alt=""
          onError={(e) => (e.currentTarget.hidden = true)}
        />
      )}
    </span>
  );
}
function Card({ p }: { p: Player }) {
  const accent = /宗师|王者/.test(p.rank)
    ? "#ffd585"
    : /大师\+/.test(p.rank)
      ? "#ff9076"
      : /大师/.test(p.rank)
        ? "#c398ff"
        : /钻石/.test(p.rank)
          ? "#75bdff"
          : /翡翠|铂金/.test(p.rank)
            ? "#57e6ca"
            : "#b6c6dc";
  return (
    <article className="aq-card" style={{ "--accent": accent } as CSSProperties}>
      <div className="aq-portrait">{face(p)}</div>
      <small>
        {laneName[p.role]}　/　{p.rank || "未定段"}
      </small>
      <strong>{p.name}</strong>
      <div className="aq-heroes">
        {p.heroes.split(/[,，]/).filter(Boolean).slice(0, 3).join("　·　") || "英雄池未公开"}
      </div>
      <div className="aq-stats">
        <span>
          {p.games}
          <small>场次</small>
        </span>
        <span>
          {p.games ? p.win + "%" : "—"}
          <small>胜率</small>
        </span>
        <span>
          {p.games ? p.kda : "—"}
          <small>KDA</small>
        </span>
      </div>
      <div>
        {p.recent.map((win, i) => (
          <i key={i} className={win ? "aq-win" : "aq-loss"}>
            {win ? "胜" : "负"}
          </i>
        ))}
      </div>
      <p>“ {p.intro} ”</p>
    </article>
  );
}
function Squads({ r, me, showMoney }: { r: Room; me: number; showMoney: boolean }) {
  return (
    <>
      {captains(r)
        .sort((a, b) => Number(b.id === me) - Number(a.id === me))
        .map((c) => {
          const deals = members(r, c.id);
          return (
            <details
              key={c.id}
              className="aq-team"
              open={(deals.length > 0 && deals.length < seats(r)) || me === c.id}
            >
              <summary>
                {face(c, true)} <b>{c.team || c.name}</b>
                <span>
                  {deals.length === seats(r) ? "✓ 满员" : deals.length + (5 - seats(r)) + "/5"}
                </span>{" "}
                {(showMoney || me === c.id) && <em>余 {balance(r, c.id)}万</em>}
              </summary>
              {r.captain === MANAGER && (
                <div>
                  <small>队长</small>
                  <span>{c.name}</span>
                </div>
              )}
              {lanes.map((role) => {
                const d = deals.find((x) => get(r, x.id).role === role);
                return (
                  <div key={role}>
                    <small>{laneName[role]}</small>
                    <span>{role === c.role ? c.name : d ? get(r, d.id).name : "待竞拍"}</span>
                    <em>{role === c.role ? "队长" : d && (showMoney || me === c.id) ? d.amount + "万" : null}</em>
                  </div>
                );
              })}
            </details>
          );
        })}
    </>
  );
}
type Replacement = { team: number; outgoing: number; incoming: number };
function Report({
  r,
  showMoney,
  replace,
  disabled,
}: {
  r: Room;
  showMoney: boolean;
  replace?: (change: Replacement, text: string) => void;
  disabled?: boolean;
}) {
  const [outgoing, selectPlayer] = useState(0);
  const [incoming, selectCandidate] = useState(0);
  const all = r.deals.filter((d) => d.team).sort((a, b) => b.amount - a.amount);
  const slots = all.filter((d) => d.kind === "补位" || d.kind === "保底");
  const slot = slots.find((d) => d.id === outgoing);
  const describe = (d: (typeof slots)[number]) =>
    get(r, d.team).team +
    " · " +
    laneName[get(r, d.id).role] +
    " · " +
    get(r, d.id).name +
    "（" +
    d.kind +
    "）";
  const candidates = slot
    ? r.players.filter((p) => p.role === get(r, slot.id).role && !all.some((d) => d.id === p.id))
    : [];
  const candidate = candidates.find((p) => p.id === incoming);
  const king = all.find((d) => d.kind === "成交");
  return (
    <div className="aq-report">
      <small>LXL　/　AUCTION REPORT</small>
      <h2>竞拍战报</h2>
      <p>
        {king
          ? "本场标王　" +
            get(r, king.id).name +
            "　·　" +
            get(r, king.team).team +
            "　" +
            king.amount +
            "万"
          : "本场暂无竞价成交"}
        　 /　流拍 {r.deals.filter((d) => !d.team).length} 人
      </p>
      {replace && r.captain === MANAGER && slots.length > 0 && (
        <div className="aq-replace">
          <strong>调整阵容</strong>
          <select
            aria-label="换下选手"
            value={slot?.id ?? 0}
            disabled={disabled}
            onChange={(e) => {
              selectPlayer(Number(e.target.value));
              selectCandidate(0);
            }}
          >
            <option value={0}>选择保底或补位选手</option>
            {slots.map((d) => (
              <option key={d.id} value={d.id}>
                {describe(d)}
              </option>
            ))}
          </select>
          <select
            aria-label="换入选手"
            value={candidate?.id ?? 0}
            disabled={disabled || !candidates.length}
            onChange={(e) => selectCandidate(Number(e.target.value))}
          >
            <option value={0}>
              {slot && !candidates.length ? "同位置无人可换" : "选择同位置未入队选手"}
            </option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.rank || "未定段"}
              </option>
            ))}
          </select>
          <button
            className="primary"
            disabled={disabled || !candidate}
            onClick={() => {
              if (slot && candidate)
                replace(
                  { team: slot.team, outgoing: slot.id, incoming: candidate.id },
                  "确认将 " + describe(slot) + " 换为 " + candidate.name +
                    "？原选手退回未入队名单，费用仍为 10 万。",
                );
            }}
          >
            确认换人
          </button>
          <small>仅开赛前可调整，费用保持 10 万</small>
        </div>
      )}
      <div className="aq-table">
        <table>
          <thead>
            <tr>
              <th>战队</th>
              {lanes.map((l) => (
                <th key={l}>{laneName[l]}</th>
              ))}
              {showMoney && <th>消费 / 余额</th>}
            </tr>
          </thead>
          <tbody>
            {r.order.map((id) => (
              <tr key={id}>
                <th>
                  {get(r, id).team}
                  {r.captain === MANAGER && <em>队长 · {get(r, id).name}</em>}
                </th>
                {lanes.map((l) => {
                  const d = members(r, id).find((x) => get(r, x.id).role === l);
                  return (
                    <td key={l}>
                      {d ? get(r, d.id).name : get(r, id).name}
                      <em>
                        {d ? (d.kind === "成交" ? "" : d.kind + " ") + d.amount + "万" : "队长"}
                      </em>
                    </td>
                  );
                })}
                {showMoney && (
                  <td>
                    {budget(r) - balance(r, id)}万 / {balance(r, id)}万
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lanes
        .filter((l) => l !== r.captain)
        .map((l) => {
          const d = all.find((x) => get(r, x.id).role === l && x.kind === "成交");
          return (
            d && (
              <p key={l}>
                {laneName[l]}最高价　{get(r, d.id).name}　·　{d.amount}万
              </p>
            )
          );
        })}
    </div>
  );
}
export default function Auction({ id, admin = false }: { id: string; admin?: boolean }) {
  const url = admin ? "/api/admin/auction/" + id : "/api/match/" + id + "/auction";
  const [pending, setPending] = useState<{
    action: string;
    extra: Record<string, unknown>;
    text: string;
    revision: number;
  }>();
  const [showMoney, setShowMoney] = useState(false);
  const [failed, fail] = useState("");
  const [snap, set] = useState<Snapshot>(),
    [online, connect] = useState(false),
    [now, tick] = useState(0),
    [busy, wait] = useState(false),
    [msg, note] = useState(""),
    [amount, price] = useState(10),
    [tab, show] = useState(""),
    [sound, mute] = useState(false);
  const audio = useRef<AudioContext | null>(null),
    offset = useRef(0),
    last = useRef(0);
  const r = snap?.room,
    rev = snap?.revision || 0,
    me = snap?.me || 0,
    b = r && leading(r),
    min = b ? b.amount + 1 : 10,
    max = r ? maximum(r, me) : 0;
  const seconds = r
    ? Math.max(0, Math.min(60, Math.ceil((r.paused ? r.left : r.end - now) / 1000)))
    : 0;
  const mine = !!r && captains(r).some((p) => p.id === me);
  function accept(data: Snapshot) {
    if (data.now < last.current) return;
    fail("");
    last.current = data.now;
    offset.current = data.now - Date.now();
    tick(data.now);
    connect(true);
    set((old) => (data.room ? data : old && { ...old, presence: data.presence, now: data.now }));
  }
  useEffect(() => {
    let stop = false,
      finished = false,
      seen = Date.now(),
      source: EventSource | undefined;
    last.current = 0;
    const refresh = async () => {
      try {
        const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6000) });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || "连接失败");
        if (!stop) {
          accept(data);
          seen = Date.now();
        }
      } catch (e) {
        if (!stop) {
          connect(false);
          fail((e as Error).message);
          note((e as Error).message);
        }
      }
    };
    function listen() {
      source = new EventSource(url + "?stream=1");
      source.onmessage = (e) => {
        if (!stop) {
          const data = JSON.parse(e.data);
          seen = Date.now();
          accept(data);
          if (data.room?.finished) {
            finished = true;
            source?.close();
          }
        }
      };
      source.onerror = () => {
        if (!stop) connect(false);
      };
    }
    listen();
    const timer = setInterval(() => tick(Date.now() + offset.current), 150);
    const watchdog = setInterval(() => {
      if (!finished && Date.now() - seen > 4500) {
        connect(false);
        void refresh();
      }
    }, 1500);
    return () => {
      stop = true;
      source?.close();
      clearInterval(timer);
      clearInterval(watchdog);
    };
  }, [url]);
  useEffect(() => {
    if (!mine || !rev || r?.finished) return;
    const beat = () =>
      void fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "heartbeat" }),
      }).catch(() => {});
    beat();
    const timer = setInterval(beat, 8000);
    return () => clearInterval(timer);
  }, [mine, !!rev, r?.finished, url]);
  useEffect(() => {
    price(10);
  }, [r?.lot]);
  useEffect(() => {
    if (msg) {
      const t = setTimeout(() => note(""), 3600);
      return () => clearTimeout(t);
    }
  }, [msg]);
  const prior = useRef(0);
  useEffect(() => {
    if (prior.current === me && me && b && b.team !== me) {
      note("出价已被超过，请重新选择金额");
      navigator.vibrate?.(120);
    }
    prior.current = b?.team || 0;
  }, [b?.team, me]);
  useEffect(() => {
    const ctx = audio.current;
    if (!sound || !ctx || !r?.active || r.paused || seconds < 1 || seconds > 10) return;
    const o = ctx.createOscillator(),
      g = ctx.createGain();
    o.frequency.value = seconds < 4 ? 830 : 550;
    g.gain.value = 0.08;
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.13);
  }, [seconds, sound, r?.active, r?.paused]);
  async function send(action: string, extra: Record<string, unknown> = {}, confirmed = false) {
    if (busy || !snap) return;
    const confirmText: Record<string, string> = {
      reset: "重置本场竞拍并解锁报名？所有竞价将清空。",
      undo: "撤销最近一次成交或整批补位，退回资金？",
      finish: "确认对阵并开赛？生成后不可撤销。",
      sell: "按当前最高价提前成交？",
      lock: "锁定正式名单并开始准备竞拍？",
    };
    if (!confirmed && confirmText[action]) {
      setPending({ action, extra, text: confirmText[action], revision: rev });
      return;
    }
    wait(true);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: rev, action, lot: snap.room.lot, ...extra }),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error || "操作失败");
      accept(data);
      if (action === "replace") note("阵容已更新，队伍余额不变");
      if (action === "bid") note("出价成功 · " + extra.amount + "万");
    } catch (e) {
      note((e as Error).message);
    } finally {
      wait(false);
    }
  }
  if (!snap || !r)
    return (
      <div className="aq-root aq-loading">
        {msg || failed || "正在连接竞拍大厅…"}{" "}
        <a href={admin ? "/matches/" + id : "/matches/" + id}>返回赛事</a>
      </div>
    );
  const teams = captains(r),
    p = get(r, r.active),
    role = p?.role,
    list = available(r),
    lost = pool(r),
    sold = r.deals.filter((d) => d.team),
    lastDeal = r.deals.at(-1);
  const flash = lastDeal && !p && now - lastDeal.time < 3100 && !r.finished;
  const done = !!r.order.length,
    opening = p && (r.paused || now) < r.opens,
    canBid =
      online && mine && p && !opening && !r.paused && seconds > 0 && b?.team !== me && max >= min;
  const btn = (name: string, action: string, off = false, cls = "") => (
    <button className={cls} disabled={busy || !online || off} onClick={() => send(action)}>
      {name}
    </button>
  );
  const liveLog = (
    <>
      <h3>
        实时竞价 <small>{r.bids.length}</small>
      </h3>
      {!r.bids.length && <p>等待队长出价</p>}
      {r.bids
        .slice(-14)
        .reverse()
        .map((x, i) => (
          <div className="aq-log" key={x.time + "-" + i}>
            <small>{new Date(x.time).toTimeString().slice(0, 8)}</small>
            <span>
              {get(r, x.team).team} → {get(r, x.id).name.split("#")[0]}
            </span>
            <em>{x.amount}万</em>
          </div>
        ))}
      <h3>
        流拍池 <small>{lost.length}</small>
      </h3>
      {lost.map((d) => (
        <p key={d.id}>
          {laneName[get(r, d.id).role]} · {get(r, d.id).name}
        </p>
      ))}
    </>
  );

  return (
    <main className={"aq-root " + (admin ? "aq-admin" : "aq-user")}>
      <header>
        <a href={"/matches/" + id}>‹ 返回赛事</a>
        <b>{r.name}</b>
        <span>
          已入队 {sold.length} / {r.size * seats(r)}
        </span>
        <small style={{ color: online ? "#6de5be" : "#ffa770" }}>
          {online ? "● 已连接" : "重连中"}
        </small>
        {admin && (
          <>
            <button aria-pressed={showMoney} onClick={() => setShowMoney(!showMoney)}>
              {showMoney ? "隐藏余额" : "显示余额"}
            </button>
            <button
              onClick={() => {
                if (!audio.current) audio.current = new AudioContext();
                void audio.current.resume();
                mute(!sound);
              }}
            >
              {sound ? "关闭提示音" : "开启提示音"}
            </button>
            <button
              onClick={() =>
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : document.documentElement.requestFullscreen()
              }
            >
              全屏
            </button>
          </>
        )}
      </header>
      {pending && (
        <Modal
          open
          title="确认竞拍操作"
          okText="确认"
          cancelText="取消"
          centered
          getContainer={() => (document.fullscreenElement as HTMLElement | null) ?? document.body}
          okButtonProps={{ danger: ["reset", "undo"].includes(pending.action), disabled: busy || !online }}
          onCancel={() => setPending(undefined)}
          onOk={() => {
            setPending(undefined);
            if (pending.revision !== rev) {
              note("竞拍状态已更新，请核对后重新操作");
              return;
            }
            void send(pending.action, pending.extra, true);
          }}
        >
          {pending.text}
        </Modal>
      )}
      {msg && (
        <div className="aq-toast" role="alert">
          {msg}
        </div>
      )}
      {r.finished ? (
        <>
          <Report r={r} showMoney={showMoney} />
          <a className="aq-return" href={admin ? "/matches/" + id + "/lineup" : "/matches/" + id}>
            查看赛程与对阵 →
          </a>
        </>
      ) : (
        <>
          <div className="aq-grid">
            {admin && (
              <aside>
                <h3>
                  战队阵容{" "}
                  <small>
                    {teams.length} / {r.size}
                  </small>
                </h3>
                <Squads r={r} me={me} showMoney={showMoney} />
              </aside>
            )}
            <section className="aq-stage">
              <div className="aq-lanes">
                {lanes.map((l) => (
                  <div key={l} className={role === l ? "on" : ""}>
                    {laneName[l]}{" "}
                    <small>
                      {l === r.captain
                        ? "队长"
                        : (rev
                            ? sold.filter((d) => get(r, d.id).role === l).length
                            : r.players.filter((p) => p.role === l).length) +
                          "/" +
                          r.size}
                    </small>
                  </div>
                ))}
              </div>
              {flash ? (
                <div className="aq-flash" key={lastDeal.batch}>
                  <small> LXL　/　{lastDeal.kind}</small>
                  <h2>
                    {lastDeal.team
                      ? lastDeal.team === me
                        ? "恭喜拍得"
                        : get(r, lastDeal.team).team
                      : "本轮流拍"}
                  </h2>
                  {r.deals
                    .filter((d) => d.batch === lastDeal.batch)
                    .map((d) => (
                      <p key={d.id}>
                        {get(r, d.id).name}{" "}
                        {d.team
                          ? " → " + get(r, d.team).team + " · " + d.amount + "万"
                          : "进入流拍池"}
                      </p>
                    ))}
                </div>
              ) : done ? (
                <div className="aq-pairs">
                  <small>ROUND 01　/　BO3</small>
                  <h2>首轮对阵</h2>
                  {r.order.map((t, i) => (
                    <div key={t}>
                      <span>{i % 2 ? "VS" : "第 " + (i / 2 + 1) + " 组"}</span>
                      {face(get(r, t), true)}
                      <b>{get(r, t).team}</b>
                      {admin && (
                        <button
                          disabled={busy || !i}
                          onClick={() => {
                            const order = r.order.slice();
                            [order[i - 1], order[i]] = [order[i], order[i - 1]];
                            send("order", { order });
                          }}
                        >
                          ↑ 上移
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div className={"aq-deck " + (opening ? "drawing" : "")}>
                    {list.slice(0, 10).map((x, i) => (
                      <i key={i} style={{ animationDelay: i * 0.12 + "s" }}>
                        ✧
                      </i>
                    ))}
                  </div>
                  {p ? (
                    <>
                      <div className="aq-flip" key={r.lot}>
                        <div
                          style={{ animationPlayState: r.paused ? "paused" : "running" }}
                          className={"aq-back " + (opening ? "" : "revealed")}
                        >
                          ✦<small>LXL</small>
                        </div>
                        {!opening && <Card p={p} />}
                      </div>
                      <div className="aq-quote" key={b?.amount}>
                        {b ? get(r, b.team).team + " 领先" : "起拍价"} <b>{b?.amount || 10}</b>万
                      </div>
                      <div className={"aq-clock " + (seconds <= 10 ? "hot" : "")}>
                        <progress max={60} value={seconds} />
                        <b>{r.paused ? "暂停" : opening ? "翻牌" : seconds + "s"}</b>
                      </div>
                    </>
                  ) : (
                    <div className="aq-empty">
                      <small>LXL　/　LIVE AUCTION</small>
                      <h2>
                        {!rev
                          ? "竞拍准备中"
                          : list.length
                            ? "下一位 · 全位置随机"
                            : "流拍补位"}
                      </h2>
                      <p>
                        {!rev
                          ? r.captain === MANAGER
                            ? "竞拍池 " +
                              (r.players.length - teams.length) +
                              " 人 · 队长已建队 " +
                              teams.filter((t) => t.teamId).length +
                              "/" +
                              r.size
                            : "正式报名 " +
                              r.players.length +
                              " / " +
                              r.size * 5 +
                              "　·　" +
                              laneName[r.captain] +
                              " 担任队长"
                          : list.length
                            ? "剩余 " + list.length + " 名可竞拍选手，等待随机翻牌"
                            : "随机分配至空缺战队，每人 10万"}
                      </p>
                      <p>每队 {budget(r)}万　·　10万起拍　·　60万封顶</p>
                      {lastDeal && (
                        <p>
                          上轮{lastDeal.kind}　{get(r, lastDeal.id).name}{" "}
                          {lastDeal.team
                            ? " · " + get(r, lastDeal.team).team + " " + lastDeal.amount + "万"
                            : ""}
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
              {admin ? (
                <div className="aq-controls">
                  {!rev ? (
                    btn("锁定报名名单", "lock", !ready(r), "primary")
                  ) : done ? (
                    btn("生成对阵并开赛", "finish", false, "primary")
                  ) : p ? (
                    <>
                      {r.paused
                        ? btn("继续竞拍", "resume", false, "primary")
                        : btn("暂停竞拍", "pause", false, "primary")}
                      {btn("提前成交", "sell", !b)}
                    </>
                  ) : (
                    btn(
                      list.length ? "开始竞拍" : "抽签处理流拍",
                      "start",
                      false,
                      "primary",
                    )
                  )}
                  {!!rev && (
                    <>
                      {!done && btn(r.auto ? "关闭连拍" : "自动连拍", "auto")}
                      {!p && btn("撤销上轮", "undo", !lastDeal)}
                      {btn("重置竞拍", "reset")}
                    </>
                  )}
                </div>
              ) : mine ? (
                <div className="aq-wallet">
                  <div>
                    <b>{get(r, me).team}</b>
                    <span>余额 {balance(r, me)}万</span>
                    <span>可出 {max}万</span>
                  </div>
                  {p && (
                    <>
                      {canBid && amount < min && <small>最低出价 {min}万，请重新选择金额</small>}
                      <div>
                        {[1, 5, 10].map((n) => (
                          <button
                            key={n}
                            disabled={!canBid}
                            onClick={() => price(Math.min(max, (b?.amount ?? 9) + n))}
                          >
                            +{n}万
                          </button>
                        ))}
                        <input
                          aria-label="出价金额（万）"
                          inputMode="numeric"
                          type="number"
                          min={min}
                          max={max}
                          value={amount || ""}
                          onChange={(e) => price(Number(e.target.value))}
                          disabled={!canBid}
                        />
                        万
                      </div>
                      <button
                        className="primary"
                        disabled={
                          !canBid ||
                          busy ||
                          amount < min ||
                          amount > max ||
                          !Number.isInteger(amount)
                        }
                        onClick={() => send("bid", { amount })}
                      >
                        {b?.team === me
                          ? "你正领先"
                          : !max
                            ? "该位置已满"
                            : max < min
                              ? "余额不足"
                              : r.paused
                                ? "竞拍暂停"
                                : "确认出价 " + amount + "万"}
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <p>观赛席 · 仅本场正式队长可出价</p>
              )}
            </section>
            {admin && <aside>{liveLog}</aside>}
          </div>
          <div className="aq-seats" style={{ "--n": r.size } as CSSProperties}>
            {teams.map((t) => {
              const lead = b?.team === t.id,
                full = members(r, t.id).length === seats(r);
              return (
                <div key={t.id} className={lead ? "leader" : maximum(r, t.id) ? "" : "inactive"}>
                  {face(t)}
                  <div>
                    <b>
                      {t.team} {t.id === me ? "· 我" : ""}
                    </b>
                    <small>{t.name}</small>
                  </div>
                  <em>{showMoney || t.id === me ? "余 " + balance(r, t.id) + "万" : ""}</em>
                  <span>
                    {lead
                      ? "领先 " + b.amount + "万"
                      : full
                        ? "✓ 满员"
                        : !maximum(r, t.id)
                          ? "已获得"
                          : rev && now - (snap.presence[t.id] || 0) > 20000
                            ? "未连接"
                            : (showMoney || t.id === me) && b && maximum(r, t.id) <= b.amount
                              ? "余额不足"
                              : "等待出价"}
                  </span>
                </div>
              );
            })}
          </div>
          {!admin && (
            <div className="aq-tabs">
              <button onClick={() => show(tab === "teams" ? "" : "teams")}>战队阵容</button>
              <button onClick={() => show(tab === "log" ? "" : "log")}>竞价记录</button>
              {tab === "teams" ? <Squads r={r} me={me} showMoney={showMoney} /> : tab ? liveLog : null}
            </div>
          )}
          {done && (
            <Report
              r={r}
              showMoney={showMoney}
              disabled={busy || !online}
              replace={admin ? (change, text) => setPending({ action: "replace", extra: change, text, revision: rev }) : undefined}
            />
          )}
        </>
      )}
    </main>
  );
}
