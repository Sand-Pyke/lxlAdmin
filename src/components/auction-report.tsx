import { useState, type ReactNode } from "react";
import { ArrowRightOutlined, CrownFilled } from "@ant-design/icons";
import {
  balance,
  budget,
  get,
  lanes,
  laneName,
  members,
  MANAGER,
  seats,
  type Room,
} from "../lib/auction";
import { teamLogo } from "../data/draft-teams";
import { RankLabel } from "./draft/rank-label";
import "./auction-report.css";

function TeamMark({ name, logo }: { name: string; logo: string }) {
  const [failed, setFailed] = useState(false);
  return logo && !failed ? (
    <img src={logo} alt="" onError={() => setFailed(true)} />
  ) : (
    <span aria-hidden>{Array.from(name)[0]}</span>
  );
}

function GameName({ name }: { name: string }) {
  const hash = name.lastIndexOf("#");
  return hash > 0 ? (
    <>
      {name.slice(0, hash)}
      <span className="ar-tag">{name.slice(hash)}</span>
    </>
  ) : (
    <>{name}</>
  );
}

export function AuctionReport({
  r,
  id,
  showMoney,
  children,
}: {
  r: Room;
  id: string;
  showMoney: boolean;
  children?: ReactNode;
}) {
  const assigned = r.deals.filter((d) => d.team);
  const sales = assigned.filter((d) => d.kind === "成交").sort((a, b) => b.amount - a.amount);
  const king = sales[0];
  const highs = new Set(lanes.map((role) => sales.find((d) => get(r, d.id).role === role)));
  const captain = r.captain === MANAGER;
  return (
    <div className="ar-board">
      <div className="ar-heading">
        <h2>竞拍战报</h2>
        {r.finished && (
          <a className="aq-return" href={"/matches/" + id + "/lineup"}>
            查看对阵 <ArrowRightOutlined />
          </a>
        )}
      </div>
      <div className="ar-banner panel">
        <div className="ar-winner">
          <span className="ar-medal">
            <CrownFilled />
          </span>
          <div>
            <div className="ar-caption">
              本场标王
              {king && " · " + get(r, king.team).team + " · " + laneName[get(r, king.id).role]}
            </div>
            {king ? (
              <div className="ar-name">
                <strong>
                  <GameName name={get(r, king.id).name} />
                </strong>
                <RankLabel className="ar-rank" rank={get(r, king.id).rank} fallback="未定段" />
                <b>{king.amount} 万</b>
              </div>
            ) : (
              <strong>暂无竞价成交</strong>
            )}
          </div>
        </div>
        <dl>
          <div>
            <dt>战队</dt>
            <dd>{r.order.length}</dd>
          </div>
          <div>
            <dt>已入队</dt>
            <dd>
              {assigned.length} / {r.size * seats(r)}
            </dd>
          </div>
          <div>
            <dt>流拍</dt>
            <dd>{r.deals.filter((d) => !d.team).length} 人</dd>
          </div>
        </dl>
      </div>
      {children}
      <div className="ar-key">
        <strong>战队阵容</strong>
        {king && (
          <span>
            <CrownFilled /> 分路最高价
          </span>
        )}
      </div>
      <div className="aq-table ar-rosters">
        <table aria-label="各队竞拍阵容与成交价">
          <thead>
            <tr>
              <th scope="col">战队</th>
              {lanes.map((l) => (
                <th key={l} scope="col">
                  {laneName[l]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.order.map((teamId) => {
              const team = get(r, teamId);
              const logo = teamLogo(team.team, team.logo);
              const deals = members(r, teamId);
              return (
                <tr key={teamId}>
                  <th scope="row">
                    <div className="ar-team">
                      <TeamMark key={logo} name={team.team} logo={logo} />
                      <div>
                        <strong>{team.team}</strong>
                        {captain && (
                          <div className="ar-manager">
                            队长 · <GameName name={team.name} />
                          </div>
                        )}
                      </div>
                    </div>
                    {showMoney && (
                      <div className="ar-money">
                        已用 {budget(r) - balance(r, teamId)} 万 · 余 {balance(r, teamId)} 万
                      </div>
                    )}
                  </th>
                  {lanes.map((l) => {
                    const d = deals.find((x) => get(r, x.id).role === l);
                    const high = d && highs.has(d);
                    const player = d ? get(r, d.id) : team;
                    return (
                      <td key={l}>
                        <span className="ar-role">{laneName[l]}</span>
                        <span className="ar-player">
                          <GameName name={player.name} />
                        </span>
                        <span className="ar-detail">
                          <RankLabel className="ar-rank" rank={player.rank} fallback="未定段" />
                          <span className={high ? "ar-price ar-high" : "ar-price"}>
                            {high && <CrownFilled aria-label="分路最高价" />}
                            {d && d.kind !== "成交" && <span>{d.kind}</span>}
                            {d ? d.amount + " 万" : "队长"}
                          </span>
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
