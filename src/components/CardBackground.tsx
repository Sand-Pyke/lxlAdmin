"use client";

import { useId, type CSSProperties } from "react";
import { CARD_BACKGROUNDS, findCardBackground, isCardImage } from "../api/card-backgrounds";
import "./card-background.css";

function repeat(count: number, draw: (index: number) => React.ReactNode) {
  return Array.from({ length: count }, (_, i) => draw(i));
}

const ink = "#070f23";

export function CardBackground({ value }: { value: string }) {
  if (isCardImage(value)) {
    return <div aria-hidden="true" className="card-scenery" style={{ background: `url("${value}") center / cover no-repeat` }} />;
  }
  const style = findCardBackground(value);
  if (!style) return null;
  const frame = {
    "--rim-light": style.light,
    "--rim-color": style.haze,
    animationDelay: -CARD_BACKGROUNDS.indexOf(style) * 0.83 + "s",
  } as CSSProperties;
  return (
    <>
      <Scenery style={style} />
      <i className="card-flow-rim" aria-hidden="true" style={frame} />
    </>
  );
}

function Scenery({ style }: { style: (typeof CARD_BACKGROUNDS)[number] }) {
  const id = useId().replace(/:/g, "");
  const { value } = style;
  const { sky, haze, light } = style;
  const paint = (key: string) => "url(#" + id + key + ")";
  const land = ["summit", "sakura", "bamboo", "gate", "aurora"].includes(value);
  return (
    <svg
      className="card-scenery"
      viewBox="0 0 320 440"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id + "sky"} x1="0" x2=".23" y1="0" y2="1">
          <stop stopColor={sky} />
          <stop offset=".46" stopColor={haze} />
          <stop offset="1" stopColor={ink} />
        </linearGradient>
        <linearGradient id={id + "orb"} x1=".1" y1="0" x2=".68" y2="1">
          <stop stopColor={light} />
          <stop offset=".48" stopColor={haze} />
          <stop offset="1" stopColor={sky} />
        </linearGradient>
        <linearGradient id={id + "veil"} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={light} stopOpacity="0" />
          <stop offset="1" stopColor={light} />
        </linearGradient>
        <radialGradient id={id + "halo"}>
          <stop stopColor={light} stopOpacity=".84" />
          <stop offset="1" stopColor={light} stopOpacity="0" />
        </radialGradient>
        <pattern id={id + "dust"} width="113" height="121" patternUnits="userSpaceOnUse">
          <path
            d="M15 24h1m10 48h1m64-32h1m-25 64h1M81 12h1M54 58h1M4 98h1"
            stroke={light}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path d="M84 76l1 5 4 1-4 1-1 5-1-5-4-1 4-1z" fill="white" />
        </pattern>
        <pattern id={id + "windows"} width="14" height="23" patternUnits="userSpaceOnUse">
          <path d="M1 5h4m4 5h3m-9 6h3" stroke={light} strokeWidth="2" />
          <path d="M8 20h4M1 2h5" stroke="#fa6abe" strokeWidth="2" />
        </pattern>
        <path
          id={id + "pine"}
          d="M0 0l-10 24 5-2-11 22 8-4-14 26 11-6-15 25h52L12 60l10 5-14-25 8 4L6 22l5 2z"
        />
        <path id={id + "leaf"} d="M0 0Q14-11 43 6Q19 8 0 0" />
      </defs>
      <path fill={paint("sky")} d="M0 0h320v440H0z" />
      <circle cx="262" cy="109" r="167" fill={paint("halo")} opacity=".75" />
      <path d="M0 0h320v440H0z" fill={paint("dust")} opacity=".6" />
      {!["city", "abyss", "aurora", "orbit"].includes(value) && (
        <g fill={light}>
          <circle cx="258" cy="104" r="45" />
          <circle cx="258" cy="104" r="51" fill="none" stroke={light} strokeOpacity=".42" />
          {repeat(7, (i) => (
            <path
              key={i}
              d={`M${158 + i * 9} ${114 + i * 6}h${123 - i * 9}l50 2H${150 + i * 9}Z`}
              fill={haze}
              opacity=".6"
            />
          ))}
        </g>
      )}
      {value === "aurora" && (
        <>
          <g className="sc-curtain">
            <path d="M-60-45H390V20C244 222 210-7 91 128S-69 138-60 170Z" fill={paint("veil")} />
            <path
              d="M-60-84H410V-6C227 41 243 218 134 142S28 178-60 186Z"
              fill={paint("veil")}
              opacity=".6"
            />
            {repeat(32, (i) => (
              <path
                key={i}
                d={`M${i * 12} ${119 + 36 * Math.sin(i * 0.4)}l32-137`}
                stroke={light}
                opacity=".14"
                strokeWidth="5"
              />
            ))}
          </g>
          <path d="M287 28a21 21 0 1 0 19 33 23 23 0 0 1-19-33" fill="#edfffc" />
        </>
      )}
      {land && (
        <>
          <path
            d="M0 180L47 140 66 155 94 128 142 164 213 111 241 146 289 121 320 157V440H0Z"
            fill={sky}
            opacity=".55"
          />
          <path
            d="M0 225L64 159 109 210 174 177 202 188 270 149 320 177V440H0Z"
            fill={paint("orb")}
            opacity=".65"
          />
          <path d="M0 251L105 227 176 294 255 230 320 199V440H0Z" fill={sky} />
          <path d="M0 258L70 328 101 312 207 370 273 317 320 306V440H0Z" fill={ink} />
          <path d="M0 440V343Q146 452 320 361V440Z" fill={paint("orb")} opacity=".7" />
        </>
      )}
      {(value === "summit" || value === "aurora") && (
        <>
          <path fill={sky} d="M64 283L171 151 190 156 242 78 280 141 292 129 320 169V316Z" />
          <path
            fill={light}
            d="M64 283L171 151 190 156 242 78 280 141 292 129 320 169 292 146 271 162 253 118 249 144 241 101 214 167 223 133 177 210 187 175 163 193 172 166Z"
          />
          <path fill={haze} d="M242 93l19 86-16-28-21 53-17-6zM280 141l-7 32 19-36z" />
          {repeat(16, (i) => (
            <use
              key={i}
              href={"#" + id + "pine"}
              fill={ink}
              transform={`translate(${i * 23} ${401 - 48 * Math.cos(i * 0.44) - (i % 4) * 16}) scale(${0.7 + (i % 4) * 0.25})`}
            />
          ))}
        </>
      )}
      {value === "gate" && (
        <g fill={ink} transform="translate(251 104) rotate(5)">
          <path d="M-58-21Q0-13 58-21L51-13H-51ZM-47-7H47V-2H-47ZM-36-16H-29L-32 73H-42ZM36-16H29L32 73H42ZM-4-16H4V-3H-4Z" />
          <path
            d="M-34 1Q0 27 34 1M-18 10l1 8M18 10l-1 8M0 14v8"
            fill="none"
            stroke={ink}
            strokeWidth="2"
          />
          <path d="M-68 77L-42 59 20 50 76 65V112H-80Z" />
          <path
            d="M-138-38q8-2 13 5 2-7 10-8M-102-52q8-2 13 5 2-7 10-8M-88-24q6-2 9 3 2-5 8-6"
            stroke={ink}
            fill="none"
            strokeWidth="2"
          />
        </g>
      )}
      {value === "bamboo" && (
        <g fill={ink}>
          {repeat(4, (i) => (
            <g
              key={i}
              transform={`translate(${i < 2 ? i * 24 : 282 + i * 13} 0) rotate(${[5, -8, 6, 12][i]})`}
            >
              {repeat(6, (j) => (
                <rect key={j} y={j * 78} width="10" height="76" rx="3" />
              ))}
              {repeat(5, (j) => (
                <g key={j} transform={`translate(6 ${j * 78 + 1}) scale(${i < 2 ? 1 : -1} 1)`}>
                  <path d="M0 0Q39-42 87-37" stroke={ink} strokeWidth="2" fill="none" />
                  {repeat(5, (k) => (
                    <use
                      key={k}
                      href={"#" + id + "leaf"}
                      transform={`translate(${k * 14 + 15} ${-15 - k * 6}) rotate(${k % 2 ? 28 : -60})`}
                    />
                  ))}
                </g>
              ))}
            </g>
          ))}
        </g>
      )}
      {value === "sakura" && (
        <>
          <path
            d="M328 0L289 29 204 38 125 19 201 44 222 48 178 80 240 48 279 42 240 88 302 37 328 24Z"
            fill={ink}
          />
          {repeat(25, (i) => (
            <g
              key={i}
              transform={`translate(${146 + ((i * 47) % 180)} ${25 + ((i * 13) % 42)}) scale(${0.45 + (i % 4) * 0.23})`}
              fill={i % 2 ? light : "#fa819e"}
            >
              {repeat(5, (j) => (
                <ellipse key={j} cy="-6" rx="4" ry="6" transform={`rotate(${j * 72})`} />
              ))}
              <circle r="2" fill="#ffdb91" />
            </g>
          ))}
          {repeat(12, (i) => (
            <path
              key={i}
              className="sc-petal"
              style={{ animationDelay: -i * 1.31 + "s" }}
              d={`M${59 + i * 27} -10q8-9 12 2-7 6-12-2`}
              fill={i % 2 ? light : "#ff7aa9"}
            />
          ))}
        </>
      )}
      {value === "orbit" && (
        <>
          <g transform="translate(251 98) rotate(-28)">
            <ellipse rx="116" ry="22" stroke={light} strokeWidth="6" fill="none" />
            <circle r="59" fill={paint("orb")} stroke={light} />
            <path
              d="M-52-27Q0 4 52-27M-58-7Q0 24 58-7"
              stroke={light}
              strokeWidth="9"
              opacity=".18"
              fill="none"
            />
            <path d="M-116 0a116 22 0 0 0 232 0" stroke={light} strokeWidth="6" fill="none" />
            <ellipse rx="134" ry="29" fill="none" stroke="white" opacity=".6" />
          </g>
          <circle cx="58" cy="390" r="30" fill={paint("orb")} />
          <circle cx="325" cy="593" r="222" fill={sky} stroke={light} strokeWidth="3" />
          {repeat(5, (i) => (
            <path
              key={i}
              className="sc-comet"
              d={`M${429 + i * 62} ${i * 80 - 80}l-104 62 8-2z`}
              fill="white"
              style={{ animationDelay: -i * 1.73 + "s" }}
            />
          ))}
        </>
      )}
      {value === "city" && (
        <>
          <circle cx="233" cy="147" r="77" fill="#ff79bb" />
          {repeat(8, (i) => (
            <path key={i} d={`M146 ${132 + i * 11}h172`} stroke={haze} strokeWidth={i + 1} />
          ))}
          {repeat(15, (i) => (
            <g key={i} transform={`translate(${i * 23} ${i === 12 ? 58 : 152 + ((i * 41) % 126)})`}>
              <path fill={ink} d="M0 330V0H6V-9H18V0H24V330Z" />
              <path
                d="M12-37V0M21 10v86M2 1h19"
                stroke={i % 2 ? "#ff52bc" : light}
                strokeWidth="2"
              />
              <path fill={paint("windows")} d="M2 6h16v324H2z" />
            </g>
          ))}
          <path d="M0 366h320v74H0Z" fill={paint("sky")} />
          {repeat(24, (i) => (
            <path
              key={i}
              d={`M${(i * 83) % 310} ${370 + ((i * 23) % 68)}h${12 + (i % 5) * 13}`}
              stroke={i % 2 ? "#ff52bc" : light}
              opacity=".7"
            />
          ))}
          <g className="sc-rain" stroke={light} opacity=".7">
            {repeat(48, (i) => (
              <path key={i} d={`M${(i * 67) % 403} ${((i * 43) % 590) - 150}l-9 35`} />
            ))}
          </g>
        </>
      )}
      {value === "abyss" && (
        <>
          <path d="M110 0L241 0 118 386 203 0 0 338Z" fill={light} opacity=".15" />
          {repeat(3, (i) => (
            <g
              key={i}
              transform={
                [
                  "translate(266 104)",
                  "translate(42 294) scale(.65)",
                  "translate(250 385) scale(.42)",
                ][i]
              }
            >
              <g className="sc-jelly" style={{ animationDelay: -i * 2 + "s" }} stroke={light}>
                {repeat(8, (j) => (
                  <path
                    key={j}
                    fill="none"
                    d={`M${j * 9 - 32} 2q-23 23 1 46t-10 ${42 + (j % 3) * 22}`}
                  />
                ))}
                <path
                  d="M-54 6C-53-66 53-65 54 6Q42 20 28 4Q14 19 0 5Q-16 19-29 4Q-40 18-54 6"
                  fill={paint("orb")}
                  strokeWidth="3"
                />
                <path d="M-33 5Q-26-89 0 5Q27-89 33 5" fill="none" />
              </g>
            </g>
          ))}
          <g className="sc-bubbles" fill="none" stroke={light}>
            {repeat(21, (i) => (
              <circle key={i} cx={(i * 103) % 316} cy={(i * 59) % 530} r={(i % 5) + 1} />
            ))}
          </g>
        </>
      )}
      {value === "wave" && (
        <>
          {repeat(4, (i) => (
            <g
              key={i}
              transform={`translate(${i % 2 ? 370 : -40} ${i * 91 + 26}) scale(${i % 2 ? -1 : 1} 1)`}
            >
              <path
                d="M0 88Q77 235 192 90Q268-14 353 79Q265 43 295 165L423 220H0Z"
                fill={paint("orb")}
                stroke={light}
                strokeWidth="4"
              />
              {repeat(7, (j) => (
                <path
                  key={j}
                  d={`M0 ${109 + j * 9}Q94 ${245 + j * 9} 212 ${98 + j * 10}Q270 26 329 75`}
                  stroke={light}
                  fill="none"
                  opacity=".57"
                />
              ))}
              {repeat(20, (j) => (
                <circle
                  key={j}
                  cx={211 + ((j * 17) % 124)}
                  cy={64 + 18 * Math.cos(((j * 17) % 124) / 24) - (j % 4) * 6}
                  r={(j % 5) + 1}
                  fill={light}
                />
              ))}
            </g>
          ))}
        </>
      )}
      {value === "dunes" && (
        <>
          {repeat(3, (i) => (
            <g
              key={i}
              transform={
                [
                  "translate(85 175) scale(.6)",
                  "translate(167 122) scale(.9)",
                  "translate(264 77)",
                ][i]
              }
            >
              <path fill={sky} d="M-100 132L0 0 100 132Z" />
              <path fill={light} d="M0 0l-29 132h-71z" />
            </g>
          ))}
          {repeat(6, (i) => (
            <path
              key={i}
              d={`M-10 ${189 + i * 43}q97 ${i % 2 ? -70 : 75} 209 8t156 0V440H-10Z`}
              fill={i % 2 ? sky : paint("orb")}
              stroke={light}
              strokeWidth="1.5"
            />
          ))}
        </>
      )}
    </svg>
  );
}

export function CardBackgroundPreview({
  value,
  full,
  name,
}: {
  value: string;
  full?: boolean;
  name?: string;
}) {
  const style = findCardBackground(value);
  if (!style && !isCardImage(value)) return null;
  return (
    <div className={full ? "card-sample card-sample-full" : "card-sample"}>
      <CardBackground value={value} />
      {full ? (
        <>
          <strong>{name || "LXL 选手"}</strong>
          <span>上单　·　大师　·　冠军 × 3</span>
          <div className="card-sample-stats">
            <b>
              58%<small>胜率</small>
            </b>
            <b>
              88<small>场次</small>
            </b>
            <b>
              3.92<small>KDA</small>
            </b>
            <b>
              8/4/9<small>击杀/死亡</small>
            </b>
            <b>
              756<small>积分</small>
            </b>
            <b>
              16<small>MVP次数</small>
            </b>
          </div>
          <small>选手卡片 · 示例数据</small>
        </>
      ) : (
        <span>{style ? (style.animated ? "动态" : "静态") : "自定义"}</span>
      )}
    </div>
  );
}
