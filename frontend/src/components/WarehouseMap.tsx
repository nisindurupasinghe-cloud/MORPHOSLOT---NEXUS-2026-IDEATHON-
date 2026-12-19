import React, { useMemo, useRef, useState } from "react";
import { AlertOctagon, ArrowUpRight, Ban, Eye, Layers, MapPin, RefreshCw, ShieldCheck, X } from "lucide-react";
import { EdgeState, NodeState, SlottingMove } from "../types";
import { formatZoneName } from "../utils/managerLabels";

type ColorLayer = "cost" | "pressure" | "load";

interface WarehouseMapProps {
  nodes: NodeState[];
  edges: EdgeState[];
  moves?: SlottingMove[];
  selectedMove: SlottingMove | null;
  blockedAisles: number[];
  loading?: boolean;
  managerMode?: boolean;
  onToggleBlockedAisle?: (aisleNum: number) => void;
  onOpenSimulator?: () => void;
}

function slotIdToBayNode(slotId: string): string {
  // e.g., A05-03-L-G1 -> B_05_03
  const parts = slotId.split("-");
  if (parts.length < 2) return "";
  const aisle = parts[0].replace(/^A/, "");
  const bay = parts[1];
  return `B_${aisle}_${bay}`;
}

const CROSS_AISLE_NAMES: Record<number, string> = {
  0: "Front Cross",
  1: "Mid Cross",
  2: "Rear Cross",
};

type ParsedNodeId =
  | { kind: "dock" }
  | { kind: "bay"; aisle: string; bay: number }
  | { kind: "cross"; aisle: string; crossName: string }
  | { kind: "raw"; raw: string };

function parseNodeId(nodeId: string): ParsedNodeId {
  if (nodeId === "DOCK") return { kind: "dock" };
  const bayMatch = /^B_(\d+)_(\d+)$/.exec(nodeId);
  if (bayMatch) {
    return {
      kind: "bay",
      aisle: `A${bayMatch[1].padStart(2, "0")}`,
      bay: Number(bayMatch[2]),
    };
  }
  const crossMatch = /^[XJ]_(\d+)_(\d+)$/.exec(nodeId);
  if (crossMatch) {
    const idx = Number(crossMatch[2]);
    return {
      kind: "cross",
      aisle: `A${crossMatch[1].padStart(2, "0")}`,
      crossName: CROSS_AISLE_NAMES[idx] ?? `Cross ${idx + 1}`,
    };
  }
  return { kind: "raw", raw: nodeId };
}

function formatManagerNodeLabel(nodeId: string): string {
  const parsed = parseNodeId(nodeId);
  if (parsed.kind === "dock") return "Loading Dock";
  if (parsed.kind === "bay") return `Aisle ${parsed.aisle} · Bay ${parsed.bay}`;
  if (parsed.kind === "cross") return `Aisle ${parsed.aisle} · ${parsed.crossName}`;
  return parsed.raw;
}

function formatManagerEdgeLabel(source: string, target: string): string {
  const u = parseNodeId(source);
  const v = parseNodeId(target);
  const part = (p: ParsedNodeId) =>
    p.kind === "bay" ? `Bay ${p.bay}` : p.kind === "cross" ? p.crossName : "";

  if (
    (u.kind === "bay" || u.kind === "cross") &&
    (v.kind === "bay" || v.kind === "cross") &&
    u.aisle === v.aisle
  ) {
    return `Aisle ${u.aisle} · ${part(u)} ↔ ${part(v)}`;
  }
  if (u.kind === "cross" && v.kind === "cross" && u.crossName === v.crossName) {
    return `${u.crossName} · ${u.aisle} ↔ ${v.aisle}`;
  }
  return `${formatManagerNodeLabel(source)} ↔ ${formatManagerNodeLabel(target)}`;
}

const COLOR_STOPS: [number, [number, number, number]][] = [
  [0.0, [153, 246, 228]], // #99F6E4 pale teal (best accessibility / lowest C_l)
  [0.35, [20, 184, 166]], // #14B8A6 muted teal
  [0.7, [100, 116, 139]], // #64748B slate
  [1.0, [184, 107, 82]], // #B86B52 terracotta-ochre (highest cost)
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
  return "rgb(184, 107, 82)";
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
  managerMode = false,
  onToggleBlockedAisle,
  onOpenSimulator,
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
  const effectiveLayer: ColorLayer = managerMode ? "cost" : colorLayer;

  const nodeById = useMemo(() => {
    const m = new Map<string, NodeState>();
    for (const n of nodes) m.set(n.node_id, n);
    return m;
  }, [nodes]);

  const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) ?? null : null;

  const metricValue = (n: NodeState): number => {
    if (effectiveLayer === "pressure") return n.pressure;
    if (effectiveLayer === "load") return n.sink_load;
    return n.accessibility_cost;
  };

  const metricRange = useMemo(() => {
    const vals = nodes.filter((n) => n.kind === "bay").map((n) => metricValue(n));
    if (vals.length === 0) return { min: 0, max: 10 };
    return { min: Math.min(...vals), max: Math.max(...vals) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, effectiveLayer]);

  const loadRange = useMemo(() => {
    const vals = nodes.filter((n) => n.kind === "bay").map((n) => n.sink_load);
    if (vals.length === 0) return { min: 0, max: 1 };
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [nodes]);

  const sortedBayCosts = useMemo(() => {
    return nodes
      .filter((n) => n.kind === "bay")
      .map((n) => n.accessibility_cost)
      .sort((a, b) => a - b);
  }, [nodes]);

  const accessPercentile = (cost: number): number => {
    const n = sortedBayCosts.length;
    if (n <= 1) return 0;
    let lt = 0;
    let eq = 0;
    for (let i = 0; i < n; i++) {
      const v = sortedBayCosts[i];
      if (v < cost) lt++;
      else if (v === cost) eq++;
      else break;
    }
    const rank = eq > 0 ? lt + 0.5 * (eq - 1) : lt;
    return Math.max(0, Math.min(1, rank / (n - 1)));
  };

  const accessBucket = (cost: number): string => {
    const p = accessPercentile(cost);
    if (p < 0.25) return "Fastest Access";
    if (p < 0.5) return "Good Access";
    if (p < 0.75) return "Standard";
    return "Slow / Far";
  };

  const trafficBucket = (load: number): string => {
    const span = Math.max(loadRange.max - loadRange.min, 1e-6);
    const t = (load - loadRange.min) / span;
    if (t >= 0.65) return "High";
    if (t >= 0.3) return "Medium";
    return "Low";
  };

  const edgeStatusLabel = (edge: EdgeState): { text: string; colorClass: string } => {
    if (edge.blocked) return { text: "Blocked", colorClass: "text-red-300" };
    const ratio = Math.abs(edge.flux) / Math.max(edge.capacity, 1);
    if (ratio > 0.85) return { text: "Congested", colorClass: "text-amber-300" };
    if (edge.conductivity > 1.25) return { text: "Busy Path", colorClass: "text-teal-300" };
    return { text: "Clear", colorClass: "text-zinc-200" };
  };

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
        label: managerMode
          ? "COLD STORAGE (A01–A04)"
          : "CHILLED ZONE (A01–A04 · Zs LOCKED)",
        start: ch.start,
        width: Math.max(5, ch.end - ch.start),
        fill: "none",
        stroke: "rgba(148, 197, 219, 0.25)",
        textColor: "#93C5FD",
      },
      {
        key: "AMBIENT",
        label: managerMode
          ? "AMBIENT RACKS (A05–A16)"
          : "AMBIENT STANDARD ZONE (A05–A16)",
        start: am.start,
        width: Math.max(5, am.end - am.start),
        fill: "none",
        stroke: "rgba(255, 255, 255, 0.10)",
        textColor: "#A1A1AA",
      },
      {
        key: "HEAVY",
        label: managerMode
          ? "HEAVY RACKS (A17–A20)"
          : "AMBIENT HEAVY ZONE (A17–A20)",
        start: hv.start,
        width: Math.max(5, hv.end - hv.start),
        fill: "none",
        stroke: "rgba(217, 179, 130, 0.24)",
        textColor: "#D6B48A",
      },
    ];
  }, [nodes, managerMode]);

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
    if (managerMode) {
      return interpolateColor(accessPercentile(n.accessibility_cost));
    }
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
      x: Math.min(Math.max(e.clientX - rect.left + 12, 12), rect.width - 248),
      y: Math.min(Math.max(e.clientY - rect.top - 12, 12), rect.height - 96),
      ...payload,
    });
  };

  const layerLabel =
    effectiveLayer === "cost"
      ? "Accessibility C_l(t+1)"
      : effectiveLayer === "pressure"
      ? "Kirchhoff Pressure p_i"
      : "Family Sink Load w_l(t)";

  const layerUnit = effectiveLayer === "load" ? " picks" : "";

  return (
    <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
      {/* Header & Layer Controls */}
      <div className="px-4 py-3 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3 bg-white">
        <div>
          <h3 className="text-sm font-semibold text-zinc-900">
            {managerMode
              ? "Warehouse Floor Map"
              : "Warehouse Floor Map (~8,000 m²)"}
          </h3>
          <p className="text-xs text-zinc-500 mt-0.5">
            {managerMode
              ? "Click any aisle (A01–A20) to mark blocked · click a move row to trace"
              : "Click bays to inspect · click A01–A20 headers to block aisles"}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layer Segmented Control (hidden in Manager View) */}
          {!managerMode && (
            <div
              role="group"
              aria-label="Node color layer"
              className="inline-flex items-center rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium"
            >
              {(
                [
                  { id: "cost", label: "Cost" },
                  { id: "pressure", label: "Pressure" },
                  { id: "load", label: "Load" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setColorLayer(opt.id)}
                  className={`px-2.5 py-1 rounded-[5px] transition-colors ${
                    colorLayer === opt.id
                      ? "bg-zinc-900 text-white shadow-sm"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowAllMoves((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border transition-colors ${
              showAllMoves
                ? "bg-zinc-900 text-white border-zinc-900"
                : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            All Moves ({moves.filter((m) => m.approved).length})
          </button>

          {onOpenSimulator && (
            <button
              type="button"
              onClick={onOpenSimulator}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border border-teal-700/30 bg-teal-50/70 text-teal-800 hover:bg-teal-100/70 transition-colors"
            >
              2.5D Simulator
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Active Blocked Aisle Pills (if any) */}
      {blockedAisles.length > 0 && (
        <div className="px-4 py-2 bg-red-50/70 border-b border-red-200/80 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-red-800">
            <AlertOctagon className="w-3.5 h-3.5" />
            {managerMode
              ? "Blocked Aisles (click to reopen):"
              : "Simulated Blocked Aisles:"}
          </span>
          {blockedAisles.map((aNum) => (
            <button
              key={aNum}
              type="button"
              onClick={() => onToggleBlockedAisle?.(aNum)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-red-300 text-red-800 font-mono text-[11px] font-semibold hover:bg-red-50"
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
        className="relative bg-[#12151B] overflow-x-auto telemetry-scroll"
        onMouseLeave={() => setHoverInfo(null)}
      >
        {loading && (
          <div className="absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-900/95 border border-zinc-700 text-[11px] font-medium text-zinc-200">
            <RefreshCw className="w-3 h-3 animate-spin text-teal-400" />
            {managerMode ? "Updating Floor Plan…" : "Solving Kirchhoff Field…"}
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
                stroke="rgba(255, 255, 255, 0.045)"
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#FFFFFF" />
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
              <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(228, 228, 231, 0.7)" />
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
                strokeDasharray="4 4"
                strokeWidth={1}
                rx={2}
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
                  fill={isBlocked ? "rgba(224, 82, 82, 0.22)" : "rgba(255, 255, 255, 0.04)"}
                  stroke={isBlocked ? "#E05252" : "rgba(255, 255, 255, 0.14)"}
                  strokeWidth={0.9}
                />
                <text
                  x={sx(x)}
                  y={sy(80) - 7.5}
                  textAnchor="middle"
                  fill={isBlocked ? "#FCA5A5" : "#A1A1AA"}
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
              ? "#E05252"
              : loadRatio > 0.85
              ? "#D97706"
              : dNorm > 1.25
              ? "#2DD4BF"
              : "#3F4756";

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
                    stroke="rgba(228, 228, 231, 0.42)"
                    strokeWidth={1.4}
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
                  stroke="#FFFFFF"
                  strokeWidth={2.4}
                  strokeDasharray="6 3"
                  markerEnd="url(#move-arrow)"
                />
                {/* Origin & Destination Labels */}
                <g
                  transform={`translate(${sx(nodeById.get(highlightFromBay)!.x_m)}, ${
                    sy(nodeById.get(highlightFromBay)!.y_m) - 12
                  })`}
                >
                  <rect x={-18} y={-10} width={36} height={13} rx={3} fill="#181C24" stroke="#A1A1AA" />
                  <text
                    textAnchor="middle"
                    y={-1}
                    fill="#E4E4E7"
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
                  <rect x={-14} y={-10} width={28} height={13} rx={3} fill="#0F766E" stroke="#5EEAD4" />
                  <text
                    textAnchor="middle"
                    y={-1}
                    fill="#FFFFFF"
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
                stroke="#FFFFFF"
                strokeWidth={2}
                strokeDasharray="3 2"
              />
              <g
                transform={`translate(${sx(nodeById.get(highlightFromBay)!.x_m)}, ${
                  sy(nodeById.get(highlightFromBay)!.y_m) - 16
                })`}
              >
                <rect x={-34} y={-10} width={68} height={13} rx={3} fill="#0F766E" stroke="#5EEAD4" />
                <text
                  textAnchor="middle"
                  y={-1}
                  fill="#FFFFFF"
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
                    x={sx(n.x_m) - (managerMode ? 44 : 34)}
                    y={sy(n.y_m) - 10}
                    width={managerMode ? 88 : 68}
                    height={20}
                    rx={4}
                    fill="#181C24"
                    stroke="#2DD4BF"
                    strokeWidth={1.4}
                  />
                  <text
                    x={sx(n.x_m)}
                    y={sy(n.y_m) + 3.5}
                    textAnchor="middle"
                    fill="#F4F4F5"
                    className="text-[9px] font-mono font-bold"
                  >
                    {managerMode ? "LOADING DOCK" : "DOCK (p=0)"}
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
                    ? "#FFFFFF"
                    : isFrom
                    ? "#D4D4D8"
                    : isSel
                    ? "#FFFFFF"
                    : "#12151B"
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
            className="pointer-events-none absolute z-30 w-60 rounded-md bg-zinc-950/95 border border-zinc-700 px-3 py-2 text-[11px] text-zinc-200 shadow-lg tabular-nums"
          >
            {hoverInfo.node ? (
              managerMode ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      {formatManagerNodeLabel(hoverInfo.node.node_id)}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-teal-300 text-[9px] font-semibold">
                      {formatZoneName(hoverInfo.node.zone_type)}
                    </span>
                  </div>
                  {hoverInfo.node.kind === "bay" && (
                    <>
                      <div className="flex justify-between text-zinc-400">
                        <span>Pick Access:</span>
                        <span className="font-semibold text-white">
                          {accessBucket(hoverInfo.node.accessibility_cost)}
                        </span>
                      </div>
                      <div className="flex justify-between text-zinc-400">
                        <span>Pick Traffic:</span>
                        <span className="font-semibold text-white">
                          {trafficBucket(hoverInfo.node.sink_load)}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-white">
                      {hoverInfo.node.node_id}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-teal-300 text-[9px] font-semibold">
                      {hoverInfo.node.zone_type}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Accessibility C_l:</span>
                    <span className="font-mono text-white font-semibold">
                      {hoverInfo.node.accessibility_cost.toFixed(3)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Pressure p_i:</span>
                    <span className="font-mono text-white">
                      {hoverInfo.node.pressure.toFixed(3)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Family Sink w_l:</span>
                    <span className="font-mono text-white">
                      {hoverInfo.node.sink_load.toFixed(2)}
                    </span>
                  </div>
                </div>
              )
            ) : hoverInfo.edge ? (
              managerMode ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">
                      Aisle Segment
                    </span>
                    {(() => {
                      const st = edgeStatusLabel(hoverInfo.edge);
                      return (
                        <span className={`text-[10px] font-bold ${st.colorClass}`}>
                          {st.text}
                        </span>
                      );
                    })()}
                  </div>
                  <div className="text-[10.5px] text-zinc-300">
                    {formatManagerEdgeLabel(hoverInfo.edge.source, hoverInfo.edge.target)}
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-white">
                      {hoverInfo.edge.source} ↔ {hoverInfo.edge.target}
                    </span>
                    {hoverInfo.edge.blocked && (
                      <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[9px] font-bold">
                        BLOCKED
                      </span>
                    )}
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Conductivity D_ij:</span>
                    <span className="font-mono text-teal-300 font-semibold">
                      {hoverInfo.edge.conductivity.toFixed(3)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Flux |Q_ij| / Cap:</span>
                    <span className="font-mono text-white">
                      {Math.abs(hoverInfo.edge.flux).toFixed(1)} / {hoverInfo.edge.capacity.toFixed(0)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Resistance R_ij:</span>
                    <span className="font-mono text-white">
                      {hoverInfo.edge.resistance.toFixed(3)}
                    </span>
                  </div>
                </div>
              )
            ) : null}
          </div>
        )}
      </div>

      {/* Calibrated Colorbar + Complete Edge Legend */}
      <div className="px-4 py-2.5 bg-[#171B23] text-zinc-300 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-[11px]">
        <div className="flex items-center gap-2.5 tabular-nums">
          <span className="inline-flex items-center gap-1 font-medium text-zinc-200">
            <Layers className="w-3.5 h-3.5 text-teal-400" />
            {managerMode ? "Pick Access:" : `${layerLabel}:`}
          </span>
          <span className={managerMode ? "text-teal-300 font-medium" : "font-mono text-teal-300"}>
            {managerMode
              ? "Fastest Access"
              : `${metricRange.min.toFixed(2)}${layerUnit}`}
          </span>
          <div
            className="w-28 h-2 rounded-full border border-white/15"
            style={{
              background:
                "linear-gradient(90deg, #99F6E4 0%, #14B8A6 35%, #64748B 70%, #B86B52 100%)",
            }}
          />
          <span className={managerMode ? "text-zinc-300 font-medium" : "font-mono text-zinc-300"}>
            {managerMode
              ? "Slow / Far"
              : `${metricRange.max.toFixed(2)}${layerUnit}`}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-teal-400 inline-block" />
            {managerMode ? (
              "Busy Path"
            ) : (
              <>
                High D<sub>ij</sub> (&gt;1.25)
              </>
            )}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-amber-600 inline-block" />
            {managerMode ? "Congested" : "Load >85% Cap"}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-b-2 border-dashed border-red-500 inline-block" />
            Blocked Aisle
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-b-2 border-dashed border-white inline-block" />
            Selected Move
          </span>
          {!managerMode && (
            <span className="font-mono text-[10px] text-zinc-500">
              {nodes.length}n · {edges.length}e
            </span>
          )}
        </div>
      </div>

      {/* Live Bay Inspector Bar */}
      {selectedNode && (
        <div className="px-4 py-3 bg-zinc-50 border-t border-zinc-200 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-4">
            <span
              className={`inline-flex items-center gap-1.5 ${
                managerMode
                  ? "font-semibold text-zinc-900"
                  : "font-mono font-bold text-zinc-900"
              }`}
            >
              <MapPin className="w-3.5 h-3.5 text-teal-700" />
              {managerMode
                ? formatManagerNodeLabel(selectedNode.node_id)
                : selectedNode.node_id}
            </span>
            <span className="px-2 py-0.5 rounded bg-zinc-200 text-zinc-800 font-semibold text-[11px]">
              {managerMode
                ? formatZoneName(selectedNode.zone_type)
                : selectedNode.zone_type}
            </span>
            <span className="text-zinc-600">
              {managerMode ? "Position:" : "Coord:"}{" "}
              <strong className="font-mono text-zinc-900">
                ({selectedNode.x_m}m, {selectedNode.y_m}m)
              </strong>
            </span>
            {!managerMode && (
              <>
                <span className="text-zinc-600">
                  C<sub>l</sub>(t+1):{" "}
                  <strong className="font-mono text-zinc-900">
                    {selectedNode.accessibility_cost.toFixed(3)}
                  </strong>
                </span>
                <span className="text-zinc-600">
                  Pressure p<sub>i</sub>:{" "}
                  <strong className="font-mono text-zinc-900">
                    {selectedNode.pressure.toFixed(3)}
                  </strong>
                </span>
                <span className="text-zinc-600">
                  Sink w<sub>l</sub>(t):{" "}
                  <strong className="font-mono text-zinc-900">
                    {selectedNode.sink_load.toFixed(2)}
                  </strong>
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selectedNode.aisle_num && onToggleBlockedAisle && (
              <button
                type="button"
                onClick={() => onToggleBlockedAisle(selectedNode.aisle_num!)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md font-semibold border transition-colors ${
                  blockedAisles.includes(selectedNode.aisle_num)
                    ? "bg-teal-50 text-teal-800 border-teal-300 hover:bg-teal-100"
                    : "bg-red-50 text-red-800 border-red-300 hover:bg-red-100"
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
              className="p-1 rounded hover:bg-zinc-200 text-zinc-500"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
