import React, { useMemo, useState } from "react";
import { EdgeState, NodeState, SlottingMove } from "../types";

interface WarehouseMapProps {
  nodes: NodeState[];
  edges: EdgeState[];
  selectedMove: SlottingMove | null;
  blockedAisles: number[];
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

export const WarehouseMap: React.FC<WarehouseMapProps> = ({
  nodes,
  edges,
  selectedMove,
  blockedAisles,
  onToggleBlockedAisle,
}) => {
  const [selectedNode, setSelectedNode] = useState<NodeState | null>(null);

  const nodeById = useMemo(() => {
    const m = new Map<string, NodeState>();
    for (const n of nodes) m.set(n.node_id, n);
    return m;
  }, [nodes]);

  const bayCostRange = useMemo(() => {
    const costs = nodes
      .filter((n) => n.kind === "bay")
      .map((n) => n.accessibility_cost);
    if (costs.length === 0) return { min: 0, max: 10 };
    return {
      min: Math.min(...costs),
      max: Math.max(...costs),
    };
  }, [nodes]);

  const highlightFromBay = selectedMove
    ? slotIdToBayNode(selectedMove.from_slot_id)
    : "";
  const highlightToBay = selectedMove
    ? slotIdToBayNode(selectedMove.to_slot_id)
    : "";

  // SVG coordinate transform: 100m x 80m floor + padding
  const padX = 48;
  const padTop = 36;
  const padBottom = 42;
  const scaleX = 8.4; // 100m -> 840px
  const scaleY = 5.0; // 80m -> 400px
  const svgW = 100 * scaleX + padX * 2;
  const svgH = 80 * scaleY + padTop + padBottom;

  const sx = (x: number) => padX + x * scaleX;
  const sy = (y: number) => padTop + (80 - y) * scaleY; // y=0 dock at bottom

  const bayColor = (cost: number) => {
    const span = Math.max(bayCostRange.max - bayCostRange.min, 1e-6);
    const t = Math.max(0, Math.min(1, (cost - bayCostRange.min) / span));
    // Low Cl (golden access) = emerald #10b981 -> mid = amber #f59e0b -> far = rose #ef4444
    if (t < 0.45) {
      return "#10b981";
    }
    if (t < 0.75) {
      return "#f59e0b";
    }
    return "#ef4444";
  };

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            ~8,000 m² Floor Graph &amp; Physarum Conductance Map (G = (V, E))
          </h3>
          <p className="text-xs text-slate-500">
            Edge thickness = conductivity D<sub>ij</sub> · Node color = accessibility cost C<sub>l</sub>(t+1) · Click any bay to inspect
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
            Low C<sub>l</sub> (Fast)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
            Medium C<sub>l</sub>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />
            High C<sub>l</sub>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-4 h-0.5 bg-red-600 border-b border-dashed border-red-600 inline-block" />
            Blocked Aisle
          </span>
        </div>
      </div>

      <div className="overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full min-w-[700px] h-auto select-none"
        >
          {/* Thermal / Weight Zone Background Bands */}
          <rect
            x={sx(0)}
            y={sy(80)}
            width={20 * scaleX}
            height={80 * scaleY}
            fill="#ecfeff"
            stroke="#a5f3fc"
            strokeWidth={1}
          />
          <text
            x={sx(10)}
            y={sy(80) - 10}
            textAnchor="middle"
            className="fill-cyan-800 text-[11px] font-semibold"
          >
            CHILLED ZONE (A01–A04 · Zs Locked)
          </text>

          <rect
            x={sx(20)}
            y={sy(80)}
            width={60 * scaleX}
            height={80 * scaleY}
            fill="#f8fafc"
            stroke="#e2e8f0"
            strokeWidth={1}
          />
          <text
            x={sx(50)}
            y={sy(80) - 10}
            textAnchor="middle"
            className="fill-slate-600 text-[11px] font-semibold"
          >
            AMBIENT STANDARD ZONE (A05–A16)
          </text>

          <rect
            x={sx(80)}
            y={sy(80)}
            width={20 * scaleX}
            height={80 * scaleY}
            fill="#fffbeb"
            stroke="#fde68a"
            strokeWidth={1}
          />
          <text
            x={sx(90)}
            y={sy(80) - 10}
            textAnchor="middle"
            className="fill-amber-800 text-[11px] font-semibold"
          >
            AMBIENT HEAVY ZONE (A17–A20)
          </text>

          {/* Aisle labels at top */}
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
                <text
                  x={sx(x)}
                  y={sy(80) + 14}
                  textAnchor="middle"
                  className={`text-[9px] font-mono font-semibold ${
                    isBlocked ? "fill-red-600" : "fill-slate-500"
                  }`}
                >
                  A{String(aNum).padStart(2, "0")}
                </text>
              </g>
            );
          })}

          {/* Cross-aisle labels */}
          <text x={8} y={sy(80) + 3} className="fill-slate-400 text-[9px]">
            Rear (80m)
          </text>
          <text x={8} y={sy(40) + 3} className="fill-slate-400 text-[9px]">
            Mid (40m)
          </text>
          <text x={8} y={sy(0) + 3} className="fill-slate-500 text-[9px] font-medium">
            Dock (0m)
          </text>

          {/* Graph Edges with Physarum Conductivity Dij & Congestion */}
          {edges.map((e, idx) => {
            const u = nodeById.get(e.source);
            const v = nodeById.get(e.target);
            if (!u || !v) return null;
            const dNorm = Math.max(0.15, Math.min(2.5, e.conductivity));
            const strokeW = e.blocked ? 2.2 : 1.0 + dNorm * 2.2;
            const loadRatio = Math.abs(e.flux) / Math.max(e.capacity, 1);
            const strokeColor = e.blocked
              ? "#dc2626"
              : loadRatio > 0.85
              ? "#f59e0b"
              : dNorm > 1.25
              ? "#0284c7"
              : "#94a3b8";

            return (
              <line
                key={idx}
                x1={sx(u.x_m)}
                y1={sy(u.y_m)}
                x2={sx(v.x_m)}
                y2={sy(v.y_m)}
                stroke={strokeColor}
                strokeWidth={strokeW}
                strokeOpacity={e.blocked ? 0.9 : 0.72}
                strokeDasharray={e.blocked ? "4 3" : undefined}
              />
            );
          })}

          {/* Highlight arrow for selected relocation move */}
          {selectedMove &&
            highlightFromBay &&
            highlightToBay &&
            nodeById.get(highlightFromBay) &&
            nodeById.get(highlightToBay) && (
              <g>
                <line
                  x1={sx(nodeById.get(highlightFromBay)!.x_m)}
                  y1={sy(nodeById.get(highlightFromBay)!.y_m)}
                  x2={sx(nodeById.get(highlightToBay)!.x_m)}
                  y2={sy(nodeById.get(highlightToBay)!.y_m)}
                  stroke="#7c3aed"
                  strokeWidth={3}
                  strokeDasharray="6 3"
                />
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
                  r={2.2}
                  fill="#64748b"
                />
              );
            }
            if (n.kind === "dock") {
              return (
                <g
                  key={n.node_id}
                  className="cursor-pointer"
                  onClick={() => setSelectedNode(n)}
                >
                  <rect
                    x={sx(n.x_m) - 28}
                    y={sy(n.y_m) - 9}
                    width={56}
                    height={18}
                    rx={4}
                    fill="#0f172a"
                    stroke="#38bdf8"
                    strokeWidth={1.5}
                  />
                  <text
                    x={sx(n.x_m)}
                    y={sy(n.y_m) + 3.5}
                    textAnchor="middle"
                    className="fill-white text-[9px] font-bold"
                  >
                    DOCK (pd=0)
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
                r={isFrom || isTo || isSel ? 6.2 : 4.1}
                fill={bayColor(n.accessibility_cost)}
                stroke={
                  isTo
                    ? "#7c3aed"
                    : isFrom
                    ? "#1d4ed8"
                    : isSel
                    ? "#0f172a"
                    : "#ffffff"
                }
                strokeWidth={isFrom || isTo || isSel ? 2.2 : 0.9}
                className="cursor-pointer transition-all"
                onClick={() => setSelectedNode(n)}
              >
                <title>
                  {`${n.node_id} (${n.zone_type}) | Cl=${n.accessibility_cost.toFixed(
                    2
                  )} | p=${n.pressure.toFixed(2)} | w=${n.sink_load.toFixed(1)}`}
                </title>
              </circle>
            );
          })}
        </svg>
      </div>

      {selectedNode && (
        <div className="mt-3 p-3 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <span className="font-mono font-semibold text-slate-900">
              {selectedNode.node_id}
            </span>
            <span className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 font-medium">
              {selectedNode.zone_type}
            </span>
            <span>
              Coord: ({selectedNode.x_m}m, {selectedNode.y_m}m)
            </span>
            <span>
              Accessibility Cost C<sub>l</sub>(t+1):{" "}
              <strong>{selectedNode.accessibility_cost.toFixed(3)}</strong>
            </span>
            <span>
              Pressure p<sub>i</sub>:{" "}
              <strong>{selectedNode.pressure.toFixed(3)}</strong>
            </span>
            <span>
              Family Sink w<sub>l</sub>(t):{" "}
              <strong>{selectedNode.sink_load.toFixed(2)}</strong>
            </span>
          </div>
          {selectedNode.aisle_num && onToggleBlockedAisle && (
            <button
              type="button"
              onClick={() => onToggleBlockedAisle(selectedNode.aisle_num!)}
              className={`px-2.5 py-1 rounded font-medium border ${
                blockedAisles.includes(selectedNode.aisle_num)
                  ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                  : "bg-red-50 text-red-700 border-red-300"
              }`}
            >
              {blockedAisles.includes(selectedNode.aisle_num)
                ? `Unblock Aisle A${String(selectedNode.aisle_num).padStart(2, "0")}`
                : `Simulate Block Aisle A${String(selectedNode.aisle_num).padStart(2, "0")}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
