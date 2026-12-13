import React, { useEffect, useMemo, useRef } from "react";
import { OrderRouteTrace, SampleOrderRace } from "../../types";
import {
  PLAN_BASE_H,
  PLAN_BASE_W,
  PLAN_SCALE_X,
  PLAN_SCALE_Y,
  planProject,
  samplePolylineAt,
} from "./simUtils";

interface OrderRaceCanvasProps {
  order: SampleOrderRace;
  blockedAisles: number[];
  raceTimeSec: number;
  pickerSpeedMps: number;
  highlightedSkuId: string | null;
}

interface SingleRacePaneProps {
  title: string;
  subtitle: string;
  route: OrderRouteTrace;
  durationSec: number;
  raceTimeSec: number;
  otherFinishedEarly: boolean;
  savedMeters: number;
  savedSec: number;
  accentColor: string;
  isMorpho: boolean;
  blockedAisles: number[];
  relocatedSkuSet: Set<string>;
  highlightedSkuId: string | null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

const SingleRacePane: React.FC<SingleRacePaneProps> = ({
  title,
  subtitle,
  route,
  durationSec,
  raceTimeSec,
  otherFinishedEarly,
  savedMeters,
  savedSec,
  accentColor,
  isMorpho,
  blockedAisles,
  relocatedSkuSet,
  highlightedSkuId,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const progress = Math.min(1, raceTimeSec / Math.max(durationSec, 0.1));
  const walkedM = progress * route.distance_m;
  const finished = progress >= 0.999;
  const collectedCount = route.stops.filter(
    (st) => st.cum_dist_ratio <= progress + 1e-4
  ).length;
  const nextStop =
    route.stops.find((st) => st.cum_dist_ratio > progress + 1e-4) ?? null;

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const blockedSet = new Set(blockedAisles);
    const rackW = Math.max(3.6, PLAN_SCALE_X * 0.62);
    const rackH = Math.max(10, PLAN_SCALE_Y * 3.5);
    const frontYs = [5, 11, 17, 23, 29, 35];
    const backYs = [45, 51, 57, 63, 69, 75];

    const draw = () => {
      const widthCss = Math.max(280, wrap.clientWidth);
      const heightCss = Math.max(230, wrap.clientHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(widthCss * dpr);
      const targetH = Math.round(heightCss * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const scale = Math.min(widthCss / PLAN_BASE_W, heightCss / PLAN_BASE_H);
      const ox = (widthCss - PLAN_BASE_W * scale) / 2;
      const oy = (heightCss - PLAN_BASE_H * scale) / 2;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#0F131A";
      ctx.fillRect(0, 0, widthCss, heightCss);

      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(scale, scale);

      // Floor slab
      const [fl0, fl1] = [planProject(0, 80), planProject(100, 0)];
      drawRoundedRect(ctx, fl0[0], fl0[1], fl1[0] - fl0[0], fl1[1] - fl0[1], 4);
      ctx.fillStyle = "#161B24";
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.14)";
      ctx.lineWidth = 1.1;
      ctx.stroke();

      // Cold Room & Heavy Zone tints
      const [ch0, ch1] = [planProject(0, 80), planProject(20, 0)];
      ctx.fillStyle = "rgba(56, 189, 248, 0.07)";
      ctx.fillRect(ch0[0], ch0[1], ch1[0] - ch0[0], ch1[1] - ch0[1]);

      const [hv0, hv1] = [planProject(80, 80), planProject(100, 0)];
      ctx.fillStyle = "rgba(217, 119, 6, 0.06)";
      ctx.fillRect(hv0[0], hv0[1], hv1[0] - hv0[0], hv1[1] - hv0[1]);

      // Cross-aisles & ruler labels
      for (const [cy, lbl] of [
        [80, "80m"],
        [40, "40m Mid"],
        [0, "0m Dock"],
      ] as const) {
        const [p1, p2] = [planProject(0, cy), planProject(100, cy)];
        ctx.save();
        ctx.strokeStyle = "rgba(250, 204, 21, 0.22)";
        ctx.lineWidth = 1.1;
        ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(p1[0], p1[1]);
        ctx.lineTo(p2[0], p2[1]);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = "#64748B";
        ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.fillText(lbl, p1[0] - 8, p1[1]);
      }

      // Aisles + double-sided rack silhouettes + top aisle numbers
      for (let i = 0; i < 20; i++) {
        const aNum = i + 1;
        const ax = 5.0 * (i + 0.5);
        const isBlk = blockedSet.has(aNum);
        const [aTop, aBot] = [planProject(ax, 80), planProject(ax, 0)];

        ctx.save();
        ctx.strokeStyle = isBlk
          ? "rgba(239, 68, 68, 0.65)"
          : "rgba(148, 163, 184, 0.14)";
        ctx.lineWidth = isBlk ? 2.4 : 1;
        if (isBlk) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(aTop[0], aTop[1]);
        ctx.lineTo(aBot[0], aBot[1]);
        ctx.stroke();
        ctx.restore();

        // Rack silhouettes
        for (const ym of [...frontYs, ...backYs]) {
          const [cx, cy] = planProject(ax, ym);
          const lx = cx - PLAN_SCALE_X * 1.45 - rackW / 2;
          const rx = cx + PLAN_SCALE_X * 1.45 - rackW / 2;
          const ry = cy - rackH / 2;
          ctx.fillStyle = isBlk
            ? "rgba(127, 29, 29, 0.35)"
            : "rgba(51, 65, 85, 0.42)";
          ctx.fillRect(lx, ry, rackW, rackH);
          ctx.fillRect(rx, ry, rackW, rackH);
        }

        ctx.fillStyle = isBlk ? "#FCA5A5" : "#94A3B8";
        ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "bottom";
        ctx.fillText(`A${String(aNum).padStart(2, "0")}`, aTop[0], aTop[1] - 8);
      }

      // Dispatch dock
      const [dk0, dk1] = [planProject(36, 0), planProject(64, -7)];
      drawRoundedRect(ctx, dk0[0], dk0[1], dk1[0] - dk0[0], dk1[1] - dk0[1], 4);
      ctx.fillStyle = "#1E293B";
      ctx.fill();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = "#F4F4F5";
      ctx.font = "700 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(
        "DISPATCH DOCK",
        (dk0[0] + dk1[0]) / 2,
        (dk0[1] + dk1[1]) / 2
      );

      // Planned full S-shape route guide (dashed)
      if (route.waypoints.length > 1) {
        ctx.save();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
        ctx.lineWidth = 2.0;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        route.waypoints.forEach(([wx, wy], idx) => {
          const [px, py] = planProject(wx, wy);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
      }

      // Walked completed trail
      const picker = samplePolylineAt(route.waypoints, progress);
      if (picker.completed.length > 1) {
        ctx.save();
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = 3.6;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        ctx.beginPath();
        picker.completed.forEach(([wx, wy], idx) => {
          const [px, py] = planProject(wx, wy);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.stroke();
        ctx.restore();
      }

      // Pick stop pins
      for (const st of route.stops) {
        const picked = st.cum_dist_ratio <= progress + 1e-4;
        const isReloc = relocatedSkuSet.has(st.sku_id);
        const isSpot = highlightedSkuId === st.sku_id;
        const [sx, sy] = planProject(st.x_m, st.y_m);

        if (isSpot) {
          ctx.beginPath();
          ctx.arc(sx, sy, 14, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(250, 204, 21, 0.25)";
          ctx.fill();
          ctx.strokeStyle = "#FACC15";
          ctx.lineWidth = 1.8;
          ctx.stroke();
        } else if (isReloc && isMorpho) {
          ctx.beginPath();
          ctx.arc(sx, sy, 9, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(245, 158, 11, 0.7)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(sx, sy, picked ? 6.2 : 4.8, 0, Math.PI * 2);
        ctx.fillStyle = picked ? accentColor : "#1E293B";
        ctx.fill();
        ctx.strokeStyle = picked ? "#FFFFFF" : accentColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Label (#seq + shelf tier)
        const tag = `#${st.seq} ${st.level}`;
        ctx.font = isSpot
          ? "700 10px ui-monospace, SFMono-Regular, Menlo, monospace"
          : "600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = isSpot ? "#FEF08A" : picked ? "#F8FAFC" : "#CBD5E1";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(tag, sx + 9, sy);
      }

      // Picker + Pick Cart oriented along travel heading
      const [px, py] = planProject(picker.x, picker.y);
      const [fx, fy] = planProject(
        picker.x + Math.cos(picker.angleRad) * 2,
        picker.y + Math.sin(picker.angleRad) * 2
      );
      const screenAngle = Math.atan2(fy - py, fx - px);

      ctx.save();
      ctx.translate(px, py);

      // Soft outer halo
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fillStyle = isMorpho
        ? "rgba(45, 212, 191, 0.24)"
        : "rgba(161, 161, 170, 0.22)";
      ctx.fill();

      ctx.save();
      ctx.rotate(screenAngle);
      // Pick cart in front
      ctx.fillStyle = isMorpho ? "#0F766E" : "#52525B";
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.1;
      drawRoundedRect(ctx, 1, -4.5, 9, 9, 2);
      ctx.fill();
      ctx.stroke();
      // Picker helmet/shoulders
      ctx.beginPath();
      ctx.arc(-4.5, 0, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = accentColor;
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [
    route,
    progress,
    accentColor,
    isMorpho,
    blockedAisles,
    relocatedSkuSet,
    highlightedSkuId,
  ]);

  return (
    <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden flex flex-col">
      <div className="px-4 py-2.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isMorpho ? "bg-teal-600" : "bg-zinc-400"
              }`}
            />
            <span className="text-xs font-semibold text-zinc-900">{title}</span>
          </div>
          <p className="text-[11px] text-zinc-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2.5 text-xs font-mono">
          <span className="text-zinc-600">
            {collectedCount}/{route.stops.length} picks
          </span>
          <span
            className={`font-bold ${
              isMorpho ? "text-teal-700" : "text-zinc-900"
            }`}
          >
            {walkedM.toFixed(1)} / {route.distance_m.toFixed(1)} m
          </span>
          <span
            className={`px-2 py-0.5 rounded text-[10px] font-semibold font-sans ${
              finished
                ? isMorpho
                  ? "bg-teal-50 text-teal-800 border border-teal-200"
                  : "bg-zinc-100 text-zinc-700 border border-zinc-200"
                : "bg-zinc-50 text-zinc-600 border border-zinc-200"
            }`}
          >
            {finished
              ? "Returned to Dock"
              : nextStop
              ? `Next: #${nextStop.seq} (Shelf ${nextStop.level})`
              : "Returning to Dock"}
          </span>
        </div>
      </div>

      <div ref={wrapRef} className="relative bg-[#0F131A] h-[270px] sm:h-[310px] w-full">
        <canvas ref={canvasRef} className="w-full h-full block" />

        {/* Live Finish-Line Callout when MORPHOSLOT beats Static ABC */}
        {isMorpho && finished && otherFinishedEarly && savedMeters > 0.5 && (
          <div className="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-md bg-teal-950/95 border border-teal-400/70 text-teal-100 text-[11px] font-medium shadow-lg backdrop-blur-sm">
            <span className="font-bold text-teal-300">Finished First!</span>{" "}
            Waiting for Static ABC · Saved{" "}
            <strong className="font-mono text-white">
              {savedMeters.toFixed(1)} m
            </strong>{" "}
            ({savedSec.toFixed(0)} s)
          </div>
        )}
      </div>
    </div>
  );
};

export const OrderRaceCanvas: React.FC<OrderRaceCanvasProps> = ({
  order,
  blockedAisles,
  raceTimeSec,
  pickerSpeedMps,
  highlightedSkuId,
}) => {
  const staticSec = order.static_route.distance_m / Math.max(pickerSpeedMps, 0.1);
  const morphSec = order.morphoslot_route.distance_m / Math.max(pickerSpeedMps, 0.1);
  const savedSec = Math.max(0, staticSec - morphSec);

  const relocatedSkuSet = useMemo(
    () =>
      new Set(
        order.sku_comparison.filter((r) => r.relocated).map((r) => r.sku_id)
      ),
    [order.sku_comparison]
  );

  const morphDoneWhileStaticWalks =
    raceTimeSec >= morphSec - 0.05 && raceTimeSec < staticSec - 0.05;

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SingleRacePane
          title="Before · Static ABC Layout"
          subtitle="Original fixed shelf locations (no seasonal adaptation)"
          route={order.static_route}
          durationSec={staticSec}
          raceTimeSec={raceTimeSec}
          otherFinishedEarly={false}
          savedMeters={0}
          savedSec={0}
          accentColor="#A1A1AA"
          isMorpho={false}
          blockedAisles={blockedAisles}
          relocatedSkuSet={relocatedSkuSet}
          highlightedSkuId={highlightedSkuId}
        />

        <SingleRacePane
          title="After · MORPHOSLOT Layout"
          subtitle="Hot items pulled forward (gold ring = relocated closer to dock)"
          route={order.morphoslot_route}
          durationSec={morphSec}
          raceTimeSec={raceTimeSec}
          otherFinishedEarly={morphDoneWhileStaticWalks || raceTimeSec >= staticSec}
          savedMeters={order.distance_saved_m}
          savedSec={savedSec}
          accentColor="#2DD4BF"
          isMorpho={true}
          blockedAisles={blockedAisles}
          relocatedSkuSet={relocatedSkuSet}
          highlightedSkuId={highlightedSkuId}
        />
      </div>
    </div>
  );
};
