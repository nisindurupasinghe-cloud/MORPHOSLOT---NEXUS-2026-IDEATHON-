import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertOctagon,
  Box,
  ChevronLeft,
  ChevronRight,
  Compass,
  Layers,
  MapPin,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Truck,
  X,
} from "lucide-react";
import {
  SlottingMove,
  TimelineFrame,
  TimelineLayoutEdge,
  TimelineLayoutNode,
  TimelineSimParams,
  TimelineSimResponse,
} from "../types";

interface FloorSimulatorTabProps {
  timeline: TimelineSimResponse | null;
  params: TimelineSimParams;
  loading: boolean;
  error: string | null;
  onParamsChange: (next: TimelineSimParams) => void;
  onRunTimeline: (override?: TimelineSimParams) => Promise<void>;
}

type SimMode = "timelapse" | "race";
type FloorView = "2d" | "25d";
type Layer2D = "cost" | "conductivity" | "load";
type InspectorTab = "rack" | "moves";

const PICKER_SPEED_MPS = 1.4;

const PAD_X = 52;
const PAD_TOP = 38;
const PAD_BOTTOM = 36;
const SCALE_X = 8.4;
const SCALE_Y = 4.9;
const SVG_W = 100 * SCALE_X + PAD_X * 2;
const SVG_H = 80 * SCALE_Y + PAD_TOP + PAD_BOTTOM;
const sx = (x: number) => PAD_X + x * SCALE_X;
const sy = (y: number) => PAD_TOP + (80 - y) * SCALE_Y;

const PERCEPTUAL_STOPS: [number, [number, number, number]][] = [
  [0.0, [153, 246, 228]],
  [0.35, [20, 184, 166]],
  [0.7, [100, 116, 139]],
  [1.0, [184, 107, 82]],
];

function interpolateRamp(tRaw: number): string {
  const t = Math.max(0, Math.min(1, tRaw));
  for (let i = 0; i < PERCEPTUAL_STOPS.length - 1; i++) {
    const [t0, c0] = PERCEPTUAL_STOPS[i];
    const [t1, c1] = PERCEPTUAL_STOPS[i + 1];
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

function slotIdToBayNode(slotId: string): string {
  const parts = slotId.split("-");
  if (parts.length < 2) return "";
  return `B_${parts[0].replace(/^A/, "")}_${parts[1]}`;
}

function slotIdToLevel(slotId: string): "G" | "M" | "H" | "" {
  const parts = slotId.split("-");
  if (parts.length < 4) return "";
  const ch = parts[3].charAt(0);
  if (ch === "G" || ch === "M" || ch === "H") return ch;
  return "";
}

function orthogonalAisleWaypoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): [number, number][] {
  if (Math.abs(x1 - x2) < 0.5) {
    return [
      [x1, y1],
      [x2, y2],
    ];
  }
  const crossYs = [0, 40, 80];
  let bestCy = 0;
  let bestDist = Infinity;
  for (const cy of crossYs) {
    const d = Math.abs(y1 - cy) + Math.abs(y2 - cy);
    if (d < bestDist) {
      bestDist = d;
      bestCy = cy;
    }
  }
  return [
    [x1, y1],
    [x1, bestCy],
    [x2, bestCy],
    [x2, y2],
  ];
}

function samplePolylineAt(
  waypoints: [number, number][],
  progressRaw: number
): { x: number; y: number; completed: [number, number][] } {
  if (waypoints.length === 0) return { x: 50, y: 0, completed: [] };
  if (waypoints.length === 1) {
    return { x: waypoints[0][0], y: waypoints[0][1], completed: [waypoints[0]] };
  }
  const p = Math.max(0, Math.min(1, progressRaw));
  const segLens: number[] = [];
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const l = Math.hypot(
      waypoints[i][0] - waypoints[i - 1][0],
      waypoints[i][1] - waypoints[i - 1][1]
    );
    segLens.push(l);
    total += l;
  }
  if (total < 1e-6) {
    return { x: waypoints[0][0], y: waypoints[0][1], completed: [waypoints[0]] };
  }
  const targetDist = p * total;
  let acc = 0;
  const completed: [number, number][] = [waypoints[0]];
  for (let i = 0; i < segLens.length; i++) {
    const seg = segLens[i];
    if (acc + seg >= targetDist) {
      const f = seg > 1e-6 ? (targetDist - acc) / seg : 0;
      const x = waypoints[i][0] + f * (waypoints[i + 1][0] - waypoints[i][0]);
      const y = waypoints[i][1] + f * (waypoints[i + 1][1] - waypoints[i][1]);
      completed.push([x, y]);
      return { x, y, completed };
    }
    acc += seg;
    completed.push(waypoints[i + 1]);
  }
  const last = waypoints[waypoints.length - 1];
  return { x: last[0], y: last[1], completed: waypoints };
}

function isoProject(x: number, y: number, z = 0): [number, number] {
  const u = x - 50;
  const v = y - 40;
  const ix = 480 + u * 5.2 + v * 3.05;
  const iy = 296 - v * 2.75 + u * 1.3 - z;
  return [ix, iy];
}

function isoBoxFaces(
  cx: number,
  cy: number,
  hw: number,
  hd: number,
  z0: number,
  z1: number
): { top: string; left: string; right: string } {
  const tA = isoProject(cx - hw, cy + hd, z1);
  const tB = isoProject(cx + hw, cy + hd, z1);
  const tC = isoProject(cx + hw, cy - hd, z1);
  const tD = isoProject(cx - hw, cy - hd, z1);

  const bA = isoProject(cx - hw, cy + hd, z0);
  const bC = isoProject(cx + hw, cy - hd, z0);
  const bD = isoProject(cx - hw, cy - hd, z0);

  const pts = (arr: [number, number][]) =>
    arr.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" ");

  return {
    top: pts([tA, tB, tC, tD]),
    left: pts([tA, tD, bD, bA]),
    right: pts([tD, tC, bC, bD]),
  };
}

function tierColor(
  hot: number,
  maxHot: number,
  zoneType: string | null,
  isSelected: boolean
): { top: string; left: string; right: string; stroke: string } {
  const norm = Math.max(0, Math.min(1, hot / Math.max(maxHot, 1)));
  if (isSelected) {
    return {
      top: "#5EEAD4",
      left: "#0F766E",
      right: "#115E59",
      stroke: "#FFFFFF",
    };
  }
  if (norm > 0.35) {
    const f = Math.min(1, (norm - 0.35) / 0.65);
    const l = Math.round(42 + f * 30);
    return {
      top: `hsl(173, 55%, ${Math.min(58, l + 10)}%)`,
      left: `hsl(173, 52%, ${l}%)`,
      right: `hsl(173, 52%, ${Math.max(20, l - 10)}%)`,
      stroke: "rgba(255,255,255,0.18)",
    };
  }
  if (zoneType === "CHILLED") {
    return {
      top: "#3A4E5C",
      left: "#293844",
      right: "#1E2A34",
      stroke: "rgba(148, 197, 219, 0.22)",
    };
  }
  if (zoneType === "AMBIENT_HEAVY") {
    return {
      top: "#4B453C",
      left: "#38332C",
      right: "#2A2621",
      stroke: "rgba(217, 179, 130, 0.2)",
    };
  }
  return {
    top: "#3B424E",
    left: "#2B313B",
    right: "#20252D",
    stroke: "rgba(255,255,255,0.12)",
  };
}

/* ============================================================================
   ZERO-RERENDER ANIMATED FORKLIFT MARKER
   ============================================================================ */
interface AnimatedForkliftMarkerProps {
  approvedMoves: SlottingMove[];
  focusedMoveSeq: number | null;
  nodeById: Map<string, TimelineLayoutNode>;
  isIso: boolean;
}

const AnimatedForkliftMarker: React.FC<AnimatedForkliftMarkerProps> = React.memo(
  ({ approvedMoves, focusedMoveSeq, nodeById, isIso }) => {
    const groupRef = useRef<SVGGElement | null>(null);
    const labelRef = useRef<SVGTextElement | null>(null);

    const preparedMoves = useMemo(() => {
      const list =
        focusedMoveSeq !== null
          ? approvedMoves.filter((m) => m.move_seq === focusedMoveSeq)
          : approvedMoves;
      const source = list.length > 0 ? list : approvedMoves;
      return source
        .map((m) => {
          const fn = nodeById.get(slotIdToBayNode(m.from_slot_id));
          const tn = nodeById.get(slotIdToBayNode(m.to_slot_id));
          if (!fn || !tn) return null;
          return {
            skuId: m.sku_id,
            waypoints: orthogonalAisleWaypoints(fn.x_m, fn.y_m, tn.x_m, tn.y_m),
          };
        })
        .filter((x): x is { skuId: string; waypoints: [number, number][] } => x !== null);
    }, [approvedMoves, focusedMoveSeq, nodeById]);

    useEffect(() => {
      if (preparedMoves.length === 0) return;
      let raf = 0;
      let phase = 0;
      let last = performance.now();

      const updateDom = (p: number) => {
        const len = preparedMoves.length;
        if (len === 0) return;
        const pNorm = Number.isFinite(p) ? ((p % 1) + 1) % 1 : 0;
        const idx = Math.min(len - 1, Math.max(0, Math.floor(pNorm * len)));
        const localP = (pNorm * len) % 1;
        const item = preparedMoves[idx];
        if (!item) return;
        const pos = samplePolylineAt(item.waypoints, localP);
        const [px, py] = isIso ? isoProject(pos.x, pos.y, 4) : [sx(pos.x), sy(pos.y)];
        if (groupRef.current) {
          groupRef.current.setAttribute(
            "transform",
            `translate(${px.toFixed(1)}, ${py.toFixed(1)})`
          );
        }
        if (labelRef.current && labelRef.current.textContent !== item.skuId) {
          labelRef.current.textContent = item.skuId;
        }
      };

      updateDom(0);

      const tick = (now: number) => {
        const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
        last = now;
        phase = (phase + dt * 0.22) % 1;
        updateDom(phase);
        raf = requestAnimationFrame(tick);
      };

      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }, [preparedMoves, isIso]);

    if (preparedMoves.length === 0) return null;

    return (
      <g ref={groupRef} pointerEvents="none">
        <circle r={isIso ? 7 : 8} fill="rgba(217, 119, 6, 0.24)" />
        {isIso ? (
          <circle r={3.8} fill="#D97706" stroke="#FFFFFF" strokeWidth={1.1} />
        ) : (
          <rect
            x={-5}
            y={-4}
            width={10}
            height={8}
            rx={1.5}
            fill="#D97706"
            stroke="#FFFFFF"
            strokeWidth={1.1}
          />
        )}
        <text
          ref={labelRef}
          y={-9}
          textAnchor="middle"
          fill="#FDE68A"
          className="text-[7.5px] font-mono font-bold"
        >
          {preparedMoves[0].skuId}
        </text>
      </g>
    );
  }
);

/* ============================================================================
   MEMOIZED 2D BLUEPRINT LAYER (PRECOMPUTED EDGE GEOMETRY)
   ============================================================================ */
interface BlueprintFloorLayerProps {
  nodes: TimelineLayoutNode[];
  edges: TimelineLayoutEdge[];
  nodeById: Map<string, TimelineLayoutNode>;
  bayIndex: Map<string, number>;
  currentFrame: TimelineFrame;
  layer2D: Layer2D;
  metricRange: { min: number; max: number; maxHot: number };
  blockedAisles: number[];
  selectedBayId: string;
  animateMoves: boolean;
  approvedMoves: SlottingMove[];
  focusedMoveSeq: number | null;
  onToggleAisleBlock: (aisleNum: number) => void;
  onSelectBay: (bayId: string) => void;
  onHoverBay: (bayId: string | null, ev?: React.MouseEvent<SVGElement>) => void;
}

const BlueprintFloorLayer: React.FC<BlueprintFloorLayerProps> = React.memo(
  ({
    nodes,
    edges,
    nodeById,
    bayIndex,
    currentFrame,
    layer2D,
    metricRange,
    blockedAisles,
    selectedBayId,
    animateMoves,
    approvedMoves,
    focusedMoveSeq,
    onToggleAisleBlock,
    onSelectBay,
    onHoverBay,
  }) => {
    const precomputedEdges = useMemo(
      () =>
        edges.map((e, idx) => {
          const u = nodeById.get(e.source);
          const v = nodeById.get(e.target);
          if (!u || !v) return null;
          return {
            idx,
            x1: sx(u.x_m),
            y1: sy(u.y_m),
            x2: sx(v.x_m),
            y2: sy(v.y_m),
            capacity: Math.max(e.capacity, 1),
            blocked: e.blocked,
          };
        }),
      [edges, nodeById]
    );

    return (
      <svg
        viewBox={`0 0 ${SVG_W} ${SVG_H}`}
        className="w-full min-w-[720px] h-auto select-none block"
      >
        <defs>
          <pattern
            id="simCadGrid"
            width={SCALE_X * 5}
            height={SCALE_Y * 5}
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M ${SCALE_X * 5} 0 L 0 0 0 ${SCALE_Y * 5}`}
              fill="none"
              stroke="rgba(255,255,255,0.045)"
              strokeWidth="0.8"
            />
          </pattern>
          <marker
            id="sim-move-arrow"
            viewBox="0 0 10 10"
            refX="8"
            refY="5"
            markerWidth="5"
            markerHeight="5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#E4E4E7" />
          </marker>
        </defs>

        <rect x={0} y={0} width={SVG_W} height={SVG_H} fill="url(#simCadGrid)" />

        {[
          {
            label: "CHILLED ZONE (A01–A04 · Zs LOCKED)",
            x0: 0,
            w: 20,
            stroke: "rgba(148, 197, 219, 0.25)",
            text: "#93C5FD",
          },
          {
            label: "AMBIENT STANDARD (A05–A16)",
            x0: 20,
            w: 60,
            stroke: "rgba(255, 255, 255, 0.10)",
            text: "#A1A1AA",
          },
          {
            label: "AMBIENT HEAVY (A17–A20)",
            x0: 80,
            w: 20,
            stroke: "rgba(217, 179, 130, 0.24)",
            text: "#D6B48A",
          },
        ].map((z) => (
          <g key={z.label}>
            <rect
              x={sx(z.x0)}
              y={sy(80)}
              width={z.w * SCALE_X}
              height={80 * SCALE_Y}
              fill="none"
              stroke={z.stroke}
              strokeDasharray="4 4"
              strokeWidth={1}
              rx={2}
            />
            <text
              x={sx(z.x0 + z.w / 2)}
              y={sy(80) - 22}
              textAnchor="middle"
              fill={z.text}
              className="text-[9.5px] font-medium tracking-wider"
            >
              {z.label}
            </text>
          </g>
        ))}

        {Array.from({ length: 20 }, (_, i) => {
          const aNum = i + 1;
          const x = 5.0 * (i + 0.5);
          const isBlk = blockedAisles.includes(aNum);
          return (
            <g
              key={aNum}
              className="cursor-pointer"
              onClick={() => onToggleAisleBlock(aNum)}
            >
              <rect
                x={sx(x) - 13}
                y={sy(80) - 15}
                width={26}
                height={13}
                rx={2}
                fill={isBlk ? "rgba(224, 82, 82, 0.2)" : "rgba(255,255,255,0.04)"}
                stroke={isBlk ? "#E05252" : "rgba(255,255,255,0.14)"}
                strokeWidth={0.8}
              />
              <text
                x={sx(x)}
                y={sy(80) - 6}
                textAnchor="middle"
                fill={isBlk ? "#FCA5A5" : "#A1A1AA"}
                className="text-[8px] font-mono font-semibold"
              >
                A{String(aNum).padStart(2, "0")}
              </text>
            </g>
          );
        })}

        {precomputedEdges.map((pe) => {
          if (!pe) return null;
          const cond = currentFrame.edge_conductivities[pe.idx] ?? 1.0;
          const flux = Math.abs(currentFrame.edge_fluxes[pe.idx] ?? 0);
          const dNorm = Math.max(0.15, Math.min(2.5, cond));
          const loadRatio = flux / pe.capacity;
          const strokeW = pe.blocked ? 2.0 : 0.9 + dNorm * 2.0;
          const strokeColor = pe.blocked
            ? "#E05252"
            : loadRatio > 0.85
            ? "#D97706"
            : dNorm > 1.25
            ? "#2DD4BF"
            : layer2D === "conductivity" && dNorm > 1.05
            ? "#5EEAD4"
            : "#3F4756";

          return (
            <line
              key={pe.idx}
              x1={pe.x1}
              y1={pe.y1}
              x2={pe.x2}
              y2={pe.y2}
              stroke={strokeColor}
              strokeWidth={strokeW}
              strokeOpacity={pe.blocked ? 0.9 : 0.85}
              strokeDasharray={pe.blocked ? "4 3" : undefined}
              style={{
                transition: "stroke-width 280ms ease, stroke 280ms ease",
              }}
            />
          );
        })}

        {animateMoves &&
          approvedMoves.map((m) => {
            const fn = nodeById.get(slotIdToBayNode(m.from_slot_id));
            const tn = nodeById.get(slotIdToBayNode(m.to_slot_id));
            if (!fn || !tn) return null;
            const isFocused = focusedMoveSeq === m.move_seq;
            if (fn.node_id === tn.node_id) {
              return (
                <circle
                  key={m.move_seq}
                  cx={sx(fn.x_m)}
                  cy={sy(fn.y_m)}
                  r={isFocused ? 9 : 7}
                  fill="none"
                  stroke="#E4E4E7"
                  strokeWidth={isFocused ? 1.8 : 1.1}
                  strokeDasharray="3 2"
                />
              );
            }
            const x1 = sx(fn.x_m);
            const y1 = sy(fn.y_m);
            const x2 = sx(tn.x_m);
            const y2 = sy(tn.y_m);
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2 - 18;
            return (
              <path
                key={m.move_seq}
                d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
                fill="none"
                stroke={isFocused ? "#FFFFFF" : "rgba(228, 228, 231, 0.35)"}
                strokeWidth={isFocused ? 2.2 : 1.1}
                strokeDasharray={isFocused ? undefined : "4 3"}
                markerEnd="url(#sim-move-arrow)"
              />
            );
          })}

        {nodes.map((n) => {
          if (n.kind === "intersection") {
            return (
              <circle
                key={n.node_id}
                cx={sx(n.x_m)}
                cy={sy(n.y_m)}
                r={1.7}
                fill="#52525B"
              />
            );
          }
          if (n.kind === "dock") {
            return (
              <g key={n.node_id}>
                <rect
                  x={sx(n.x_m) - 34}
                  y={sy(n.y_m) - 9}
                  width={68}
                  height={18}
                  rx={3}
                  fill="#181C24"
                  stroke="#2DD4BF"
                  strokeWidth={1.3}
                />
                <text
                  x={sx(n.x_m)}
                  y={sy(n.y_m) + 3}
                  textAnchor="middle"
                  fill="#F4F4F5"
                  className="text-[8.5px] font-mono font-bold"
                >
                  DOCK (p=0)
                </text>
              </g>
            );
          }

          const bIdx = bayIndex.get(n.node_id) ?? 0;
          const val =
            layer2D === "load"
              ? currentFrame.bay_loads[bIdx] ?? 0
              : currentFrame.bay_costs[bIdx] ?? 0;
          const span = Math.max(metricRange.max - metricRange.min, 1e-6);
          const color = interpolateRamp((val - metricRange.min) / span);
          const isSel = selectedBayId === n.node_id;

          return (
            <circle
              key={n.node_id}
              cx={sx(n.x_m)}
              cy={sy(n.y_m)}
              r={isSel ? 6.2 : 4.0}
              fill={color}
              stroke={isSel ? "#FFFFFF" : "#12151B"}
              strokeWidth={isSel ? 2.0 : 1.0}
              className="cursor-pointer"
              style={{ transition: "fill 280ms ease" }}
              onClick={() => onSelectBay(n.node_id)}
              onMouseMove={(ev) => onHoverBay(n.node_id, ev)}
            />
          );
        })}

        {animateMoves && (
          <AnimatedForkliftMarker
            approvedMoves={approvedMoves}
            focusedMoveSeq={focusedMoveSeq}
            nodeById={nodeById}
            isIso={false}
          />
        )}
      </svg>
    );
  }
);

/* ============================================================================
   MEMOIZED 2.5D ISOMETRIC RACK LAYER (PRECOMPUTED RACK + EDGE GEOMETRY)
   ============================================================================ */
interface IsoFloorLayerProps {
  sortedIsoBays: TimelineLayoutNode[];
  edges: TimelineLayoutEdge[];
  nodeById: Map<string, TimelineLayoutNode>;
  bayIndex: Map<string, number>;
  currentFrame: TimelineFrame;
  maxHot: number;
  blockedAisles: number[];
  selectedBayId: string;
  animateMoves: boolean;
  approvedMoves: SlottingMove[];
  focusedMoveSeq: number | null;
  onSelectBay: (bayId: string) => void;
  onHoverBay: (bayId: string | null, ev?: React.MouseEvent<SVGElement>) => void;
}

const IsoFloorLayer: React.FC<IsoFloorLayerProps> = React.memo(
  ({
    sortedIsoBays,
    edges,
    nodeById,
    bayIndex,
    currentFrame,
    maxHot,
    blockedAisles,
    selectedBayId,
    animateMoves,
    approvedMoves,
    focusedMoveSeq,
    onSelectBay,
    onHoverBay,
  }) => {
    const floorGeometry = useMemo(() => {
      const pts = (arr: [number, number][]) =>
        arr.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
      return {
        slab: pts([
          isoProject(0, 0, 0),
          isoProject(100, 0, 0),
          isoProject(100, 80, 0),
          isoProject(0, 80, 0),
        ]),
        chilled: pts([
          isoProject(0, 0, 0),
          isoProject(20, 0, 0),
          isoProject(20, 80, 0),
          isoProject(0, 80, 0),
        ]),
        heavy: pts([
          isoProject(80, 0, 0),
          isoProject(100, 0, 0),
          isoProject(100, 80, 0),
          isoProject(80, 80, 0),
        ]),
        dockPoly: pts([
          isoProject(43, -3.5, 0),
          isoProject(57, -3.5, 0),
          isoProject(57, 0, 0),
          isoProject(43, 0, 0),
        ]),
        dockLabel: isoProject(50, -5.5, 0),
        zoneBadges: [
          {
            label: "CHILLED · A01–A04",
            pt: isoProject(10, 84, 34),
            stroke: "rgba(148, 197, 219, 0.4)",
            text: "#93C5FD",
          },
          {
            label: "AMBIENT STANDARD · A05–A16",
            pt: isoProject(50, 84, 34),
            stroke: "rgba(255, 255, 255, 0.18)",
            text: "#D4D4D8",
          },
          {
            label: "HEAVY · A17–A20",
            pt: isoProject(90, 84, 34),
            stroke: "rgba(217, 179, 130, 0.38)",
            text: "#D6B48A",
          },
        ],
      };
    }, []);

    const precomputedIsoEdges = useMemo(
      () =>
        edges.map((e, idx) => {
          const u = nodeById.get(e.source);
          const v = nodeById.get(e.target);
          if (!u || !v) return null;
          const [x1, y1] = isoProject(u.x_m, u.y_m, 0);
          const [x2, y2] = isoProject(v.x_m, v.y_m, 0);
          return {
            idx,
            x1,
            y1,
            x2,
            y2,
            capacity: Math.max(e.capacity, 1),
            blocked: e.blocked,
          };
        }),
      [edges, nodeById]
    );

    const rackFacesCache = useMemo(() => {
      const hw = 0.98;
      const hd = 1.55;
      return sortedIsoBays.map((n) => {
        const rackX = n.x_m + 0.85;
        return {
          node: n,
          tierFaces: [
            isoBoxFaces(rackX, n.y_m, hw, hd, 0.5, 7.6),
            isoBoxFaces(rackX, n.y_m, hw, hd, 8.6, 15.7),
            isoBoxFaces(rackX, n.y_m, hw, hd, 16.7, 23.8),
          ],
        };
      });
    }, [sortedIsoBays]);

    return (
      <svg
        viewBox="0 0 960 560"
        className="w-full min-w-[740px] h-auto select-none block"
      >
        <polygon
          points={floorGeometry.slab}
          fill="#171B23"
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={1}
        />
        <polygon
          points={floorGeometry.chilled}
          fill="rgba(148, 197, 219, 0.04)"
          stroke="rgba(148, 197, 219, 0.25)"
          strokeDasharray="4 3"
          strokeWidth={0.9}
        />
        <polygon
          points={floorGeometry.heavy}
          fill="rgba(217, 179, 130, 0.035)"
          stroke="rgba(217, 179, 130, 0.22)"
          strokeDasharray="4 3"
          strokeWidth={0.9}
        />

        <polygon
          points={floorGeometry.dockPoly}
          fill="#1F242E"
          stroke="#2DD4BF"
          strokeWidth={1.3}
        />
        <text
          x={floorGeometry.dockLabel[0]}
          y={floorGeometry.dockLabel[1] + 10}
          textAnchor="middle"
          fill="#F4F4F5"
          className="text-[9.5px] font-mono font-bold"
        >
          DISPATCH DOCK (p=0)
        </text>

        {precomputedIsoEdges.map((pe) => {
          if (!pe) return null;
          const cond = currentFrame.edge_conductivities[pe.idx] ?? 1.0;
          const flux = Math.abs(currentFrame.edge_fluxes[pe.idx] ?? 0);
          const dNorm = Math.max(0.15, Math.min(2.5, cond));
          const loadRatio = flux / pe.capacity;
          const strokeW = pe.blocked ? 1.8 : 0.8 + dNorm * 1.5;
          const strokeColor = pe.blocked
            ? "#E05252"
            : loadRatio > 0.85
            ? "#D97706"
            : dNorm > 1.25
            ? "#2DD4BF"
            : "#323946";

          return (
            <line
              key={pe.idx}
              x1={pe.x1}
              y1={pe.y1}
              x2={pe.x2}
              y2={pe.y2}
              stroke={strokeColor}
              strokeWidth={strokeW}
              strokeDasharray={pe.blocked ? "4 3" : undefined}
              style={{
                transition: "stroke-width 280ms ease, stroke 280ms ease",
              }}
            />
          );
        })}

        {rackFacesCache.map(({ node: n, tierFaces }) => {
          const bIdx = bayIndex.get(n.node_id) ?? 0;
          const hotTriple = currentFrame.bay_level_hot[bIdx] ?? [0, 0, 0];
          const isSel = selectedBayId === n.node_id;
          const isBlockedAisle =
            n.aisle_num !== null && blockedAisles.includes(n.aisle_num);

          return (
            <g
              key={n.node_id}
              className="cursor-pointer"
              opacity={isBlockedAisle ? 0.55 : 1}
              onClick={() => onSelectBay(n.node_id)}
              onMouseMove={(ev) => onHoverBay(n.node_id, ev)}
            >
              {tierFaces.map((faces, tIdx) => {
                const col = tierColor(
                  hotTriple[tIdx] ?? 0,
                  maxHot,
                  n.zone_type,
                  isSel
                );
                return (
                  <g key={tIdx}>
                    <polygon
                      points={faces.left}
                      fill={col.left}
                      stroke={col.stroke}
                      strokeWidth={0.55}
                    />
                    <polygon
                      points={faces.right}
                      fill={col.right}
                      stroke={col.stroke}
                      strokeWidth={0.55}
                    />
                    <polygon
                      points={faces.top}
                      fill={col.top}
                      stroke={col.stroke}
                      strokeWidth={0.55}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {floorGeometry.zoneBadges.map((zb) => (
          <g
            key={zb.label}
            transform={`translate(${zb.pt[0].toFixed(1)}, ${zb.pt[1].toFixed(1)})`}
            pointerEvents="none"
          >
            <rect
              x={-72}
              y={-12}
              width={144}
              height={17}
              rx={3}
              fill="rgba(18, 21, 27, 0.9)"
              stroke={zb.stroke}
              strokeWidth={0.9}
            />
            <text
              y={0}
              textAnchor="middle"
              fill={zb.text}
              className="text-[9px] font-mono font-semibold tracking-wide"
            >
              {zb.label}
            </text>
          </g>
        ))}

        {animateMoves &&
          approvedMoves.map((m) => {
            const fn = nodeById.get(slotIdToBayNode(m.from_slot_id));
            const tn = nodeById.get(slotIdToBayNode(m.to_slot_id));
            if (!fn || !tn) return null;
            const isFocused = focusedMoveSeq === m.move_seq;
            const [x1, y1] = isoProject(fn.x_m + 0.85, fn.y_m, 25);
            const [x2, y2] = isoProject(tn.x_m + 0.85, tn.y_m, 25);
            if (fn.node_id === tn.node_id) {
              return (
                <circle
                  key={m.move_seq}
                  cx={x1}
                  cy={y1}
                  r={isFocused ? 8 : 5}
                  fill="none"
                  stroke="#E4E4E7"
                  strokeWidth={isFocused ? 1.8 : 1.0}
                />
              );
            }
            const mx = (x1 + x2) / 2;
            const my = Math.min(y1, y2) - 24;
            return (
              <path
                key={m.move_seq}
                d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
                fill="none"
                stroke={isFocused ? "#FFFFFF" : "rgba(244, 244, 245, 0.35)"}
                strokeWidth={isFocused ? 2.0 : 1.0}
                strokeDasharray={isFocused ? undefined : "3 3"}
              />
            );
          })}

        {animateMoves && (
          <AnimatedForkliftMarker
            approvedMoves={approvedMoves}
            focusedMoveSeq={focusedMoveSeq}
            nodeById={nodeById}
            isIso={true}
          />
        )}
      </svg>
    );
  }
);

/* ============================================================================
   MEMOIZED TRAJECTORY CHART PANEL
   ============================================================================ */
interface TrajectoryChartPanelProps {
  trajectorySeries: {
    night: number;
    static_abc: number;
    coi: number;
    morphoslot: number;
  }[];
  trajectoryDomain: [number, number];
  numNights: number;
  seasonalFlipNight: number;
  currentNight: number;
}

const TrajectoryChartPanel: React.FC<TrajectoryChartPanelProps> = React.memo(
  ({
    trajectorySeries,
    trajectoryDomain,
    numNights,
    seasonalFlipNight,
    currentNight,
  }) => (
    <div className="lg:col-span-7 bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
      <div className="mb-2">
        <h3 className="text-sm font-semibold text-zinc-900">
          Pick Walk Trajectory (Night 1 → {numNights})
        </h3>
        <p className="text-xs text-zinc-500">
          Mean meters/order across the Night {seasonalFlipNight} seasonal shift
        </p>
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={trajectorySeries}
            margin={{ top: 10, right: 16, left: 0, bottom: 16 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#E4E4E7" />
            <XAxis
              dataKey="night"
              tick={{ fontSize: 11, fill: "#71717A" }}
              tickFormatter={(v) => `N${v}`}
            />
            <YAxis
              domain={trajectoryDomain}
              tick={{ fontSize: 11, fill: "#71717A" }}
              unit=" m"
              width={52}
            />
            <Tooltip
              formatter={(val: number) => `${val.toFixed(2)} m`}
              labelFormatter={(l) => `Night ${l}`}
              contentStyle={{
                backgroundColor: "#12151B",
                borderColor: "#27272A",
                borderRadius: "6px",
                fontSize: "11px",
                color: "#F4F4F5",
              }}
            />
            <Legend
              verticalAlign="top"
              align="right"
              height={26}
              wrapperStyle={{ fontSize: 11 }}
            />
            <ReferenceLine
              x={seasonalFlipNight}
              stroke="#B45309"
              strokeDasharray="4 4"
              label={{
                value: "Seasonal Flip",
                position: "insideTopLeft",
                fill: "#B45309",
                fontSize: 10,
              }}
            />
            <ReferenceLine x={currentNight} stroke="#18181B" strokeWidth={1.5} />
            <Line
              type="monotone"
              dataKey="static_abc"
              name="Static ABC"
              stroke="#A1A1AA"
              strokeDasharray="4 3"
              strokeWidth={1.8}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="coi"
              name="Demand COI"
              stroke="#52525B"
              strokeWidth={1.8}
              dot={false}
            />
            <Line
              type="monotone"
              dataKey="morphoslot"
              name="MORPHOSLOT"
              stroke="#0F766E"
              strokeWidth={2.5}
              dot={{ r: 2 }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
);

/* ============================================================================
   MEMOIZED STATIC BACKDROP FOR S-SHAPE PICKER RACE
   ============================================================================ */
const RaceFloorBackdrop: React.FC<{ blockedAisles: number[] }> = React.memo(
  ({ blockedAisles }) => (
    <>
      <rect x={0} y={0} width={SVG_W} height={SVG_H} fill="#12151B" />
      {Array.from({ length: 20 }, (_, i) => {
        const x = 5.0 * (i + 0.5);
        const isBlk = blockedAisles.includes(i + 1);
        return (
          <g key={i}>
            <line
              x1={sx(x)}
              y1={sy(0)}
              x2={sx(x)}
              y2={sy(80)}
              stroke={isBlk ? "rgba(224,82,82,0.5)" : "rgba(255,255,255,0.08)"}
              strokeWidth={isBlk ? 1.8 : 1}
              strokeDasharray={isBlk ? "4 3" : undefined}
            />
            <text
              x={sx(x)}
              y={sy(80) - 8}
              textAnchor="middle"
              fill="#71717A"
              className="text-[7.5px] font-mono"
            >
              {i + 1}
            </text>
          </g>
        );
      })}
      {[0, 40, 80].map((cy) => (
        <line
          key={cy}
          x1={sx(2.5)}
          y1={sy(cy)}
          x2={sx(97.5)}
          y2={sy(cy)}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={1.2}
        />
      ))}
    </>
  )
);

/* ============================================================================
   MAIN FLOOR SIMULATOR TAB
   ============================================================================ */
export const FloorSimulatorTab: React.FC<FloorSimulatorTabProps> = ({
  timeline,
  params,
  loading,
  error,
  onParamsChange,
  onRunTimeline,
}) => {
  const [simMode, setSimMode] = useState<SimMode>("timelapse");
  const [floorView, setFloorView] = useState<FloorView>("25d");
  const [layer2D, setLayer2D] = useState<Layer2D>("cost");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("rack");
  const [optionsOpen, setOptionsOpen] = useState<boolean>(false);

  // Mode 1: Multi-Night Playback State
  const [nightIdx, setNightIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<1 | 2>(1);
  const [animateMoves, setAnimateMoves] = useState<boolean>(true);
  const [selectedBayId, setSelectedBayId] = useState<string>("B_10_01");
  const [focusedMoveSeq, setFocusedMoveSeq] = useState<number | null>(null);
  const [hoverBay, setHoverBay] = useState<{
    bayId: string;
    x: number;
    y: number;
  } | null>(null);

  // Mode 2: S-Shape Picker Race State
  const [selectedOrderIdx, setSelectedOrderIdx] = useState<number>(0);
  const [racePlaying, setRacePlaying] = useState<boolean>(false);
  const [raceTimeSec, setRaceTimeSec] = useState<number>(0);
  const [raceSpeed, setRaceSpeed] = useState<1 | 2 | 4>(2);

  const stageRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!timeline || timeline.frames.length === 0) return;
    setNightIdx(timeline.frames.length - 1);
    setIsPlaying(false);
    setFocusedMoveSeq(null);
    setSelectedOrderIdx(0);
    setRacePlaying(false);
    setRaceTimeSec(0);
  }, [timeline]);

  useEffect(() => {
    if (!isPlaying || !timeline || timeline.frames.length === 0) return;
    const intervalMs = Math.round(900 / playSpeed);
    const id = window.setInterval(() => {
      setNightIdx((prev) => {
        if (prev >= timeline.frames.length - 1) {
          setIsPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isPlaying, playSpeed, timeline]);

  const currentFrame: TimelineFrame | null = useMemo(() => {
    if (!timeline || timeline.frames.length === 0) return null;
    return timeline.frames[Math.min(nightIdx, timeline.frames.length - 1)];
  }, [timeline, nightIdx]);

  const layoutMaps = useMemo(() => {
    if (!timeline) {
      return {
        nodeById: new Map<string, TimelineLayoutNode>(),
        bayIndex: new Map<string, number>(),
        sortedIsoBays: [] as TimelineLayoutNode[],
      };
    }
    const nodeById = new Map<string, TimelineLayoutNode>();
    for (const n of timeline.layout.nodes) nodeById.set(n.node_id, n);
    const bayIndex = new Map<string, number>();
    timeline.layout.bay_node_ids.forEach((id, i) => bayIndex.set(id, i));

    const sortedIsoBays = timeline.layout.nodes
      .filter((n) => n.kind === "bay")
      .slice()
      .sort((a, b) => {
        const [, ay] = isoProject(a.x_m, a.y_m, 0);
        const [, by] = isoProject(b.x_m, b.y_m, 0);
        return ay - by;
      });

    return { nodeById, bayIndex, sortedIsoBays };
  }, [timeline]);

  const bayMetricRange = useMemo(() => {
    if (!currentFrame) return { min: 0, max: 10, maxHot: 10 };
    const arr =
      layer2D === "load" ? currentFrame.bay_loads : currentFrame.bay_costs;
    const min = arr.length ? Math.min(...arr) : 0;
    const max = arr.length ? Math.max(...arr) : 10;
    let maxHot = 1;
    for (const triple of currentFrame.bay_level_hot) {
      for (const v of triple) {
        if (v > maxHot) maxHot = v;
      }
    }
    return { min, max, maxHot };
  }, [currentFrame, layer2D]);

  const approvedMoves = useMemo(
    () => (currentFrame?.moves ?? []).filter((m) => m.approved),
    [currentFrame]
  );

  const trajectorySeries = useMemo(() => {
    if (!timeline) return [];
    return timeline.frames.map((fr) => ({
      night: fr.night_day,
      static_abc: fr.metrics.static_abc_distance_m,
      coi: fr.metrics.coi_distance_m,
      morphoslot: fr.metrics.morphoslot_distance_m,
    }));
  }, [timeline]);

  const trajectoryDomain = useMemo<[number, number]>(() => {
    if (trajectorySeries.length === 0) return [240, 310];
    const all = trajectorySeries.flatMap((d) => [
      d.static_abc,
      d.coi,
      d.morphoslot,
    ]);
    return [Math.floor(Math.min(...all) - 4), Math.ceil(Math.max(...all) + 4)];
  }, [trajectorySeries]);

  const activeOrder = useMemo(() => {
    if (!timeline || timeline.sample_orders.length === 0) return null;
    return timeline.sample_orders[
      Math.min(selectedOrderIdx, timeline.sample_orders.length - 1)
    ];
  }, [timeline, selectedOrderIdx]);

  const raceTotals = useMemo(() => {
    if (!activeOrder) return { staticSec: 1, morphSec: 1, maxSec: 1 };
    const staticSec = activeOrder.static_route.distance_m / PICKER_SPEED_MPS;
    const morphSec = activeOrder.morphoslot_route.distance_m / PICKER_SPEED_MPS;
    return {
      staticSec,
      morphSec,
      maxSec: Math.max(staticSec, morphSec, 1),
    };
  }, [activeOrder]);

  useEffect(() => {
    if (simMode !== "race" || !racePlaying || !activeOrder) return;
    let raf = 0;
    let last = performance.now();
    let accDt = 0;
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      accDt += dt;
      if (accDt >= 0.04) {
        const step = accDt * 16 * raceSpeed;
        accDt = 0;
        setRaceTimeSec((prev) => {
          const next = prev + step;
          if (next >= raceTotals.maxSec) {
            setRacePlaying(false);
            return raceTotals.maxSec;
          }
          return next;
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [simMode, racePlaying, raceSpeed, activeOrder, raceTotals.maxSec]);

  const activeScenarioKey = useMemo(() => {
    if (params.blocked_aisles.includes(10)) return "blocked10";
    if (Math.abs(params.demand_multiplier - 1.3) < 1e-6) return "surge30";
    return "normal";
  }, [params]);

  const applySimPreset = (preset: "normal" | "surge30" | "blocked10") => {
    const next: TimelineSimParams = {
      ...params,
      demand_multiplier: preset === "surge30" ? 1.3 : 1.0,
      blocked_aisles: preset === "blocked10" ? [10] : [],
    };
    onParamsChange(next);
    void onRunTimeline(next);
  };

  const toggleAisleBlock = useCallback(
    (aisleNum: number) => {
      const exists = params.blocked_aisles.includes(aisleNum);
      const nextBlocked = exists
        ? params.blocked_aisles.filter((a) => a !== aisleNum)
        : [...params.blocked_aisles, aisleNum].sort((a, b) => a - b);
      const next = { ...params, blocked_aisles: nextBlocked };
      onParamsChange(next);
      void onRunTimeline(next);
    },
    [params, onParamsChange, onRunTimeline]
  );

  const handleHoverBay = useCallback(
    (bayId: string | null, ev?: React.MouseEvent<SVGElement>) => {
      if (!bayId || !ev) {
        setHoverBay(null);
        return;
      }
      const rect = stageRef.current?.getBoundingClientRect();
      if (!rect) return;
      const x = Math.min(Math.max(ev.clientX - rect.left + 12, 12), rect.width - 210);
      const y = Math.min(Math.max(ev.clientY - rect.top - 12, 12), rect.height - 90);
      setHoverBay((prev) => {
        if (prev && prev.bayId === bayId && Math.abs(prev.x - x) < 6 && Math.abs(prev.y - y) < 6) {
          return prev;
        }
        return { bayId, x, y };
      });
    },
    []
  );

  const selectedBayNode = layoutMaps.nodeById.get(selectedBayId) ?? null;
  const selectedBayIdx = layoutMaps.bayIndex.get(selectedBayId);
  const selectedBayHot =
    currentFrame && selectedBayIdx !== undefined
      ? currentFrame.bay_level_hot[selectedBayIdx]
      : [0, 0, 0];
  const selectedBayOcc =
    currentFrame && selectedBayIdx !== undefined
      ? currentFrame.bay_level_occ[selectedBayIdx]
      : [0, 0, 0];
  const selectedBayInventory = timeline?.bay_inventory_final[selectedBayId];

  const milestones = useMemo(() => {
    if (!timeline) return [];
    const total = timeline.frames.length;
    const flipIdx = Math.max(
      0,
      Math.min(total - 1, timeline.metadata.seasonal_flip_night - 1)
    );
    return [
      { label: "N1 Start", idx: 0 },
      { label: `N${Math.max(1, flipIdx)} Pre-Flip`, idx: Math.max(0, flipIdx - 1) },
      { label: `N${flipIdx + 1} Flip`, idx: flipIdx },
      { label: `N${total} Adapted`, idx: total - 1 },
    ];
  }, [timeline]);

  return (
    <div className="space-y-5 tabular-nums">
      {/* Unified Single-Row Top Control Bar */}
      <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Mode Switch */}
          <div
            role="group"
            aria-label="Simulation mode"
            className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-xs font-semibold"
          >
            <button
              type="button"
              onClick={() => {
                setRacePlaying(false);
                setSimMode("timelapse");
              }}
              className={`px-3 py-1.5 rounded-[5px] inline-flex items-center gap-1.5 transition-colors ${
                simMode === "timelapse"
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Time-Lapse
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setSimMode("race");
              }}
              className={`px-3 py-1.5 rounded-[5px] inline-flex items-center gap-1.5 transition-colors ${
                simMode === "race"
                  ? "bg-zinc-900 text-white shadow-sm"
                  : "text-zinc-600 hover:text-zinc-900"
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              Order Race
            </button>
          </div>

          {/* Right: View + Scenario + Options */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {simMode === "timelapse" && (
              <div
                role="group"
                aria-label="Floor projection"
                className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium"
              >
                <button
                  type="button"
                  onClick={() => setFloorView("2d")}
                  className={`px-2.5 py-1 rounded-[5px] transition-colors ${
                    floorView === "2d"
                      ? "bg-white text-zinc-900 font-semibold shadow-sm"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  2D
                </button>
                <button
                  type="button"
                  onClick={() => setFloorView("25d")}
                  className={`px-2.5 py-1 rounded-[5px] inline-flex items-center gap-1 transition-colors ${
                    floorView === "25d"
                      ? "bg-white text-zinc-900 font-semibold shadow-sm"
                      : "text-zinc-600 hover:text-zinc-900"
                  }`}
                >
                  <Box className="w-3 h-3" />
                  2.5D
                </button>
              </div>
            )}

            <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-1 text-[11px]">
              <span className="text-zinc-500 font-medium">Scenario</span>
              <select
                aria-label="Scenario preset"
                value={activeScenarioKey}
                disabled={loading}
                onChange={(e) =>
                  applySimPreset(e.target.value as "normal" | "surge30" | "blocked10")
                }
                className="bg-transparent font-semibold text-zinc-900 focus:outline-none"
              >
                <option value="normal">Normal</option>
                <option value="surge30">+30% Surge</option>
                <option value="blocked10">Blocked A10</option>
              </select>
            </label>

            <button
              type="button"
              aria-expanded={optionsOpen}
              onClick={() => setOptionsOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border transition-colors ${
                optionsOpen
                  ? "bg-zinc-900 text-white border-zinc-900"
                  : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Options
            </button>
          </div>
        </div>

        {/* Collapsible Scale & Budget Options */}
        {optionsOpen && (
          <div className="pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-1.5 text-[11px]">
                <span className="text-zinc-500 font-medium">SKU Scale</span>
                <select
                  value={params.num_skus}
                  disabled={loading}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    const next = {
                      ...params,
                      num_skus: val,
                      orders_per_night: val >= 2000 ? 240 : 160,
                    };
                    onParamsChange(next);
                    void onRunTimeline(next);
                  }}
                  className="bg-transparent font-mono font-semibold text-zinc-900 focus:outline-none"
                >
                  <option value={1200}>1,200 (Fast)</option>
                  <option value={2000}>2,000</option>
                  <option value={4000}>4,000 (Full)</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-1.5 text-[11px]">
                <span className="text-zinc-500 font-medium">Budget M</span>
                <select
                  value={params.move_budget}
                  disabled={loading}
                  onChange={(e) => {
                    const next = { ...params, move_budget: Number(e.target.value) };
                    onParamsChange(next);
                    void onRunTimeline(next);
                  }}
                  className="bg-transparent font-mono font-semibold text-zinc-900 focus:outline-none"
                >
                  <option value={15}>15 moves/n</option>
                  <option value={25}>25 moves/n</option>
                  <option value={40}>40 moves/n</option>
                </select>
              </label>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void onRunTimeline(params)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-[11px] font-semibold transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              {loading ? "Simulating…" : "Re-run Timeline"}
            </button>
          </div>
        )}
      </section>

      {error && (
        <div className="rounded-lg border border-red-200 bg-white border-l-4 border-l-red-700 px-4 py-3 text-xs text-zinc-800 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void onRunTimeline(params)}
            className="px-2.5 py-1 rounded bg-zinc-900 text-white text-[11px] font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {!timeline && loading && (
        <div className="space-y-4 animate-pulse">
          <div className="h-[460px] rounded-lg bg-[#12151B] border border-zinc-800" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 h-64 rounded-lg bg-white border border-zinc-200" />
            <div className="lg:col-span-5 h-64 rounded-lg bg-white border border-zinc-200" />
          </div>
        </div>
      )}

      {/* =====================================================================
          MODE 1: MULTI-NIGHT WAREHOUSE TIME-LAPSE
         ===================================================================== */}
      {timeline && currentFrame && simMode === "timelapse" && (
        <div className="space-y-5">
          <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
            {/* Viewport Header */}
            <div className="px-4 py-2.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-900">
                  Night {currentFrame.night_day} / {timeline.metadata.num_nights}
                </h2>
                {currentFrame.is_seasonal_flip ? (
                  <span className="px-2 py-0.5 rounded border border-amber-700/40 bg-amber-50 text-amber-800 text-[10px] font-semibold uppercase tracking-wide">
                    Seasonal Flip
                  </span>
                ) : currentFrame.night_day > timeline.metadata.seasonal_flip_night ? (
                  <span className="px-2 py-0.5 rounded border border-teal-700/30 bg-teal-50 text-teal-800 text-[10px] font-medium">
                    Post-Flip Adaptation
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded border border-zinc-200 bg-zinc-50 text-zinc-600 text-[10px] font-medium">
                    Baseline Regime
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {floorView === "2d" && (
                  <div
                    role="group"
                    aria-label="2D metric layer"
                    className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium"
                  >
                    {(
                      [
                        { id: "cost", label: "Cost" },
                        { id: "conductivity", label: "Conductance" },
                        { id: "load", label: "Load" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setLayer2D(opt.id)}
                        className={`px-2 py-1 rounded-[5px] transition-colors ${
                          layer2D === opt.id
                            ? "bg-white text-zinc-900 font-semibold shadow-sm"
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
                  onClick={() => setAnimateMoves((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
                    animateMoves
                      ? "bg-zinc-900 text-white border-zinc-900"
                      : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50"
                  }`}
                >
                  <Truck className="w-3.5 h-3.5" />
                  Animate Moves ({approvedMoves.length})
                </button>
              </div>
            </div>

            {params.blocked_aisles.length > 0 && (
              <div className="px-4 py-1.5 bg-red-50/70 border-b border-red-200/80 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-red-800">
                  <AlertOctagon className="w-3.5 h-3.5" />
                  Blocked Aisles:
                </span>
                {params.blocked_aisles.map((aNum) => (
                  <button
                    key={aNum}
                    type="button"
                    onClick={() => toggleAisleBlock(aNum)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-red-300 text-red-800 font-mono font-semibold hover:bg-red-50"
                  >
                    A{String(aNum).padStart(2, "0")}
                    <X className="w-3 h-3" />
                  </button>
                ))}
              </div>
            )}

            {/* Matte Charcoal CAD Canvas */}
            <div
              ref={stageRef}
              className="relative bg-[#12151B] overflow-x-auto telemetry-scroll"
              onMouseLeave={() => setHoverBay(null)}
            >
              {loading && (
                <div className="absolute top-3 right-3 z-20 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-zinc-900/95 border border-zinc-700 text-[11px] font-medium text-zinc-200">
                  <RefreshCw className="w-3 h-3 animate-spin text-teal-400" />
                  Updating…
                </div>
              )}

              {floorView === "2d" ? (
                <BlueprintFloorLayer
                  nodes={timeline.layout.nodes}
                  edges={timeline.layout.edges}
                  nodeById={layoutMaps.nodeById}
                  bayIndex={layoutMaps.bayIndex}
                  currentFrame={currentFrame}
                  layer2D={layer2D}
                  metricRange={bayMetricRange}
                  blockedAisles={params.blocked_aisles}
                  selectedBayId={selectedBayId}
                  animateMoves={animateMoves}
                  approvedMoves={approvedMoves}
                  focusedMoveSeq={focusedMoveSeq}
                  onToggleAisleBlock={toggleAisleBlock}
                  onSelectBay={setSelectedBayId}
                  onHoverBay={handleHoverBay}
                />
              ) : (
                <IsoFloorLayer
                  sortedIsoBays={layoutMaps.sortedIsoBays}
                  edges={timeline.layout.edges}
                  nodeById={layoutMaps.nodeById}
                  bayIndex={layoutMaps.bayIndex}
                  currentFrame={currentFrame}
                  maxHot={bayMetricRange.maxHot}
                  blockedAisles={params.blocked_aisles}
                  selectedBayId={selectedBayId}
                  animateMoves={animateMoves}
                  approvedMoves={approvedMoves}
                  focusedMoveSeq={focusedMoveSeq}
                  onSelectBay={setSelectedBayId}
                  onHoverBay={handleHoverBay}
                />
              )}

              {hoverBay && (() => {
                const bn = layoutMaps.nodeById.get(hoverBay.bayId);
                const idx = layoutMaps.bayIndex.get(hoverBay.bayId);
                if (!bn || idx === undefined) return null;
                const hot = currentFrame.bay_level_hot[idx] ?? [0, 0, 0];
                return (
                  <div
                    style={{ left: hoverBay.x, top: hoverBay.y }}
                    className="pointer-events-none absolute z-30 w-52 rounded-md bg-zinc-950/95 border border-zinc-700 px-3 py-2 text-[11px] text-zinc-200 shadow-lg"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-mono font-bold text-white">{bn.node_id}</span>
                      <span className="text-[9.5px] font-mono text-zinc-400">
                        {bn.zone_type}
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Access Cost C_l:</span>
                      <span className="font-mono text-teal-300">
                        {currentFrame.bay_costs[idx]?.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Sink Load w_l:</span>
                      <span className="font-mono text-zinc-100">
                        {currentFrame.bay_loads[idx]?.toFixed(1)}
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-400 pt-0.5 border-t border-zinc-800 mt-1">
                      <span>Tier Picks G/M/H:</span>
                      <span className="font-mono text-zinc-100">
                        {hot[0].toFixed(0)} / {hot[1].toFixed(0)} / {hot[2].toFixed(0)}
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Playback Transport + Milestone Quick-Jumps */}
            <div className="px-4 py-3 bg-zinc-50 border-t border-zinc-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (nightIdx >= timeline.frames.length - 1 && !isPlaying) {
                        setNightIdx(0);
                      }
                      setIsPlaying((p) => !p);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        Play Nights
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label="Previous night"
                    disabled={nightIdx <= 0}
                    onClick={() => {
                      setIsPlaying(false);
                      setNightIdx((n) => Math.max(0, n - 1));
                    }}
                    className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next night"
                    disabled={nightIdx >= timeline.frames.length - 1}
                    onClick={() => {
                      setIsPlaying(false);
                      setNightIdx((n) => Math.min(timeline.frames.length - 1, n + 1));
                    }}
                    className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 disabled:opacity-40"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  <div className="inline-flex rounded-md bg-white border border-zinc-200 p-0.5 text-[11px] font-mono">
                    {([1, 2] as const).map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setPlaySpeed(sp)}
                        className={`px-2 py-0.5 rounded-[4px] ${
                          playSpeed === sp
                            ? "bg-zinc-900 text-white font-semibold"
                            : "text-zinc-600 hover:text-zinc-900"
                        }`}
                      >
                        {sp}×
                      </button>
                    ))}
                  </div>
                </div>

                {/* Scrubber */}
                <div className="flex-1 min-w-[180px] max-w-md flex items-center gap-2">
                  <input
                    type="range"
                    aria-label="Night timeline scrubber"
                    min={0}
                    max={timeline.frames.length - 1}
                    value={nightIdx}
                    onChange={(e) => {
                      setIsPlaying(false);
                      setNightIdx(Number(e.target.value));
                    }}
                    className="morpho-slider w-full"
                  />
                </div>

                {/* 3 Crisp Live Metrics */}
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <div>
                    <span className="text-zinc-500">Walk: </span>
                    <strong className="font-mono text-zinc-900">
                      {currentFrame.metrics.morphoslot_distance_m.toFixed(1)} m
                    </strong>{" "}
                    <span className="font-mono text-teal-700 font-semibold">
                      (
                      {(
                        ((currentFrame.metrics.morphoslot_distance_m -
                          currentFrame.metrics.static_abc_distance_m) /
                          Math.max(currentFrame.metrics.static_abc_distance_m, 1)) *
                        100
                      ).toFixed(1)}
                      %)
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500">Moves: </span>
                    <strong className="font-mono text-zinc-900">
                      {currentFrame.metrics.moves_used}/{timeline.metadata.move_budget}
                    </strong>
                  </div>
                  <div>
                    <span className="text-zinc-500">Violations: </span>
                    <strong className="font-mono text-teal-700">
                      {currentFrame.metrics.zone_violations}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Milestone Quick-Jump Pills */}
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-zinc-400 mr-1">Jump to:</span>
                {milestones.map((ms) => (
                  <button
                    key={ms.label}
                    type="button"
                    onClick={() => {
                      setIsPlaying(false);
                      setNightIdx(ms.idx);
                    }}
                    className={`px-2 py-0.5 rounded border font-mono transition-colors ${
                      nightIdx === ms.idx
                        ? "bg-zinc-900 text-white border-zinc-900 font-semibold"
                        : "bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-100"
                    }`}
                  >
                    {ms.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Lower Split: Trajectory Chart + 3-Tier Rack Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <TrajectoryChartPanel
              trajectorySeries={trajectorySeries}
              trajectoryDomain={trajectoryDomain}
              numNights={timeline.metadata.num_nights}
              seasonalFlipNight={timeline.metadata.seasonal_flip_night}
              currentNight={currentFrame.night_day}
            />

            <div className="lg:col-span-5 bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-zinc-200 mb-3">
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-4 h-4 text-teal-700" />
                  <span className="font-mono text-xs font-bold text-zinc-900">
                    {selectedBayId}
                  </span>
                  {selectedBayNode && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200">
                      {selectedBayNode.zone_type}
                    </span>
                  )}
                </div>
                <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setInspectorTab("rack")}
                    className={`px-2 py-0.5 rounded-[4px] ${
                      inspectorTab === "rack"
                        ? "bg-white text-zinc-900 font-semibold shadow-sm"
                        : "text-zinc-600"
                    }`}
                  >
                    Rack Elevation
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorTab("moves")}
                    className={`px-2 py-0.5 rounded-[4px] ${
                      inspectorTab === "moves"
                        ? "bg-white text-zinc-900 font-semibold shadow-sm"
                        : "text-zinc-600"
                    }`}
                  >
                    N{currentFrame.night_day} Moves ({approvedMoves.length})
                  </button>
                </div>
              </div>

              {inspectorTab === "rack" ? (
                <div className="space-y-2.5 flex-1">
                  <p className="text-[11px] text-zinc-500">
                    Click any bay on the floor to inspect its 3 rack tiers (final-night SKU snapshot &amp; Night {currentFrame.night_day} demand).
                  </p>
                  {(
                    [
                      { lvl: "H" as const, title: "Level H · High Reserve", idx: 2 },
                      { lvl: "M" as const, title: "Level M · Mid Reach", idx: 1 },
                      { lvl: "G" as const, title: "Level G · Golden Zone (Ground)", idx: 0 },
                    ] as const
                  ).map((tier) => {
                    const hotVal = selectedBayHot[tier.idx] ?? 0;
                    const occCount = selectedBayOcc[tier.idx] ?? 0;
                    const slots = selectedBayInventory?.[tier.lvl] ?? [];
                    return (
                      <div
                        key={tier.lvl}
                        className={`rounded-md border p-2.5 text-xs ${
                          tier.lvl === "G"
                            ? "border-teal-700/30 bg-teal-50/30"
                            : "border-zinc-200 bg-zinc-50/70"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="font-semibold text-zinc-900 text-[11px]">
                            {tier.title}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-600">
                            {occCount}/6 slots · {hotVal.toFixed(1)} picks
                          </span>
                        </div>
                        {slots.length > 0 ? (
                          <div className="grid grid-cols-2 gap-1.5">
                            {slots.map((s) => (
                              <div
                                key={s.slot_id}
                                className="rounded border border-zinc-200 bg-white px-2 py-1 flex items-center justify-between gap-1 text-[10.5px]"
                              >
                                <span className="font-mono font-semibold text-zinc-800 truncate">
                                  {s.sku_id}
                                </span>
                                <span className="font-mono text-teal-700 font-semibold shrink-0">
                                  {s.eff_picks.toFixed(1)}
                                </span>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="text-[11px] text-zinc-400">
                            No occupied slots recorded
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-y-auto max-h-60 border border-zinc-200 rounded-md telemetry-scroll">
                  <table className="w-full text-[11px] text-left">
                    <thead className="bg-zinc-50 text-zinc-600 sticky top-0 border-b border-zinc-200">
                      <tr>
                        <th className="py-1.5 px-2">SKU</th>
                        <th className="py-1.5 px-2">From → To</th>
                        <th className="py-1.5 px-2 text-right">Gain</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 font-mono">
                      {approvedMoves.map((m) => {
                        const isFoc = focusedMoveSeq === m.move_seq;
                        const lFrom = slotIdToLevel(m.from_slot_id);
                        const lTo = slotIdToLevel(m.to_slot_id);
                        return (
                          <tr
                            key={m.move_seq}
                            onClick={() => {
                              setFocusedMoveSeq(isFoc ? null : m.move_seq);
                              setSelectedBayId(slotIdToBayNode(m.to_slot_id));
                            }}
                            className={`cursor-pointer ${
                              isFoc ? "bg-teal-50/70" : "hover:bg-zinc-50"
                            }`}
                          >
                            <td className="py-1.5 px-2 font-semibold text-zinc-900">
                              {m.sku_id}
                            </td>
                            <td className="py-1.5 px-2 text-zinc-600">
                              {m.from_slot_id} → {m.to_slot_id}
                              {lFrom && lTo && lFrom !== lTo && (
                                <span className="ml-1.5 px-1 py-0.2 rounded bg-zinc-100 text-zinc-700 text-[9.5px]">
                                  {lFrom}→{lTo}
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right text-teal-700 font-semibold">
                              +{m.projected_horizon_saving.toFixed(1)}
                            </td>
                          </tr>
                        );
                      })}
                      {approvedMoves.length === 0 && (
                        <tr>
                          <td colSpan={3} className="py-6 text-center text-zinc-400 font-sans">
                            No relocations needed on Night {currentFrame.night_day}.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODE 2: SYNCHRONIZED BEFORE-VS-AFTER S-SHAPE PICKER RACE
         ===================================================================== */}
      {timeline && simMode === "race" && activeOrder && (
        <div className="space-y-5">
          {/* Clean Order Selector & Comparison Strip */}
          <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Order Dropdown + Prev/Next */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-900">Order</span>
                <button
                  type="button"
                  aria-label="Previous order"
                  disabled={selectedOrderIdx <= 0}
                  onClick={() => {
                    setSelectedOrderIdx((i) => Math.max(0, i - 1));
                    setRacePlaying(false);
                    setRaceTimeSec(0);
                  }}
                  className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <select
                  aria-label="Select sample order"
                  value={selectedOrderIdx}
                  onChange={(e) => {
                    setSelectedOrderIdx(Number(e.target.value));
                    setRacePlaying(false);
                    setRaceTimeSec(0);
                  }}
                  className="border border-zinc-200 bg-zinc-50 rounded-md px-2.5 py-1.5 text-xs font-mono font-semibold text-zinc-900 focus:outline-none"
                >
                  {timeline.sample_orders.map((ord, idx) => (
                    <option key={ord.order_id} value={idx}>
                      {ord.order_id} · {ord.sku_count} SKUs (
                      {ord.distance_saved_m >= 0
                        ? `-${ord.distance_saved_m.toFixed(0)}m`
                        : `+${Math.abs(ord.distance_saved_m).toFixed(0)}m`}
                      )
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  aria-label="Next order"
                  disabled={selectedOrderIdx >= timeline.sample_orders.length - 1}
                  onClick={() => {
                    setSelectedOrderIdx((i) =>
                      Math.min(timeline.sample_orders.length - 1, i + 1)
                    );
                    setRacePlaying(false);
                    setRaceTimeSec(0);
                  }}
                  className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Clean Comparison Summary */}
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <span className="text-zinc-500">
                  Static ABC:{" "}
                  <strong className="font-mono text-zinc-900">
                    {activeOrder.static_route.distance_m.toFixed(1)} m
                  </strong>
                </span>
                <span className="text-zinc-300">→</span>
                <span className="text-zinc-500">
                  MORPHOSLOT:{" "}
                  <strong className="font-mono text-teal-800">
                    {activeOrder.morphoslot_route.distance_m.toFixed(1)} m
                  </strong>
                </span>
                <span className="px-2 py-0.5 rounded bg-teal-50 border border-teal-200 font-mono font-semibold text-teal-800">
                  {activeOrder.distance_saved_m >= 0
                    ? `-${activeOrder.distance_saved_m.toFixed(1)} m (-${activeOrder.distance_saved_pct.toFixed(1)}%)`
                    : `+${Math.abs(activeOrder.distance_saved_m).toFixed(1)} m`}
                </span>
              </div>

              {/* Race Transport Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (raceTimeSec >= raceTotals.maxSec && !racePlaying) {
                      setRaceTimeSec(0);
                    }
                    setRacePlaying((p) => !p);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
                >
                  {racePlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Pause Race
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Play Race
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRacePlaying(false);
                    setRaceTimeSec(0);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 text-xs font-medium"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
                <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-mono">
                  {([1, 2, 4] as const).map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setRaceSpeed(sp)}
                      className={`px-2 py-0.5 rounded-[4px] ${
                        raceSpeed === sp
                          ? "bg-zinc-900 text-white font-semibold"
                          : "text-zinc-600"
                      }`}
                    >
                      {sp}×
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Race Progress Scrubber */}
            <div className="flex items-center gap-3 pt-1">
              <span className="text-[11px] font-mono text-zinc-500 w-20">
                {raceTimeSec.toFixed(0)}s / {raceTotals.maxSec.toFixed(0)}s
              </span>
              <input
                type="range"
                aria-label="Order replay progress"
                min={0}
                max={raceTotals.maxSec}
                step={0.5}
                value={raceTimeSec}
                onChange={(e) => {
                  setRacePlaying(false);
                  setRaceTimeSec(Number(e.target.value));
                }}
                className="morpho-slider flex-1"
              />
              <span className="hidden sm:inline text-[11px] text-zinc-400">
                {PICKER_SPEED_MPS} m/s · Fixed 2-Block S-Shape
              </span>
            </div>
          </section>

          {/* Split-Screen Viewports */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {(
              [
                {
                  title: "Baseline · Static ABC Layout",
                  route: activeOrder.static_route,
                  durationSec: raceTotals.staticSec,
                  accentColor: "#A1A1AA",
                  isMorpho: false,
                },
                {
                  title: "Optimized · MORPHOSLOT Layout",
                  route: activeOrder.morphoslot_route,
                  durationSec: raceTotals.morphSec,
                  accentColor: "#2DD4BF",
                  isMorpho: true,
                },
              ] as const
            ).map((pane) => {
              const progress = Math.min(1, raceTimeSec / Math.max(pane.durationSec, 0.1));
              const walkedM = progress * pane.route.distance_m;
              const finished = progress >= 0.999;
              const picker = samplePolylineAt(pane.route.waypoints, progress);
              const collectedCount = pane.route.stops.filter(
                (st) => st.cum_dist_ratio <= progress + 1e-4
              ).length;

              return (
                <div
                  key={pane.title}
                  className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden"
                >
                  <div className="px-4 py-2.5 border-b border-zinc-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          pane.isMorpho ? "bg-teal-700" : "bg-zinc-400"
                        }`}
                      />
                      <span className="text-xs font-semibold text-zinc-900">
                        {pane.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs font-mono">
                      <span className="text-zinc-600">
                        {collectedCount}/{pane.route.stops.length} picks
                      </span>
                      <span
                        className={`font-bold ${
                          pane.isMorpho ? "text-teal-700" : "text-zinc-900"
                        }`}
                      >
                        {walkedM.toFixed(1)} / {pane.route.distance_m.toFixed(1)} m
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          finished
                            ? pane.isMorpho
                              ? "bg-teal-50 text-teal-800 border border-teal-200"
                              : "bg-zinc-100 text-zinc-700 border border-zinc-200"
                            : "bg-zinc-50 text-zinc-500 border border-zinc-200"
                        }`}
                      >
                        {finished ? "Dock Returned" : "Picking"}
                      </span>
                    </div>
                  </div>

                  <div className="bg-[#12151B]">
                    <svg
                      viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                      className="w-full h-auto block select-none"
                    >
                      <RaceFloorBackdrop blockedAisles={params.blocked_aisles} />

                      <polyline
                        points={pane.route.waypoints
                          .map(([wx, wy]) => `${sx(wx)},${sy(wy)}`)
                          .join(" ")}
                        fill="none"
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth={1.8}
                        strokeDasharray="4 3"
                      />

                      {picker.completed.length > 1 && (
                        <polyline
                          points={picker.completed
                            .map(([wx, wy]) => `${sx(wx)},${sy(wy)}`)
                            .join(" ")}
                          fill="none"
                          stroke={pane.accentColor}
                          strokeWidth={2.8}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                      )}

                      <rect
                        x={sx(50) - 24}
                        y={sy(0) - 8}
                        width={48}
                        height={16}
                        rx={3}
                        fill="#181C24"
                        stroke={pane.accentColor}
                        strokeWidth={1.2}
                      />
                      <text
                        x={sx(50)}
                        y={sy(0) + 3}
                        textAnchor="middle"
                        fill="#F4F4F5"
                        className="text-[8px] font-mono font-bold"
                      >
                        DOCK
                      </text>

                      {pane.route.stops.map((st) => {
                        const picked = st.cum_dist_ratio <= progress + 1e-4;
                        return (
                          <g key={`${st.seq}-${st.slot_id}`}>
                            <circle
                              cx={sx(st.x_m)}
                              cy={sy(st.y_m)}
                              r={picked ? 5.5 : 4.2}
                              fill={picked ? pane.accentColor : "#1E242E"}
                              stroke={picked ? "#FFFFFF" : pane.accentColor}
                              strokeWidth={1.3}
                            />
                            <text
                              x={sx(st.x_m) + 8}
                              y={sy(st.y_m) + 3}
                              fill={picked ? "#F4F4F5" : "#A1A1AA"}
                              className="text-[7.5px] font-mono"
                            >
                              #{st.seq} {st.level}
                            </text>
                          </g>
                        );
                      })}

                      <g transform={`translate(${sx(picker.x)}, ${sy(picker.y)})`}>
                        <circle
                          r={9}
                          fill={
                            pane.isMorpho
                              ? "rgba(45,212,191,0.22)"
                              : "rgba(161,161,170,0.2)"
                          }
                        />
                        <circle
                          r={5}
                          fill={pane.accentColor}
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                        />
                      </g>
                    </svg>
                  </div>
                </div>
              );
            })}
          </div>

          {/* SKU-by-SKU Relocation Comparison Table */}
          <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <h3 className="text-xs font-semibold text-zinc-900">
                Order {activeOrder.order_id} · Slot Assignment Comparison ({activeOrder.relocated_sku_count}/{activeOrder.sku_count} relocated)
              </h3>
              <span className="text-[11px] text-zinc-500">
                Simulated deterministic S-shape traversal from aggregate slot assignments (no worker tracking).
              </span>
            </div>
            <div className="overflow-x-auto border border-zinc-200 rounded-md">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200">
                  <tr>
                    <th className="py-2 px-3">SKU</th>
                    <th className="py-2 px-3">Zone Lock Z_s</th>
                    <th className="py-2 px-3">Static ABC Slot</th>
                    <th className="py-2 px-3">MORPHOSLOT Slot</th>
                    <th className="py-2 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 font-mono">
                  {activeOrder.sku_comparison.map((row) => (
                    <tr key={row.sku_id} className="hover:bg-zinc-50">
                      <td className="py-1.5 px-3 font-semibold text-zinc-900">
                        {row.sku_id}
                      </td>
                      <td className="py-1.5 px-3 text-zinc-600 font-sans">
                        {row.temp_zone}
                        {row.expiry_sensitive ? " · Expiry" : ""}
                      </td>
                      <td className="py-1.5 px-3 text-zinc-600">{row.static_slot_id}</td>
                      <td className="py-1.5 px-3 text-zinc-900 font-semibold">
                        {row.morph_slot_id}
                      </td>
                      <td className="py-1.5 px-3 text-right font-sans">
                        {row.relocated ? (
                          <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10.5px] font-semibold">
                            Relocated ({row.static_level}→{row.morph_level})
                          </span>
                        ) : (
                          <span className="text-zinc-400 text-[11px]">Unchanged</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
