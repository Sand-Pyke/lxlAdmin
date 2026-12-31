"use client";

import type { CSSProperties, ReactNode } from "react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { imageSource } from "../../api/shop";
import "./avatar-frame.css";
import { findAvatarFrame } from "../../data/avatar-frames";

/**
 * 通用头像框：frame 非空时用对应样式的圆环包裹头像，空则原样渲染。
 * frame 为图片路径（本地/远程头像框图）时用图片边框：加载后自动测量素材的
 * 透明窗口，填满窗口并沿内缘裁剪头像，同时对齐覆盖层；
 * 测量失败（如跨域图片）时退回 globals.css 的默认 1.4 倍缩放。
 * GIF 素材用 SVG 色键滤镜去黑底，保留动画；否则按内置样式名渲染（如 "gold"）。
 */

type FrameFit = {
  scale: number;
  dxPct: number;
  dyPct: number;
  avatarScale: number;
  avatarClipPath: string;
};

const fitCache = new Map<string, FrameFit | null>();

/**
 * 测量头像框素材的「有效窗口」：
 * 1. 从图像中心洪泛可穿透像素：透明像素；去黑底（GIF）时近黑像素也算可穿透
 *    （色键滤镜会将它们变透明，不能算装饰）；
 * 2. 沿射线测量装饰内缘，用外接圆覆盖整个窗口；
 * 3. 按内缘裁剪头像，用实测圆心对齐，不加固定偏移。
 */
function measureFrameFit(img: HTMLImageElement, removeBlack: boolean): FrameFit | null {
  try {
    // Normalize to the square overlay's object-fit: contain coordinate system.
    const longest = Math.max(img.naturalWidth, img.naturalHeight);
    const w = Math.min(256, longest);
    const h = w;
    // 只分析至多 256² 像素，不再对原尺寸 GIF 做逐像素洪泛。
    if (!w) return null;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    const imageWidth = (img.naturalWidth / longest) * w;
    const imageHeight = (img.naturalHeight / longest) * h;
    ctx.drawImage(img, (w - imageWidth) / 2, (h - imageHeight) / 2, imageWidth, imageHeight);
    const data = ctx.getImageData(0, 0, w, h).data;
    const center = (w >> 1) + (h >> 1) * w;
    const passable = (p: number) => {
      const alpha = data[p * 4 + 3];
      if (alpha < 8) return true;
      if (removeBlack) {
        const r = data[p * 4];
        const g = data[p * 4 + 1];
        const b = data[p * 4 + 2];
        return Math.max(r, g, b) <= 16; // 与色键滤镜的透明阈值一致
      }
      return false;
    };
    if (!passable(center)) return null; // 中心不透明，无法测量窗口

    // 洪泛窗口区域（限制在中心附近，防止从装饰缝隙漏到外部背景）
    const maxR = Math.min(w, h) * 0.42;
    const visited = new Uint8Array(w * h);
    const stack: number[] = [center];
    visited[center] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p / w) | 0;
      if ((x - (w >> 1)) * (x - (w >> 1)) + (y - (h >> 1)) * (y - (h >> 1)) > maxR * maxR) {
        continue;
      }
      if (x > 0 && !visited[p - 1] && passable(p - 1)) {
        visited[p - 1] = 1;
        stack.push(p - 1);
      }
      if (x < w - 1 && !visited[p + 1] && passable(p + 1)) {
        visited[p + 1] = 1;
        stack.push(p + 1);
      }
      if (y > 0 && !visited[p - w] && passable(p - w)) {
        visited[p - w] = 1;
        stack.push(p - w);
      }
      if (y < h - 1 && !visited[p + w] && passable(p + w)) {
        visited[p + w] = 1;
        stack.push(p + w);
      }
    }

    // Cover the entire opening, then clip to its measured inner edge.
    const cx0 = (w - 1) / 2;
    const cy0 = (h - 1) / 2;
    const boundary: { x: number; y: number }[] = [];
    for (let i = 0; i < 360; i += 1) {
      const theta = (i / 360) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      let dist = 0;
      for (let step = 0; step < w * 0.5; step += 0.5) {
        const x = Math.round(cx0 + cos * step);
        const y = Math.round(cy0 + sin * step);
        if (x < 0 || y < 0 || x >= w || y >= h || !visited[y * w + x]) break;
        dist = step;
      }
      // Overlap the decoration by 1.5 source pixels to cover antialiasing seams.
      boundary.push({ x: cx0 + cos * (dist + 1.5), y: cy0 + sin * (dist + 1.5) });
    }
    const xs = boundary.map((point) => point.x);
    const ys = boundary.map((point) => point.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const radius = Math.max(...boundary.map((point) => Math.hypot(point.x - cx, point.y - cy)));
    if (radius < 4) return null;

    // Keep the decoration compact; size and position the avatar from the opening.
    const scale = Math.min(1.4, Math.max(0.8, w / (radius * 2)));
    const dxPct = ((w / 2 - cx) / w) * 100;
    const dyPct = ((h / 2 - cy) / h) * 100;
    const avatarScale = ((radius * 2) / w) * scale;
    const avatarClipPath =
      "polygon(" +
      boundary
        .map(
          (point) =>
            (50 + ((point.x - cx) / (radius * 2)) * 100).toFixed(3) +
            "% " +
            (50 + ((point.y - cy) / (radius * 2)) * 100).toFixed(3) +
            "%",
        )
        .join(", ") +
      ")";
    return { scale, dxPct, dyPct, avatarScale, avatarClipPath };
  } catch {
    return null; // 跨域图片无法读取像素，退回默认缩放
  }
}

export function AvatarFrame({
  frame,
  style,
  children,
}: {
  frame?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const blackKeyFilterId = `avatar-frame-black-key-${useId().replace(/:/g, "")}`;
  const preset = findAvatarFrame(frame ?? "");
  const animated = Boolean(preset && "animated" in preset && preset.animated);
  const [reducedMotion, setReducedMotion] = useState(false);
  useEffect(() => {
    if (!animated) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [animated]);
  // Some browsers do not propagate motion preferences into SVG image documents.
  const imageFrame = animated && reducedMotion ? `${frame}#still` : frame;
  const [measurement, setMeasurement] = useState<{ frame: string; fit: FrameFit | null } | null>(
    null,
  );
  const fit = measurement && measurement.frame === frame ? measurement.fit : null;
  const currentFrame = useRef(frame);
  currentFrame.current = frame;

  const measure = useCallback(
    (img: HTMLImageElement) => {
      const save = (result: FrameFit | null) => {
        fitCache.set(img.src, result);
        if (currentFrame.current !== frame) return;
        setMeasurement({ frame: frame!, fit: result });
      };
      const cached = fitCache.get(img.src);
      if (cached !== undefined) {
        save(cached);
        return;
      }
      // Read remote pixels with CORS without risking the visible image on failure.
      if (new URL(img.src).origin !== window.location.origin) {
        const readable = new Image();
        readable.crossOrigin = "anonymous";
        readable.onload = () => save(measureFrameFit(readable, isBlackBackgroundImage(img.src)));
        readable.onerror = () => save(null);
        readable.src = img.src;
        return;
      }
      save(measureFrameFit(img, isBlackBackgroundImage(img.src)));
    },
    [frame],
  );

  if (!frame || (frame !== "gold" && !imageSource(frame))) return <>{children}</>;
  if (imageSource(frame)) {
    const removeBlack = isBlackBackgroundImage(frame);
    const transform = fit
      ? `translate(-50%, -50%) scale(${fit.scale}) translate(${fit.dxPct}%, ${fit.dyPct}%)`
      : undefined;
    const wrapperStyle: CSSProperties = { ...style };
    if (fit) {
      (wrapperStyle as Record<string, string | number>)["--avatar-frame-avatar-clip"] =
        fit.avatarClipPath;
      (wrapperStyle as Record<string, string | number>)["--avatar-frame-avatar-scale"] = String(
        fit.avatarScale,
      );
    }
    return (
      <span
        className={`avatar-frame avatar-frame--image${removeBlack ? " avatar-frame--rmblack" : ""}`}
        style={wrapperStyle}
      >
        {children}
        {removeBlack && (
          <svg
            width="0"
            height="0"
            aria-hidden="true"
            focusable="false"
            style={{ position: "absolute", pointerEvents: "none" }}
          >
            <defs>
              <filter
                id={blackKeyFilterId}
                x="0"
                y="0"
                width="100%"
                height="100%"
                colorInterpolationFilters="sRGB"
              >
                {/* RGB ≤ 16 时透明，16–28 平滑过渡；遮罩不改变装饰原色。 */}
                <feComponentTransfer in="SourceGraphic" result="blackKeyChannels">
                  <feFuncR type="linear" slope="21.25" intercept="-1.3333333333" />
                  <feFuncG type="linear" slope="21.25" intercept="-1.3333333333" />
                  <feFuncB type="linear" slope="21.25" intercept="-1.3333333333" />
                  <feFuncA type="identity" />
                </feComponentTransfer>
                <feColorMatrix
                  in="blackKeyChannels"
                  type="matrix"
                  values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1 1 1 0 0"
                  result="blackKeyMask"
                />
                <feComposite in="SourceGraphic" in2="blackKeyMask" operator="in" />
              </filter>
            </defs>
          </svg>
        )}
        <img
          key={imageFrame}
          src={imageFrame}
          onError={(event) => { event.currentTarget.hidden = true; }}
          alt=""
          className="avatar-frame__image"
          aria-hidden
          onLoad={(event) => measure(event.currentTarget)}
          style={{
            background: "transparent",
            ...(transform ? { transform } : {}),
            ...(removeBlack ? { filter: `url("#${blackKeyFilterId}")` } : {}),
          }}
        />
      </span>
    );
  }
  return (
    <span className={`avatar-frame avatar-frame--${frame}`} style={style}>
      {children}
    </span>
  );
}

function isBlackBackgroundImage(src: string) { return /\.gif(\?|#|$)/i.test(src); }
