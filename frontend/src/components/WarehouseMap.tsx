import React, { useMemo, useRef, useState } from "react";
import { AlertOctagon, Ban, Eye, Layers, MapPin, ShieldCheck, X } from "lucide-react";
import { EdgeState, NodeState, SlottingMove } from "../types";

type ColorLayer = "cost" | "pressure" | "load";

interface WarehouseMapProps {
  nodes: NodeState[];
  edges: EdgeState[];
  moves?: SlottingMove[];
  selectedMove: SlottingMove | null;
  blockedAisles: number[];
  loading?: boolean;
  onToggleBlockedAisle?: (aisleNum: number) => void;
}

function slotIdToBayNode(slotId: string): string {
  // e.g., A05-03-L-G1 -> B_05_03
  const parts = slotId.split("-");
  if (parts.length < 2) return "";
  const aisle = parts[0].replace(/^A/, "");
  const bay = parts[1];
  return `B_${aisle}_${bay}`;
}

const COLOR_STOPS: [number, [number, number, number]][] = [
  [0.0, [16, 185, 129]], // #10B981 emerald
  [0.35, [6, 182, 212]], // #06B6D4 cyan
  [0.7, [245, 158, 11]], // #F59E0B amber
  [1.0, [244, 63, 94]], // #F43F5E rose
];

function interpolateColor(tRaw: number): string {
  const t = Math.max(0, Math.min(1, tRaw));
  for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
    const [t0, c0] = COLOR_STOPS[i];
    const [t1, c1] = COLOR_STOPS[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / Math.max(t1 - t0, 1e-6);
      const r = Math.round(c0[0] + f * (c1[0] - c0[0]));
      const g = Math.round(c0[1] + f * (c1[1] - c0[1]));
      const b = Math.round(c0[2] + f * (c1[2] - c0[2]));
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return "rgb(244, 63, 94)";
}

function bezierArcPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curveOffset = 28
): string {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  const lift = Math.min(curveOffset, dist * 0.25);
  const cx = mx + nx * lift;
  const cy = my + ny * lift - 10;
  return `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`;
}

export const WarehouseMap: React.FC<WarehouseMapProps> = ({
  nodes,
  edges,
  moves = [],
  selectedMove,
  blockedAisles,
  loading = false,
  onToggleBlockedAisle,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [colorLayer, setColorLayer] = useState<ColorLayer>("cost");
  const [showAllMoves, setShowAllMoves] = useState<boolean>(false);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    node?: NodeState;
    edge?: EdgeState;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);

  const nodeById = useMemo(() => {
    const m = new Map<string, NodeState>();
    for (const n of nodes) m.set(n.node_id, n);
    return m;
  }, [nodes]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

  const metricValue = (n: NodeState): number => {
    if (colorLayer === "pressure") return n.pressure;
    if (colorLayer === "load") return n.sink_load;
    return n.accessibility_cost;
  };

  const metricRange = useMemo(() => {
    const vals = nodes.filter((n) => n.kind === "bay").map((n) => metricValue(n));
    if (vals.length === 0) return { min: 0, max: 10 };
    return { min: Math.min(...vals), max: Math.max(...vals) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, colorLayer]);

  const zoneBands = useMemo(() => {
    const bays = nodes.filter((n) => n.kind === "bay");
    const chilledXs = bays.filter((b) => b.zone_type === "CHILLED").map((b) => b.x_m);
    const ambientXs = bays.filter((b) => b.zone_type === "AMBIENT").map((b) => b.x_m);
    const heavyXs = bays.filter((b) => b.zone_type === "AMBIENT_HEAVY").map((b) => b.x_m);

    const spanFor = (xs: number[], fallbackStart: number, fallbackEnd: number) => {
      if (xs.length === 0) return { start: fallbackStart, end: fallbackEnd };
      return {
        start: Math.max(0, Math.min(...xs) - 2.5),
        end: Math.min(100, Math.max(...xs) + 2.5),
      };
    };

    const ch = spanFor(chilledXs, 0, 20);
    const am = spanFor(ambientXs, 20, 80);
    const hv = spanFor(heavyXs, 80, 100);

    return [
      {
        key: "CHILLED",
        label: "CHILLED ZONE (A01–A04 · Zs LOCKED)",
        start: ch.start,
        width: Math.max(5, ch.end - ch.start),
        fill: "rgba(6, 182, 212, 0.08)",
        stroke: "rgba(34, 211, 238, 0.35)",
        textColor: "#67E8F9",
      },
      {
        key: "AMBIENT",
        label: "AMBIENT STANDARD ZONE (A05–A16)",
        start: am.start,
        width: Math.max(5, am.end - am.start),
        fill: "rgba(148, 163, 184, 0.04)",
        stroke: "rgba(148, 163, 184, 0.22)",
        textColor: "#CBD5E1",
      },
      {
        key: "HEAVY",
        label: "AMBIENT HEAVY ZONE (A17–A20)",
        start: hv.start,
        width: Math.max(5, hv.end - hv.start),
        fill: "rgba(245, 158, 11, 0.07)",
        stroke: "rgba(251, 191, 36, 0.32)",
        textColor: "#FCD34D",
      },
    ];
  }, [nodes]);

  const highlightFromBay = selectedMove
    ? slotIdToBayNode(selectedMove.from_slot_id)
    : "";
  const highlightToBay = selectedMove
    ? slotIdToBayNode(selectedMove.to_slot_id)
    : "";
  const isSameBayMove = Boolean(
    selectedMove && highlightFromBay && highlightFromBay === highlightToBay
  );

  // SVG coordinate transform: 100m x 80m floor + padding
  const padX = 56;
  const padTop = 44;
  const padBottom = 40;
  const scaleX = 8.4; // 100m -> 840px
  const scaleY = 5.0; // 80m -> 400px
  const svgW = 100 * scaleX + padX * 2;
  const svgH = 80 * scaleY + padTop + padBottom;

  const sx = (x: number) => padX + x * scaleX;
  const sy = (y: number) => padTop + (80 - y) * scaleY; // y=0 dock at bottom

  const bayColor = (n: NodeState) => {
    const val = metricValue(n);
    const span = Math.max(metricRange.max - metricRange.min, 1e-6);
    return interpolateColor((val - metricRange.min) / span);
  };

  const handleStageMouseMove = (
    e: React.MouseEvent<SVGElement>,
    payload: { node?: NodeState; edge?: EdgeState }
  ) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    setHoverInfo({
      x: Math.min(Math.max(e.clientX - rect.left + 12, 12), rect.width - 230),
      y: Math.min(Math.max(e.clientY - rect.top - 12, 12), rect.height - 96),
      ...payload,
    });
  };

  const layerLabel =
    colorLayer === "cost"
      ? "Accessibility C_l(t+1)"
      : colorLayer === "pressure"
      ? "Kirchhoff Pressure p_i"
      : "Family Sink Load w_l(t)";

  const layerUnit = colorLayer === "load" ? " picks" : "";

  return (
    <div className="bg-white rounded-xl border border-slate-200/90 shadow-sm overflow-hidden">
      {/* Header & Layer Controls */}
      <div className="px-4 py-3 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3 bg-white">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              ~8,000 m² Floor Digital Twin &amp; Physarum Conductance Field
            </h3>
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-slate-100 text-slate-600 border border-slate-200">
              G = (V, E) · {nodes.length} nodes · {edges.length} edges
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Click any bay to inspect telemetry or click aisle headers (A01–A20) to simulate aisle blockage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layer Segmented Control */}
          <div
            role="group"
            aria-label="Node color layer"
            className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 border border-slate-200 text-[11px] font-medium"
          >
            {(
              [
                { id: "cost", label: "Cost C_l" },
                { id: "pressure", label: "Pressure p_i" },
                { id: "load", label: "Sink w_l" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setColorLayer(opt.id)}
                className={`px-2.5 py-1 rounded-md transition-colors ${
                  colorLayer === opt.id
                    ? "bg-slate-900 text-white shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowAllMoves((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
              showAllMoves
                ? "bg-cyan-50 text-cyan-800 border-cyan-300"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            All Moves ({moves.filter((m) => m.approved).length})
          </button>
        </div>
      </div>

      {/* Active Blocked Aisle Pills (if any) */}
      {blockedAisles.length > 0 && (
        <div className="px-4 py-2 bg-rose-50 border-b border-rose-200/80 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-rose-800">
            <AlertOctagon className="w-3.5 h-3.5" />
            Simulated Blocked Aisles:
          </span>
          {blockedAisles.map((aNum) => (
            <button
              key={aNum}
              type="button"
              onClick={() => onToggleBlockedAisle?.(aNum)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-rose-300 text-rose-700 font-mono text-[11px] font-semibold hover:bg-rose-100"
            >
              A{String(aNum).padStart(2, "0")}
              <X className="w-3 h-3" />
            </button>
          ))}
        </div>
      )}

      {/* Dark CAD Blueprint Viewport */}
      <div
        ref={stageRef}
        className="relative bg-[#0B1120] overflow-x-auto telemetry-scroll"
        onMouseLeave={() => setHoverInfo(null)}
      >
        {loading && (
          <div className="absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/90 border border-cyan-500/40 text-[11px] font-medium text-cyan-300 backdrop-blur-sm">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
            Solving Kirchhoff Field…
          </div>
        )}

        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full min-w-[760px] h-auto select-none block"
        >
          <defs>
            <pattern
              id="cadGrid"
              width={scaleX * 5}
              height={scaleY * 5}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${scaleX * 5} 0 L 0 0 0 ${scaleY * 5}`}
                fill="none"
                stroke="rgba(148, 163, 184, 0.06)"
                strokeWidth="0.8"
              />
            </pattern>
            <marker
              id="move-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5.5"
              markerHeight="5.5"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#A78BFA" />
            </marker>
            <marker
              id="fleet-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="4"
              markerHeight="4"
              orient="auto-start-reverse"
            >
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(34, 211, 238, 0.75)" />
            </marker>
          </defs>

          {/* Architectural Grid Backdrop */}
          <rect x={0} y={0} width={svgW} height={svgH} fill="url(#cadGrid)" />

          {/* Thermal / Weight Zone Bounding Frames */}
          {zoneBands.map((z) => (
            <g key={z.key}>
              <rect
                x={sx(z.start)}
                y={sy(80)}
                width={z.width * scaleX}
                height={80 * scaleY}
                fill={z.fill}
                stroke={z.stroke}
                strokeWidth={1}
                rx={4}
              />
              <text
                x={sx(z.start + z.width / 2)}
                y={sy(80) - 24}
                textAnchor="middle"
                fill={z.textColor}
                className="text-[10px] font-semibold tracking-wider"
              >
                {z.label}
              </text>
            </g>
          ))}

          {/* Interactive Top Aisle Chips (A01..A20) */}
          {Array.from({ length: 20 }, (_, i) => {
            const aNum = i + 1;
            const x = 5.0 * (i + 0.5);
            const isBlocked = blockedAisles.includes(aNum);
            return (
              <g
                key={aNum}
                className={onToggleBlockedAisle ? "cursor-pointer" : ""}
                onClick={() => onToggleBlockedAisle?.(aNum)}
              >
                <rect
                  x={sx(x) - 14}
                  y={sy(80) - 17}
                  width={28}
                  height={14}
                  rx={3}
                  fill={isBlocked ? "rgba(244, 63, 94, 0.25)" : "rgba(30, 41, 59, 0.85)"}
                  stroke={isBlocked ? "#F43F5E" : "rgba(148, 163, 184, 0.25)"}
                  strokeWidth={0.9}
                />
                <text
                  x={sx(x)}
                  y={sy(80) - 7.5}
                  textAnchor="middle"
                  fill={isBlocked ? "#FDA4AF" : "#CBD5E1"}
                  className="text-[8.5px] font-mono font-semibold"
                >
                  A{String(aNum).padStart(2, "0")}
                </text>
              </g>
            );
          })}

          {/* Cross-aisle labels */}
          <text
            x={10}
            y={sy(80) + 4}
            fill="#94A3B8"
            className="text-[9px] font-mono"
          >
            80m Rear
          </text>
          <text
            x={10}
            y={sy(40) + 4}
            fill="#94A3B8"
            className="text-[9px] font-mono"
          >
            40m Mid
          </text>
          <text
            x={10}
            y={sy(0) + 4}
            fill="#CBD5E1"
            className="text-[9px] font-mono font-semibold"
          >
            0m Dock
          </text>

          {/* Graph Edges with Physarum Conductivity Dij & Congestion */}
          {edges.map((e, idx) => {
            const u = nodeById.get(e.source);
            const v = nodeById.get(e.target);
            if (!u || !v) return null;
            const dNorm = Math.max(0.15, Math.min(2.5, e.conductivity));
            const strokeW = e.blocked ? 2.4 : 1.0 + dNorm * 2.1;
            const loadRatio = Math.abs(e.flux) / Math.max(e.capacity, 1);
            const strokeColor = e.blocked
              ? "#F43F5E"
              : loadRatio > 0.85
              ? "#F59E0B"
              : dNorm > 1.25
              ? "#22D3EE"
              : "#475569";

            return (
              <line
                key={idx}
                x1={sx(u.x_m)}
                y1={sy(u.y_m)}
                x2={sx(v.x_m)}
                y2={sy(v.y_m)}
                stroke={strokeColor}
                strokeWidth={strokeW}
                strokeOpacity={e.blocked ? 0.95 : 0.78}
                strokeDasharray={e.blocked ? "5 3" : undefined}
                onMouseMove={(ev) => handleStageMouseMove(ev, { edge: e })}
              />
            );
          })}

          {/* Optional Fleet-Wide Approved Moves Overlay */}
          {showAllMoves &&
            moves
              .filter((m) => m.approved)
              .map((m) => {
                const fb = slotIdToBayNode(m.from_slot_id);
                const tb = slotIdToBayNode(m.to_slot_id);
                const fn = nodeById.get(fb);
                const tn = nodeById.get(tb);
                if (!fn || !tn || fb === tb) return null;
                return (
                  <path
                    key={`fleet-${m.move_seq}`}
                    d={bezierArcPath(sx(fn.x_m), sy(fn.y_m), sx(tn.x_m), sy(tn.y_m), 20)}
                    fill="none"
                    stroke="rgba(34, 211, 238, 0.45)"
                    strokeWidth={1.6}
                    markerEnd="url(#fleet-arrow)"
                  />
                );
              })}

          {/* Highlighted Relocation Vector for Selected Move */}
          {selectedMove &&
            highlightFromBay &&
            highlightToBay &&
            nodeById.get(highlightFromBay) &&
            nodeById.get(highlightToBay) &&
            !isSameBayMove && (
              <g pointerEvents="none">
                <path
                  d={bezierArcPath(
                    sx(nodeById.get(highlightFromBay)!.x_m),
                    sy(nodeById.get(highlightFromBay)!.y_m),
                    sx(nodeById.get(highlightToBay)!.x_m),
                    sy(nodeById.get(highlightToBay)!.y_m),
                    34
                  )}
                  fill="none"
                  stroke="#A78BFA"
                  strokeWidth={2.8}
                  strokeDasharray="6 3"
                  markerEnd="url(#move-arrow)"
                />
                {/* Origin & Destination Labels */}
                <g
                  transform={`translate(${sx(nodeById.get(highlightFromBay)!.x_m)}, ${
                    sy(nodeById.get(highlightFromBay)!.y_m) - 12
                  })`}
                >
                  <rect x={-18} y={-10} width={36} height={13} rx={3} fill="#1E293B" stroke="#60A5FA" />
                  <text
                    textAnchor="middle"
                    y={-1}
                    fill="#93C5FD"
                    className="text-[7.5px] font-mono font-bold"
                  >
                    FROM
                  </text>
                </g>
                <g
                  transform={`translate(${sx(nodeById.get(highlightToBay)!.x_m)}, ${
                    sy(nodeById.get(highlightToBay)!.y_m) - 12
                  })`}
                >
                  <rect x={-14} y={-10} width={28} height={13} rx={3} fill="#2E1065" stroke="#A78BFA" />
                  <text
                    textAnchor="middle"
                    y={-1}
                    fill="#DDD6FE"
                    className="text-[7.5px] font-mono font-bold"
                  >
                    TO
                  </text>
                </g>
              </g>
            )}

          {/* Intra-Bay Vertical Lift Indicator (same bay, e.g. H -> G) */}
          {isSameBayMove && nodeById.get(highlightFromBay) && (
            <g pointerEvents="none">
              <circle
                cx={sx(nodeById.get(highlightFromBay)!.x_m)}
                cy={sy(nodeById.get(highlightFromBay)!.y_m)}
                r={11}
                fill="none"
                stroke="#A78BFA"
                strokeWidth={2}
                strokeDasharray="3 2"
              />
              <g
                transform={`translate(${sx(nodeById.get(highlightFromBay)!.x_m)}, ${
                  sy(nodeById.get(highlightFromBay)!.y_m) - 16
                })`}
              >
                <rect x={-34} y={-10} width={68} height={13} rx={3} fill="#2E1065" stroke="#A78BFA" />
                <text
                  textAnchor="middle"
                  y={-1}
                  fill="#EDE9FE"
                  className="text-[7.5px] font-mono font-bold"
                >
                  VERTICAL LIFT
                </text>
              </g>
            </g>
          )}

          {/* Bay Nodes & Dock */}
          {nodes.map((n) => {
            if (n.kind === "intersection") {
              return (
                <circle
                  key={n.node_id}
                  cx={sx(n.x_m)}
                  cy={sy(n.y_m)}
                  r={2.1}
                  fill="#64748B"
                />
              );
            }
            if (n.kind === "dock") {
              return (
                <g
                  key={n.node_id}
                  className="cursor-pointer"
                  onClick={() => setSelectedNodeId(n.node_id)}
                  onMouseMove={(ev) => handleStageMouseMove(ev, { node: n })}
                >
                  <rect
                    x={sx(n.x_m) - 34}
                    y={sy(n.y_m) - 10}
                    width={68}
                    height={20}
                    rx={5}
                    fill="#0F172A"
                    stroke="#22D3EE"
                    strokeWidth={1.6}
                  />
                  <text
                    x={sx(n.x_m)}
                    y={sy(n.y_m) + 3.5}
                    textAnchor="middle"
                    fill="#ECFEFF"
                    className="text-[9px] font-mono font-bold"
                  >
                    DOCK (p=0)
                  </text>
                </g>
              );
            }

            const isFrom = n.node_id === highlightFromBay;
            const isTo = n.node_id === highlightToBay;
            const isSel = selectedNode?.node_id === n.node_id;

            return (
              <circle
                key={n.node_id}
                cx={sx(n.x_m)}
                cy={sy(n.y_m)}
                r={isFrom || isTo || isSel ? 6.5 : 4.2}
                fill={bayColor(n)}
                stroke={
                  isTo
                    ? "#A78BFA"
                    : isFrom
                    ? "#60A5FA"
                    : isSel
                    ? "#FFFFFF"
                    : "#0B1120"
                }
                strokeWidth={isFrom || isTo || isSel ? 2.3 : 1.1}
                className="cursor-pointer transition-all"
                onClick={() => setSelectedNodeId(n.node_id)}
                onMouseMove={(ev) => handleStageMouseMove(ev, { node: n })}
              />
            );
          })}
        </svg>

        {/* Instant Floating Glass Tooltip */}
        {hoverInfo && (
          <div
            style={{ left: hoverInfo.x, top: hoverInfo.y }}
            className="pointer-events-none absolute z-30 w-56 rounded-lg bg-slate-950/95 border border-slate-700/90 px-3 py-2 text-[11px] text-slate-200 shadow-xl backdrop-blur-md tabular-nums"
          >
            {hoverInfo.node ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-white">
                    {hoverInfo.node.node_id}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-800 text-cyan-300 text-[9px] font-semibold">
                    {hoverInfo.node.zone_type}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Accessibility C_l:</span>
                  <span className="font-mono text-white font-semibold">
                    {hoverInfo.node.accessibility_cost.toFixed(3)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Pressure p_i:</span>
                  <span className="font-mono text-white">
                    {hoverInfo.node.pressure.toFixed(3)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Family Sink w_l:</span>
                  <span className="font-mono text-white">
                    {hoverInfo.node.sink_load.toFixed(2)}
                  </span>
                </div>
              </div>
            ) : hoverInfo.edge ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-white">
                    {hoverInfo.edge.source} ↔ {hoverInfo.edge.target}
                  </span>
                  {hoverInfo.edge.blocked && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[9px] font-bold">
                      BLOCKED
                    </span>
                  )}
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Conductivity D_ij:</span>
                  <span className="font-mono text-cyan-300 font-semibold">
                    {hoverInfo.edge.conductivity.toFixed(3)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Flux |Q_ij| / Cap:</span>
                  <span className="font-mono text-white">
                    {Math.abs(hoverInfo.edge.flux).toFixed(1)} / {hoverInfo.edge.capacity.toFixed(0)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>Resistance R_ij:</span>
                  <span className="font-mono text-white">
                    {hoverInfo.edge.resistance.toFixed(3)}
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Calibrated Colorbar + Complete Edge Legend */}
      <div className="px-4 py-2.5 bg-slate-900 text-slate-300 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-[11px]">
        <div className="flex items-center gap-2.5 tabular-nums">
          <span className="inline-flex items-center gap-1 font-medium text-slate-200">
            <Layers className="w-3.5 h-3.5 text-emerald-400" />
            {layerLabel}:
          </span>
          <span className="font-mono text-emerald-300">
            {metricRange.min.toFixed(2)}
            {layerUnit}
          </span>
          <div
            className="w-28 h-2 rounded-full border border-white/15"
            style={{
              background:
                "linear-gradient(90deg, #10B981 0%, #06B6D4 35%, #F59E0B 70%, #F43F5E 100%)",
            }}
          />
          <span className="font-mono text-rose-300">
            {metricRange.max.toFixed(2)}
            {layerUnit}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-cyan-400 inline-block" />
            High D<sub>ij</sub> (&gt;1.25)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-amber-400 inline-block" />
            Load &gt;85% Cap
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-b-2 border-dashed border-rose-500 inline-block" />
            Blocked Aisle
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-b-2 border-dashed border-violet-400 inline-block" />
            Selected Move
          </span>
        </div>
      </div>

      {/* Live Bay Inspector Bar */}
      {selectedNode && (
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span className="inline-flex items-center gap-1.5 font-mono font-bold text-slate-900">
              <MapPin className="w-3.5 h-3.5 text-emerald-600" />
              {selectedNode.node_id}
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-800 font-semibold text-[11px]">
              {selectedNode.zone_type}
            </span>
            <span className="text-slate-600">
              Coord:{" "}
              <strong className="font-mono text-slate-900">
                ({selectedNode.x_m}m, {selectedNode.y_m}m)
              </strong>
            </span>
            <span className="text-slate-600">
              C<sub>l</sub>(t+1):{" "}
              <strong className="font-mono text-slate-900">
                {selectedNode.accessibility_cost.toFixed(3)}
              </strong>
            </span>
            <span className="text-slate-600">
              Pressure p<sub>i</sub>:{" "}
              <strong className="font-mono text-slate-900">
                {selectedNode.pressure.toFixed(3)}
              </strong>
            </span>
            <span className="text-slate-600">
              Sink w<sub>l</sub>(t):{" "}
              <strong className="font-mono text-slate-900">
                {selectedNode.sink_load.toFixed(2)}
              </strong>
            </span>
          </div>

          <div className="flex items-center gap-2">
            {selectedNode.aisle_num && onToggleBlockedAisle && (
              <button
                type="button"
                onClick={() => onToggleBlockedAisle(selectedNode.aisle_num!)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold border transition-colors ${
                  blockedAisles.includes(selectedNode.aisle_num)
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100"
                    : "bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100"
                }`}
              >
                {blockedAisles.includes(selectedNode.aisle_num) ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Unblock Aisle A{String(selectedNode.aisle_num).padStart(2, "0")}
                  </>
                ) : (
                  <>
                    <Ban className="w-3.5 h-3.5" />
                    Block Aisle A{String(selectedNode.aisle_num).padStart(2, "0")}
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              aria-label="Close bay inspector"
              onClick={() => setSelectedNodeId(null)}
              className="p-1 rounded hover:bg-slate-200 text-slate-500"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
