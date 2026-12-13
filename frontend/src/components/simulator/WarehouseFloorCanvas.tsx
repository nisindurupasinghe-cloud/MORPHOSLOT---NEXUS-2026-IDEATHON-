import React, { useEffect, useMemo, useRef, useState } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import {
  SlottingMove,
  TimelineFrame,
  TimelineLayoutEdge,
  TimelineLayoutNode,
} from "../../types";
import {
  ISO_BASE_H,
  ISO_BASE_W,
  PLAN_BASE_H,
  PLAN_BASE_W,
  PLAN_SCALE_X,
  PLAN_SCALE_Y,
  costRampColor,
  formatBayTitle,
  formatZoneShort,
  isoProject,
  orthogonalAisleWaypoints,
  palletDemandColors,
  planProject,
  samplePolylineAt,
  slotIdToBayNode,
} from "./simUtils";

export type FloorViewMode = "25d" | "2d";
export type LayoutCompareMode = "morphoslot" | "static";
export type Layer2DMetric = "demand" | "cost" | "flow";

interface WarehouseFloorCanvasProps {
  nodes: TimelineLayoutNode[];
  edges: TimelineLayoutEdge[];
  currentFrame: TimelineFrame;
  floorView: FloorViewMode;
  layoutCompare: LayoutCompareMode;
  layer2D: Layer2DMetric;
  blockedAisles: number[];
  selectedBayId: string;
  animateMoves: boolean;
  approvedMoves: SlottingMove[];
  focusedMoveSeq: number | null;
  focusRequest?: { bayId: string; seq: number } | null;
  onSelectBay: (bayId: string) => void;
  onToggleAisleBlock: (aisleNum: number) => void;
}

interface HitRegionBay {
  kind: "bay";
  bayId: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
}

interface HitRegionAisle {
  kind: "aisle";
  aisleNum: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
}

type HitRegion = HitRegionBay | HitRegionAisle;

function drawPoly(
  ctx: CanvasRenderingContext2D,
  pts: [number, number][],
  fill?: string,
  stroke?: string,
  lineWidth = 1
) {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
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

function drawIsoBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  hw: number,
  hd: number,
  z0: number,
  z1: number,
  topFill: string,
  leftFill: string,
  rightFill: string,
  strokeColor?: string,
  lineWidth = 0.65
) {
  const tA = isoProject(cx - hw, cy + hd, z1);
  const tB = isoProject(cx + hw, cy + hd, z1);
  const tC = isoProject(cx + hw, cy - hd, z1);
  const tD = isoProject(cx - hw, cy - hd, z1);
  const bA = isoProject(cx - hw, cy + hd, z0);
  const bC = isoProject(cx + hw, cy - hd, z0);
  const bD = isoProject(cx - hw, cy - hd, z0);

  drawPoly(ctx, [tA, tD, bD, bA], leftFill, strokeColor, lineWidth);
  drawPoly(ctx, [tD, tC, bC, bD], rightFill, strokeColor, lineWidth);
  drawPoly(ctx, [tA, tB, tC, tD], topFill, strokeColor, lineWidth);
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  text: string,
  bg: string,
  border: string,
  fg: string,
  font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace"
) {
  ctx.save();
  ctx.font = font;
  const w = Math.max(28, ctx.measureText(text).width + 12);
  const h = 16;
  drawRoundedRect(ctx, cx - w / 2, cy - h / 2, w, h, 4);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, cx, cy + 0.5);
  ctx.restore();
}

function drawIsoForklift(
  ctx: CanvasRenderingContext2D,
  xM: number,
  yM: number,
  angleRad: number,
  skuId: string,
  pulsePhase: number
) {
  const [px, py] = isoProject(xM, yM, 1.5);
  const [fwdX, fwdY] = isoProject(
    xM + Math.cos(angleRad) * 2.2,
    yM + Math.sin(angleRad) * 2.2,
    1.5
  );
  const screenAngle = Math.atan2(fwdY - py, fwdX - px);

  ctx.save();
  ctx.translate(px, py);

  // Soft floor halo
  const haloR = 14 + Math.sin(pulsePhase * Math.PI * 2) * 2;
  ctx.beginPath();
  ctx.arc(0, 2, haloR, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(245, 158, 11, 0.22)";
  ctx.fill();

  ctx.save();
  ctx.rotate(screenAngle);

  // Shadow
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.fillRect(-9, -4.5, 18, 10);

  // Rear counterweight + body
  ctx.fillStyle = "#F59E0B";
  ctx.strokeStyle = "#18181B";
  ctx.lineWidth = 0.9;
  drawRoundedRect(ctx, -8, -4.5, 11, 9, 2);
  ctx.fill();
  ctx.stroke();

  // Roll-cage roof
  ctx.fillStyle = "#27272A";
  ctx.fillRect(-5, -3.5, 6, 7);

  // Mast + forks
  ctx.fillStyle = "#E4E4E7";
  ctx.fillRect(3, -4.5, 2, 9);
  ctx.fillRect(5, -3.2, 5.5, 1.3);
  ctx.fillRect(5, 1.9, 5.5, 1.3);

  // Carried glowing pallet
  ctx.fillStyle = "#2DD4BF";
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 0.8;
  ctx.fillRect(4.5, -3.6, 5.5, 7.2);
  ctx.strokeRect(4.5, -3.6, 5.5, 7.2);

  // Beacon light
  ctx.beginPath();
  ctx.arc(-2.5, 0, 2.1, 0, Math.PI * 2);
  ctx.fillStyle = "#FEF08A";
  ctx.fill();

  ctx.restore();

  drawPill(
    ctx,
    0,
    -17,
    skuId,
    "rgba(15, 23, 42, 0.92)",
    "#F59E0B",
    "#FEF3C7",
    "700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace"
  );
  ctx.restore();
}

function drawPlanForklift(
  ctx: CanvasRenderingContext2D,
  xM: number,
  yM: number,
  angleRad: number,
  skuId: string,
  pulsePhase: number
) {
  const [px, py] = planProject(xM, yM);
  const [fwdX, fwdY] = planProject(
    xM + Math.cos(angleRad) * 2,
    yM + Math.sin(angleRad) * 2
  );
  const screenAngle = Math.atan2(fwdY - py, fwdX - px);

  ctx.save();
  ctx.translate(px, py);

  const haloR = 12 + Math.sin(pulsePhase * Math.PI * 2) * 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, haloR, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(245, 158, 11, 0.24)";
  ctx.fill();

  ctx.save();
  ctx.rotate(screenAngle);

  ctx.fillStyle = "#F59E0B";
  ctx.strokeStyle = "#18181B";
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, -7.5, -4.5, 10, 9, 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#18181B";
  ctx.fillRect(-4.5, -3, 5, 6);

  ctx.fillStyle = "#E4E4E7";
  ctx.fillRect(2.5, -4, 1.8, 8);

  ctx.fillStyle = "#2DD4BF";
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 0.8;
  ctx.fillRect(4.3, -3.5, 5.2, 7);
  ctx.strokeRect(4.3, -3.5, 5.2, 7);

  ctx.restore();

  drawPill(
    ctx,
    0,
    -15,
    skuId,
    "rgba(15, 23, 42, 0.92)",
    "#F59E0B",
    "#FEF3C7",
    "700 9.5px ui-monospace, SFMono-Regular, Menlo, monospace"
  );
  ctx.restore();
}

export const WarehouseFloorCanvas: React.FC<WarehouseFloorCanvasProps> = ({
  nodes,
  edges,
  currentFrame,
  floorView,
  layoutCompare,
  layer2D,
  blockedAisles,
  selectedBayId,
  animateMoves,
  approvedMoves,
  focusedMoveSeq,
  focusRequest,
  onSelectBay,
  onToggleAisleBlock,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Camera transform in virtual canvas coordinates
  const cameraRef = useRef({ zoom: 1, panX: 0, panY: 0 });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    moved: boolean;
  }>({ active: false, startX: 0, startY: 0, origPanX: 0, origPanY: 0, moved: false });
  const hitRegionsRef = useRef<HitRegion[]>([]);

  const [zoomPct, setZoomPct] = useState<number>(100);
  const [hoverTarget, setHoverTarget] = useState<{
    kind: "bay" | "aisle";
    bayId?: string;
    aisleNum?: number;
    x: number;
    y: number;
  } | null>(null);

  // Pre-indexed layout maps
  const layoutIndex = useMemo(() => {
    const nodeById = new Map<string, TimelineLayoutNode>();
    const bayNodes: TimelineLayoutNode[] = [];
    for (const n of nodes) {
      nodeById.set(n.node_id, n);
      if (n.kind === "bay") bayNodes.push(n);
    }

    const bayIdxMap = new Map<string, number>();
    let idx = 0;
    for (const n of nodes) {
      if (n.kind === "bay") {
        bayIdxMap.set(n.node_id, idx++);
      }
    }

    // Back-to-front isometric sort (smaller screen Y drawn first)
    const sortedIsoBays = bayNodes.slice().sort((a, b) => {
      const [, ay] = isoProject(a.x_m, a.y_m, 0);
      const [, by] = isoProject(b.x_m, b.y_m, 0);
      return ay - by;
    });

    const preEdges = edges
      .map((e, eIdx) => {
        const u = nodeById.get(e.source);
        const v = nodeById.get(e.target);
        if (!u || !v) return null;
        const [ix1, iy1] = isoProject(u.x_m, u.y_m, 0.2);
        const [ix2, iy2] = isoProject(v.x_m, v.y_m, 0.2);
        const [px1, py1] = planProject(u.x_m, u.y_m);
        const [px2, py2] = planProject(v.x_m, v.y_m);
        return {
          idx: eIdx,
          u,
          v,
          ix1,
          iy1,
          ix2,
          iy2,
          px1,
          py1,
          px2,
          py2,
          capacity: Math.max(e.capacity, 1),
          blocked: e.blocked,
          isStorageAisle: u.aisle_num !== null && u.aisle_num === v.aisle_num,
          aisleNum: u.aisle_num === v.aisle_num ? u.aisle_num : null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    return { nodeById, bayNodes, bayIdxMap, sortedIsoBays, preEdges };
  }, [nodes, edges]);

  const metricStats = useMemo(() => {
    const activeHotMatrix =
      layoutCompare === "static" && currentFrame.static_bay_level_hot
        ? currentFrame.static_bay_level_hot
        : currentFrame.bay_level_hot;

    let maxHot = 1;
    const bayHotTotals: number[] = [];
    for (const triple of activeHotMatrix) {
      const sum = (triple[0] ?? 0) + (triple[1] ?? 0) + (triple[2] ?? 0);
      bayHotTotals.push(sum);
      for (const v of triple) {
        if (v > maxHot) maxHot = v;
      }
    }

    const maxBayTotalHot = Math.max(1, ...bayHotTotals);
    const costs = currentFrame.bay_costs;
    const minCost = costs.length ? Math.min(...costs) : 0;
    const maxCost = costs.length ? Math.max(...costs) : 10;
    const loads = currentFrame.bay_loads;
    const maxLoad = loads.length ? Math.max(1, ...loads) : 10;

    return {
      activeHotMatrix,
      bayHotTotals,
      maxHot,
      maxBayTotalHot,
      minCost,
      maxCost,
      maxLoad,
    };
  }, [currentFrame, layoutCompare]);

  const preparedMoves = useMemo(() => {
    if (layoutCompare === "static" || !animateMoves) return [];
    const subset =
      focusedMoveSeq !== null
        ? approvedMoves.filter((m) => m.move_seq === focusedMoveSeq)
        : approvedMoves;
    const source = subset.length > 0 ? subset : approvedMoves;
    return source
      .slice(0, 24)
      .map((m) => {
        const fn = layoutIndex.nodeById.get(slotIdToBayNode(m.from_slot_id));
        const tn = layoutIndex.nodeById.get(slotIdToBayNode(m.to_slot_id));
        if (!fn || !tn) return null;
        const { waypoints, totalLengthM } = orthogonalAisleWaypoints(
          fn.x_m,
          fn.y_m,
          tn.x_m,
          tn.y_m
        );
        return {
          moveSeq: m.move_seq,
          skuId: m.sku_id,
          fromBay: fn.node_id,
          toBay: tn.node_id,
          fromX: fn.x_m,
          fromY: fn.y_m,
          toX: tn.x_m,
          toY: tn.y_m,
          waypoints,
          totalLengthM: Math.max(totalLengthM, 4),
          isSameBay: fn.node_id === tn.node_id,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [approvedMoves, focusedMoveSeq, layoutIndex.nodeById, layoutCompare, animateMoves]);

  // Smoothly focus/pan camera when user searches and selects a specific SKU/Bay
  useEffect(() => {
    if (!focusRequest) return;
    const bn = layoutIndex.nodeById.get(focusRequest.bayId);
    if (!bn) return;
    const baseW = floorView === "25d" ? ISO_BASE_W : PLAN_BASE_W;
    const baseH = floorView === "25d" ? ISO_BASE_H : PLAN_BASE_H;
    const [vx, vy] =
      floorView === "25d"
        ? isoProject(bn.x_m, bn.y_m, 10)
        : planProject(bn.x_m, bn.y_m);
    const targetZoom = Math.max(cameraRef.current.zoom, 1.45);
    cameraRef.current = {
      zoom: targetZoom,
      panX: (baseW / 2 - vx) * targetZoom * 0.72,
      panY: (baseH / 2 - vy) * targetZoom * 0.72,
    };
    setZoomPct(Math.round(targetZoom * 100));
  }, [focusRequest, layoutIndex.nodeById, floorView]);

  // Reset pan/zoom when switching between 2.5D and 2D
  useEffect(() => {
    cameraRef.current = { zoom: 1, panX: 0, panY: 0 };
    setZoomPct(100);
  }, [floorView]);

  const adjustZoom = (delta: number) => {
    const cam = cameraRef.current;
    const nextZoom = Math.max(0.8, Math.min(3.2, Number((cam.zoom + delta).toFixed(2))));
    const ratio = nextZoom / cam.zoom;
    cam.zoom = nextZoom;
    cam.panX *= ratio;
    cam.panY *= ratio;
    setZoomPct(Math.round(nextZoom * 100));
  };

  const resetCamera = () => {
    cameraRef.current = { zoom: 1, panX: 0, panY: 0 };
    setZoomPct(100);
  };

  // Main 60 FPS high-DPI canvas render loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let raf = 0;
    let widthCss = container.clientWidth || 960;
    let heightCss = container.clientHeight || 500;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const syncSize = () => {
      widthCss = Math.max(320, container.clientWidth);
      heightCss = Math.max(340, container.clientHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(widthCss * dpr);
      canvas.height = Math.round(heightCss * dpr);
    };
    syncSize();

    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    const blockedSet = new Set(blockedAisles);

    const renderFrame = (nowMs: number) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const tSec = nowMs / 1000;
      const baseW = floorView === "25d" ? ISO_BASE_W : PLAN_BASE_W;
      const baseH = floorView === "25d" ? ISO_BASE_H : PLAN_BASE_H;
      const fitScale = Math.min(widthCss / baseW, heightCss / baseH);
      const cam = cameraRef.current;
      const totalScale = fitScale * cam.zoom;
      const offsetX = widthCss / 2 - (baseW * totalScale) / 2 + cam.panX;
      const offsetY = heightCss / 2 - (baseH * totalScale) / 2 + cam.panY;

      // Clear full backing store
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#0F131A";
      ctx.fillRect(0, 0, widthCss, heightCss);

      // Apply camera transform
      ctx.save();
      ctx.translate(offsetX, offsetY);
      ctx.scale(totalScale, totalScale);

      const hits: HitRegion[] = [];
      const toCssPt = (vx: number, vy: number): [number, number] => [
        offsetX + vx * totalScale,
        offsetY + vy * totalScale,
      ];

      if (floorView === "25d") {
        // =====================================================================
        // 2.5D ISOMETRIC DIGITAL TWIN RENDERER
        // =====================================================================
        // 1. Thick concrete slab foundation + beveled edge
        const s0 = isoProject(0, 0, 0);
        const s1 = isoProject(100, 0, 0);
        const s2 = isoProject(100, 80, 0);
        const s3 = isoProject(0, 80, 0);
        const b0 = isoProject(0, 0, -5);
        const b1 = isoProject(100, 0, -5);
        const b3 = isoProject(0, 80, -5);

        drawPoly(ctx, [s0, s1, b1, b0], "#161B24", "rgba(255,255,255,0.08)", 0.9);
        drawPoly(ctx, [s3, s0, b0, b3], "#11161E", "rgba(255,255,255,0.08)", 0.9);
        drawPoly(ctx, [s0, s1, s2, s3], "#1B212C", "rgba(255,255,255,0.16)", 1.1);

        // Zone floor treatments
        drawPoly(
          ctx,
          [
            isoProject(0, 0, 0),
            isoProject(20, 0, 0),
            isoProject(20, 80, 0),
            isoProject(0, 80, 0),
          ],
          "rgba(56, 189, 248, 0.085)",
          "rgba(125, 211, 252, 0.32)",
          1
        );
        drawPoly(
          ctx,
          [
            isoProject(80, 0, 0),
            isoProject(100, 0, 0),
            isoProject(100, 80, 0),
            isoProject(80, 80, 0),
          ],
          "rgba(217, 119, 6, 0.065)",
          "rgba(251, 191, 36, 0.25)",
          1
        );

        // Concrete slab expansion joints every 10m
        ctx.strokeStyle = "rgba(255,255,255,0.045)";
        ctx.lineWidth = 0.7;
        for (let gx = 10; gx < 100; gx += 10) {
          const [p1, p2] = [isoProject(gx, 0, 0), isoProject(gx, 80, 0)];
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }
        for (let gy = 10; gy < 80; gy += 10) {
          const [p1, p2] = [isoProject(0, gy, 0), isoProject(100, gy, 0)];
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }

        // Cross-aisle travel lanes (y=0, 40, 80) with industrial yellow safety striping
        for (const cy of [0, 40, 80]) {
          const [l1, l2] = [isoProject(1.5, cy, 0.1), isoProject(98.5, cy, 0.1)];
          ctx.save();
          ctx.strokeStyle = "rgba(30, 41, 59, 0.85)";
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.moveTo(l1[0], l1[1]);
          ctx.lineTo(l2[0], l2[1]);
          ctx.stroke();

          ctx.strokeStyle = "rgba(250, 204, 21, 0.28)";
          ctx.lineWidth = 0.9;
          ctx.setLineDash([6, 6]);
          ctx.beginPath();
          ctx.moveTo(l1[0], l1[1]);
          ctx.lineTo(l2[0], l2[1]);
          ctx.stroke();
          ctx.restore();
        }

        // Dispatch Dock apron (x=34..66, y=-8.5..0) + 4 dock bays + 2 outbound trailers
        drawPoly(
          ctx,
          [
            isoProject(34, -8.5, 0),
            isoProject(66, -8.5, 0),
            isoProject(66, 0, 0),
            isoProject(34, 0, 0),
          ],
          "#222936",
          "#2DD4BF",
          1.2
        );
        // Outbound staging lane stripes & bay doors
        for (let d = 0; d < 4; d++) {
          const dx = 38 + d * 8;
          const [da, db] = [isoProject(dx - 2.6, -2.5, 0), isoProject(dx + 2.6, -2.5, 0)];
          ctx.strokeStyle = "rgba(250, 204, 21, 0.4)";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(da[0], da[1]);
          ctx.lineTo(db[0], db[1]);
          ctx.stroke();
          drawIsoBox(
            ctx,
            dx,
            -0.3,
            1.8,
            0.35,
            0,
            4.5,
            "#334155",
            "#1E293B",
            "#0F172A",
            "rgba(45,212,191,0.5)",
            0.7
          );
        }
        // Two parked dispatch trailers
        for (const tx of [40, 56]) {
          drawIsoBox(
            ctx,
            tx,
            -5.8,
            2.1,
            2.5,
            0.8,
            5.4,
            "#CBD5E1",
            "#94A3B8",
            "#64748B",
            "rgba(15,23,42,0.55)",
            0.75
          );
        }
        const [dockLblX, dockLblY] = isoProject(50, -10.8, 0);
        drawPill(
          ctx,
          dockLblX,
          dockLblY,
          "DISPATCH DOCK (0m)",
          "#121822",
          "#2DD4BF",
          "#F4F4F5",
          "700 10px ui-monospace, SFMono-Regular, Menlo, monospace"
        );

        // Cold room divider bulkhead wall at x=20
        const [w0, w1, w2, w3] = [
          isoProject(20, 0, 0),
          isoProject(20, 80, 0),
          isoProject(20, 80, 12),
          isoProject(20, 0, 12),
        ];
        drawPoly(
          ctx,
          [w0, w1, w2, w3],
          "rgba(125, 211, 252, 0.08)",
          "rgba(125, 211, 252, 0.38)",
          0.9
        );

        // 2. Physarum Corridor Flow + Blocked Hazard Floors + Animated Flow Pulses
        for (const pe of layoutIndex.preEdges) {
          const cond =
            layoutCompare === "static"
              ? 1.0
              : currentFrame.edge_conductivities[pe.idx] ?? 1.0;
          const flux = Math.abs(currentFrame.edge_fluxes[pe.idx] ?? 0);
          const loadRatio = flux / pe.capacity;
          const isBlocked =
            pe.blocked || (pe.aisleNum !== null && blockedSet.has(pe.aisleNum));

          if (isBlocked) {
            ctx.save();
            ctx.strokeStyle = "#EF4444";
            ctx.lineWidth = 3.2;
            ctx.setLineDash([5, 4]);
            ctx.beginPath();
            ctx.moveTo(pe.ix1, pe.iy1);
            ctx.lineTo(pe.ix2, pe.iy2);
            ctx.stroke();
            ctx.restore();
            continue;
          }

          const dNorm = Math.max(0.15, Math.min(2.5, cond));
          const isHighway = layoutCompare === "morphoslot" && dNorm > 1.25;
          const isBusy = loadRatio > 0.85;
          const lineColor = isBusy
            ? "#F59E0B"
            : isHighway
            ? "#2DD4BF"
            : "rgba(100, 116, 139, 0.55)";
          const lineW = isHighway ? 1.4 + dNorm * 1.4 : isBusy ? 2.4 : 1.1;

          ctx.strokeStyle = lineColor;
          ctx.lineWidth = lineW;
          ctx.beginPath();
          ctx.moveTo(pe.ix1, pe.iy1);
          ctx.lineTo(pe.ix2, pe.iy2);
          ctx.stroke();

          // Animated flow pulses moving toward active high-flux bays
          if ((isHighway || isBusy) && flux > 8) {
            const speed = 0.45 + Math.min(0.85, flux / 220);
            for (let k = 0; k < 2; k++) {
              const p = (tSec * speed + pe.idx * 0.17 + k * 0.5) % 1;
              // Flux is signed from u -> v or v -> u; orient pulse toward bay/away from dock
              const qRaw = currentFrame.edge_fluxes[pe.idx] ?? 0;
              const t = qRaw >= 0 ? p : 1 - p;
              const fx = pe.ix1 + (pe.ix2 - pe.ix1) * t;
              const fy = pe.iy1 + (pe.iy2 - pe.iy1) * t;
              ctx.beginPath();
              ctx.arc(fx, fy, isHighway ? 2.1 : 1.8, 0, Math.PI * 2);
              ctx.fillStyle = isBusy ? "#FDE68A" : "#99F6E4";
              ctx.fill();
            }
          }
        }

        // 3. Double-Sided 3-Tier Steel Pallet Racks (sorted back-to-front)
        const tierLevels: [number, number, number][] = [
          [0.6, 7.2, 0],
          [8.6, 15.2, 1],
          [16.6, 23.2, 2],
        ];

        for (const n of layoutIndex.sortedIsoBays) {
          const bIdx = layoutIndex.bayIdxMap.get(n.node_id) ?? 0;
          const hotTriple = metricStats.activeHotMatrix[bIdx] ?? [0, 0, 0];
          const occTriple = currentFrame.bay_level_occ[bIdx] ?? [0, 0, 0];
          const isSel = selectedBayId === n.node_id;
          const isBlocked = n.aisle_num !== null && blockedSet.has(n.aisle_num);

          // Left rack face (-1.55m) & Right rack face (+1.55m), keeping center aisle open
          const rackOffsets = [-1.52, 1.52];
          let minSx = Infinity;
          let maxSx = -Infinity;
          let minSy = Infinity;
          let maxSy = -Infinity;

          for (const rxOff of rackOffsets) {
            const rx = n.x_m + rxOff;
            const hw = 0.62;
            const hd = 1.65;

            // Floor shadow under rack
            drawPoly(
              ctx,
              [
                isoProject(rx - hw, n.y_m + hd, 0),
                isoProject(rx + hw, n.y_m + hd, 0),
                isoProject(rx + hw, n.y_m - hd, 0),
                isoProject(rx - hw, n.y_m - hd, 0),
              ],
              "rgba(0, 0, 0, 0.32)"
            );

            // Back steel uprights
            const uprightColor = isSel ? "#5EEAD4" : "#64748B";
            for (const [ux, uy] of [
              [rx - hw, n.y_m + hd],
              [rx + hw, n.y_m + hd],
            ]) {
              const pBot = isoProject(ux, uy, 0);
              const pTop = isoProject(ux, uy, 24.4);
              ctx.strokeStyle = uprightColor;
              ctx.lineWidth = 0.85;
              ctx.beginPath();
              ctx.moveTo(pBot[0], pBot[1]);
              ctx.lineTo(pTop[0], pTop[1]);
              ctx.stroke();
            }

            // 3 tiers (G, M, H)
            for (const [z0, z1, tIdx] of tierLevels) {
              const hot = hotTriple[tIdx] ?? 0;
              const occ = occTriple[tIdx] ?? 0;
              const col = palletDemandColors(
                hot,
                metricStats.maxHot,
                n.zone_type,
                isSel
              );

              // Shelf beam line
              const [bl, br] = [
                isoProject(rx - hw, n.y_m - hd, z0 - 0.3),
                isoProject(rx + hw, n.y_m - hd, z0 - 0.3),
              ];
              ctx.strokeStyle = isSel ? "#5EEAD4" : "rgba(234, 88, 12, 0.55)";
              ctx.lineWidth = 0.85;
              ctx.beginPath();
              ctx.moveTo(bl[0], bl[1]);
              ctx.lineTo(br[0], br[1]);
              ctx.stroke();

              // Render pallet box if tier has inventory
              if (occ > 0) {
                const fillRatio = Math.min(1, Math.max(0.45, occ / 6));
                const boxZ1 = z0 + (z1 - z0) * (0.62 + fillRatio * 0.35);
                drawIsoBox(
                  ctx,
                  rx,
                  n.y_m,
                  hw * 0.88,
                  hd * 0.86,
                  z0,
                  boxZ1,
                  col.top,
                  col.left,
                  col.right,
                  isSel ? "#FFFFFF" : col.edge,
                  isSel ? 0.9 : 0.55
                );
              } else {
                // Empty rack frame wireframe hint
                drawIsoBox(
                  ctx,
                  rx,
                  n.y_m,
                  hw * 0.85,
                  hd * 0.82,
                  z0,
                  z0 + 1.2,
                  "rgba(30, 41, 59, 0.45)",
                  "rgba(15, 23, 42, 0.45)",
                  "rgba(15, 23, 42, 0.45)",
                  "rgba(148, 163, 184, 0.22)",
                  0.45
                );
              }
            }

            // Front steel uprights
            for (const [ux, uy] of [
              [rx - hw, n.y_m - hd],
              [rx + hw, n.y_m - hd],
            ]) {
              const pBot = isoProject(ux, uy, 0);
              const pTop = isoProject(ux, uy, 24.4);
              ctx.strokeStyle = isSel ? "#FFFFFF" : "#94A3B8";
              ctx.lineWidth = isSel ? 1.15 : 0.8;
              ctx.beginPath();
              ctx.moveTo(pBot[0], pBot[1]);
              ctx.lineTo(pTop[0], pTop[1]);
              ctx.stroke();
            }

            const pTopCorner = isoProject(rx, n.y_m, 24);
            const pBotCorner = isoProject(rx, n.y_m, 0);
            minSx = Math.min(minSx, pTopCorner[0] - 9, pBotCorner[0] - 9);
            maxSx = Math.max(maxSx, pTopCorner[0] + 9, pBotCorner[0] + 9);
            minSy = Math.min(minSy, pTopCorner[1] - 4);
            maxSy = Math.max(maxSy, pBotCorner[1] + 4);
          }

          if (isBlocked) {
            const [bx, by] = isoProject(n.x_m, n.y_m, 12);
            ctx.fillStyle = "rgba(239, 68, 68, 0.22)";
            ctx.beginPath();
            ctx.arc(bx, by, 7, 0, Math.PI * 2);
            ctx.fill();
          }

          if (isSel) {
            const [sxTop, syTop] = isoProject(n.x_m, n.y_m, 30);
            drawPill(
              ctx,
              sxTop,
              syTop,
              n.node_id,
              "#0F766E",
              "#FFFFFF",
              "#FFFFFF",
              "700 10px ui-monospace, SFMono-Regular, Menlo, monospace"
            );
          }

          const [c1, c2] = [toCssPt(minSx, minSy), toCssPt(maxSx, maxSy)];
          const [cx, cy] = isoProject(n.x_m, n.y_m, 12);
          hits.push({
            kind: "bay",
            bayId: n.node_id,
            x1: c1[0],
            y1: c1[1],
            x2: c2[0],
            y2: c2[1],
            cx,
            cy,
          });
        }

        // 4. Clickable Rear Aisle Chips (A01..A20)
        for (let i = 0; i < 20; i++) {
          const aNum = i + 1;
          const ax = 5.0 * (i + 0.5);
          const isBlk = blockedSet.has(aNum);
          const [hx, hy] = isoProject(ax, 84.5, 6);
          const label = isBlk ? `A${String(aNum).padStart(2, "0")} ✕` : `A${String(aNum).padStart(2, "0")}`;
          drawPill(
            ctx,
            hx,
            hy,
            label,
            isBlk ? "rgba(185, 28, 28, 0.9)" : "rgba(15, 23, 42, 0.88)",
            isBlk ? "#FCA5A5" : "rgba(148, 163, 184, 0.45)",
            isBlk ? "#FEE2E2" : "#E2E8F0",
            "700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace"
          );
          const [p1, p2] = [toCssPt(hx - 15, hy - 9), toCssPt(hx + 15, hy + 9)];
          hits.push({
            kind: "aisle",
            aisleNum: aNum,
            x1: p1[0],
            y1: p1[1],
            x2: p2[0],
            y2: p2[1],
            cx: hx,
            cy: hy,
          });
        }

        // Zone signage badges floating above rear zone boundary
        const zoneSigns: [string, number, string, string][] = [
          ["COLD ROOM · A01–A04 (ZONED)", 10, "rgba(125,211,252,0.5)", "#BAE6FD"],
          ["STANDARD AMBIENT · A05–A16", 50, "rgba(255,255,255,0.22)", "#E4E4E7"],
          ["HEAVY / BULK · A17–A20", 90, "rgba(251,191,36,0.45)", "#FDE68A"],
        ];
        for (const [label, zx, border, fg] of zoneSigns) {
          const [sx, sy] = isoProject(zx, 91, 28);
          drawPill(ctx, sx, sy, label, "rgba(15, 19, 26, 0.9)", border, fg);
        }

        // 5. Move Arcs & Animated Forklifts (MORPHOSLOT mode)
        if (layoutCompare === "morphoslot" && animateMoves) {
          for (const mv of preparedMoves) {
            const isFoc = focusedMoveSeq === mv.moveSeq;
            const [x1, y1] = isoProject(mv.fromX, mv.fromY, 18);
            const [x2, y2] = isoProject(mv.toX, mv.toY, 18);
            ctx.save();
            ctx.strokeStyle = isFoc ? "#FDE047" : "rgba(244, 244, 245, 0.25)";
            ctx.lineWidth = isFoc ? 2.1 : 1.0;
            if (!isFoc) ctx.setLineDash([4, 3]);
            ctx.beginPath();
            if (mv.isSameBay) {
              ctx.arc(x1, y1, isFoc ? 9 : 5, 0, Math.PI * 2);
            } else {
              const mx = (x1 + x2) / 2;
              const my = Math.min(y1, y2) - 24;
              ctx.moveTo(x1, y1);
              ctx.quadraticCurveTo(mx, my, x2, y2);
            }
            ctx.stroke();
            ctx.restore();
          }

          // Animate up to 3 forklifts concurrently along orthogonal floor corridors
          const activeFleet =
            focusedMoveSeq !== null
              ? preparedMoves.slice(0, 1)
              : preparedMoves.slice(0, 3);
          activeFleet.forEach((mv, fIdx) => {
            const cycleSec = Math.max(3.2, mv.totalLengthM / 18);
            const prog = ((tSec + fIdx * 1.35) / cycleSec) % 1;
            const sample = samplePolylineAt(mv.waypoints, prog);
            drawIsoForklift(
              ctx,
              sample.x,
              sample.y,
              sample.angleRad,
              mv.skuId,
              tSec * 1.8 + fIdx
            );
          });
        }
      } else {
        // =====================================================================
        // 2D ARCHITECTURAL BLUEPRINT RENDERER
        // =====================================================================
        // Concrete floor slab
        const [fl0, fl1] = [planProject(0, 80), planProject(100, 0)];
        drawRoundedRect(
          ctx,
          fl0[0],
          fl0[1],
          fl1[0] - fl0[0],
          fl1[1] - fl0[1],
          4
        );
        ctx.fillStyle = "#171C26";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.16)";
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Zone floor fills
        const [ch0, ch1] = [planProject(0, 80), planProject(20, 0)];
        ctx.fillStyle = "rgba(56, 189, 248, 0.08)";
        ctx.fillRect(ch0[0], ch0[1], ch1[0] - ch0[0], ch1[1] - ch0[1]);
        ctx.strokeStyle = "rgba(125, 211, 252, 0.35)";
        ctx.strokeRect(ch0[0], ch0[1], ch1[0] - ch0[0], ch1[1] - ch0[1]);

        const [hv0, hv1] = [planProject(80, 80), planProject(100, 0)];
        ctx.fillStyle = "rgba(217, 119, 6, 0.07)";
        ctx.fillRect(hv0[0], hv0[1], hv1[0] - hv0[0], hv1[1] - hv0[1]);
        ctx.strokeStyle = "rgba(251, 191, 36, 0.32)";
        ctx.strokeRect(hv0[0], hv0[1], hv1[0] - hv0[0], hv1[1] - hv0[1]);

        // Architectural 5m floor grid
        ctx.strokeStyle = "rgba(255,255,255,0.04)";
        ctx.lineWidth = 0.8;
        for (let gx = 5; gx < 100; gx += 5) {
          const [p1, p2] = [planProject(gx, 80), planProject(gx, 0)];
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }
        for (let gy = 10; gy < 80; gy += 10) {
          const [p1, p2] = [planProject(0, gy), planProject(100, gy)];
          ctx.beginPath();
          ctx.moveTo(p1[0], p1[1]);
          ctx.lineTo(p2[0], p2[1]);
          ctx.stroke();
        }

        // Cross-aisle yellow lane markings + left distance ruler
        const rulerLabels: [number, string][] = [
          [80, "80m Rear"],
          [40, "40m Mid"],
          [0, "0m Dock"],
        ];
        for (const [cy, lbl] of rulerLabels) {
          const [l1, l2] = [planProject(0, cy), planProject(100, cy)];
          ctx.save();
          ctx.strokeStyle = "rgba(250, 204, 21, 0.25)";
          ctx.lineWidth = 1.2;
          ctx.setLineDash([7, 6]);
          ctx.beginPath();
          ctx.moveTo(l1[0], l1[1]);
          ctx.lineTo(l2[0], l2[1]);
          ctx.stroke();
          ctx.restore();

          ctx.fillStyle = "#94A3B8";
          ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.textAlign = "right";
          ctx.textBaseline = "middle";
          ctx.fillText(lbl, l1[0] - 8, l1[1]);
        }

        // Top zone banners
        const zoneHeaders: [string, number, string, string][] = [
          ["COLD ROOM (A01–A04)", 10, "rgba(125,211,252,0.45)", "#BAE6FD"],
          ["STANDARD AMBIENT (A05–A16)", 50, "rgba(255,255,255,0.18)", "#E4E4E7"],
          ["HEAVY / BULK (A17–A20)", 90, "rgba(251,191,36,0.4)", "#FDE68A"],
        ];
        for (const [txt, zx, brd, fg] of zoneHeaders) {
          const [zxPx] = planProject(zx, 80);
          drawPill(ctx, zxPx, 18, txt, "#121822", brd, fg);
        }

        // Clickable A01..A20 aisle header buttons
        for (let i = 0; i < 20; i++) {
          const aNum = i + 1;
          const ax = 5.0 * (i + 0.5);
          const [hx] = planProject(ax, 80);
          const hy = 44;
          const isBlk = blockedSet.has(aNum);
          drawPill(
            ctx,
            hx,
            hy,
            isBlk ? `A${String(aNum).padStart(2, "0")} ✕` : `A${String(aNum).padStart(2, "0")}`,
            isBlk ? "rgba(185, 28, 28, 0.92)" : "rgba(30, 41, 59, 0.9)",
            isBlk ? "#FCA5A5" : "rgba(148, 163, 184, 0.38)",
            isBlk ? "#FEE2E2" : "#CBD5E1",
            "700 9px ui-monospace, SFMono-Regular, Menlo, monospace"
          );
          const [p1, p2] = [toCssPt(hx - 15, hy - 9), toCssPt(hx + 15, hy + 9)];
          hits.push({
            kind: "aisle",
            aisleNum: aNum,
            x1: p1[0],
            y1: p1[1],
            x2: p2[0],
            y2: p2[1],
            cx: hx,
            cy: hy,
          });
        }

        // Dispatch Dock at bottom
        const [dk0, dk1] = [planProject(35, 0), planProject(65, -7.5)];
        drawRoundedRect(ctx, dk0[0], dk0[1], dk1[0] - dk0[0], dk1[1] - dk0[1], 4);
        ctx.fillStyle = "#1E293B";
        ctx.fill();
        ctx.strokeStyle = "#2DD4BF";
        ctx.lineWidth = 1.4;
        ctx.stroke();

        ctx.fillStyle = "#F4F4F5";
        ctx.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(
          "DISPATCH DOCK · BAY DOORS D1–D4 (0m)",
          (dk0[0] + dk1[0]) / 2,
          (dk0[1] + dk1[1]) / 2
        );

        // Edges (Corridor conductance / flow / blocked hazards)
        for (const pe of layoutIndex.preEdges) {
          const cond =
            layoutCompare === "static"
              ? 1.0
              : currentFrame.edge_conductivities[pe.idx] ?? 1.0;
          const flux = Math.abs(currentFrame.edge_fluxes[pe.idx] ?? 0);
          const loadRatio = flux / pe.capacity;
          const isBlocked =
            pe.blocked || (pe.aisleNum !== null && blockedSet.has(pe.aisleNum));

          if (isBlocked) {
            ctx.save();
            ctx.strokeStyle = "#EF4444";
            ctx.lineWidth = 3.2;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(pe.px1, pe.py1);
            ctx.lineTo(pe.px2, pe.py2);
            ctx.stroke();
            ctx.restore();
            continue;
          }

          const dNorm = Math.max(0.15, Math.min(2.5, cond));
          const isHighway = layoutCompare === "morphoslot" && dNorm > 1.25;
          const isBusy = loadRatio > 0.85;
          const strokeColor = isBusy
            ? "#F59E0B"
            : isHighway
            ? "#2DD4BF"
            : layer2D === "flow" && dNorm > 1.05
            ? "#5EEAD4"
            : "#3F4756";
          const strokeW = isHighway ? 1.4 + dNorm * 1.8 : isBusy ? 2.8 : 1.2;

          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeW;
          ctx.beginPath();
          ctx.moveTo(pe.px1, pe.py1);
          ctx.lineTo(pe.px2, pe.py2);
          ctx.stroke();

          if ((isHighway || isBusy) && flux > 8) {
            const speed = 0.45 + Math.min(0.85, flux / 220);
            for (let k = 0; k < 2; k++) {
              const p = (tSec * speed + pe.idx * 0.17 + k * 0.5) % 1;
              const qRaw = currentFrame.edge_fluxes[pe.idx] ?? 0;
              const t = qRaw >= 0 ? p : 1 - p;
              const fx = pe.px1 + (pe.px2 - pe.px1) * t;
              const fy = pe.py1 + (pe.py2 - pe.py1) * t;
              ctx.beginPath();
              ctx.arc(fx, fy, 2.3, 0, Math.PI * 2);
              ctx.fillStyle = isBusy ? "#FDE68A" : "#99F6E4";
              ctx.fill();
            }
          }
        }

        // Double-sided rectangular bay racks along left & right sides of each aisle
        const rackW = Math.max(4.5, PLAN_SCALE_X * 0.72);
        const rackH = Math.max(12, PLAN_SCALE_Y * 3.8);

        for (const n of layoutIndex.bayNodes) {
          const bIdx = layoutIndex.bayIdxMap.get(n.node_id) ?? 0;
          const isSel = selectedBayId === n.node_id;
          const hotSum = metricStats.bayHotTotals[bIdx] ?? 0;
          const costVal = currentFrame.bay_costs[bIdx] ?? 0;
          const loadVal = currentFrame.bay_loads[bIdx] ?? 0;

          let fillColor = "#475569";
          if (layer2D === "demand") {
            fillColor = palletDemandColors(
              hotSum,
              metricStats.maxBayTotalHot,
              n.zone_type,
              isSel
            ).top;
          } else if (layer2D === "cost") {
            const span = Math.max(metricStats.maxCost - metricStats.minCost, 1e-6);
            fillColor = costRampColor((costVal - metricStats.minCost) / span);
          } else {
            const ratio = Math.min(1, loadVal / Math.max(metricStats.maxLoad, 1));
            fillColor = palletDemandColors(
              ratio * 100,
              100,
              n.zone_type,
              isSel
            ).top;
          }

          const [cx, cy] = planProject(n.x_m, n.y_m);
          const leftRx = cx - PLAN_SCALE_X * 1.45 - rackW / 2;
          const rightRx = cx + PLAN_SCALE_X * 1.45 - rackW / 2;
          const topRy = cy - rackH / 2;

          for (const rx of [leftRx, rightRx]) {
            drawRoundedRect(ctx, rx, topRy, rackW, rackH, 1.5);
            ctx.fillStyle = fillColor;
            ctx.fill();
            ctx.strokeStyle = isSel ? "#FFFFFF" : "rgba(15, 23, 42, 0.75)";
            ctx.lineWidth = isSel ? 1.6 : 0.7;
            ctx.stroke();
          }

          if (isSel) {
            drawRoundedRect(
              ctx,
              leftRx - 2.5,
              topRy - 2.5,
              rightRx + rackW - leftRx + 5,
              rackH + 5,
              3
            );
            ctx.strokeStyle = "#5EEAD4";
            ctx.lineWidth = 1.6;
            ctx.stroke();
            drawPill(ctx, cx, topRy - 11, n.node_id, "#0F766E", "#FFFFFF", "#FFFFFF");
          }

          const [p1, p2] = [
            toCssPt(leftRx - 2, topRy - 2),
            toCssPt(rightRx + rackW + 2, topRy + rackH + 2),
          ];
          hits.push({
            kind: "bay",
            bayId: n.node_id,
            x1: p1[0],
            y1: p1[1],
            x2: p2[0],
            y2: p2[1],
            cx,
            cy,
          });
        }

        // Move trails + 2D Forklifts
        if (layoutCompare === "morphoslot" && animateMoves) {
          for (const mv of preparedMoves) {
            const isFoc = focusedMoveSeq === mv.moveSeq;
            const [x1, y1] = planProject(mv.fromX, mv.fromY);
            const [x2, y2] = planProject(mv.toX, mv.toY);
            ctx.save();
            ctx.strokeStyle = isFoc ? "#FDE047" : "rgba(244, 244, 245, 0.25)";
            ctx.lineWidth = isFoc ? 2.2 : 1.0;
            if (!isFoc) ctx.setLineDash([4, 3]);
            ctx.beginPath();
            if (mv.isSameBay) {
              ctx.arc(x1, y1, isFoc ? 10 : 6, 0, Math.PI * 2);
            } else {
              const mx = (x1 + x2) / 2;
              const my = (y1 + y2) / 2 - 18;
              ctx.moveTo(x1, y1);
              ctx.quadraticCurveTo(mx, my, x2, y2);
            }
            ctx.stroke();
            ctx.restore();
          }

          const activeFleet =
            focusedMoveSeq !== null
              ? preparedMoves.slice(0, 1)
              : preparedMoves.slice(0, 3);
          activeFleet.forEach((mv, fIdx) => {
            const cycleSec = Math.max(3.2, mv.totalLengthM / 18);
            const prog = ((tSec + fIdx * 1.35) / cycleSec) % 1;
            const sample = samplePolylineAt(mv.waypoints, prog);
            drawPlanForklift(
              ctx,
              sample.x,
              sample.y,
              sample.angleRad,
              mv.skuId,
              tSec * 1.8 + fIdx
            );
          });
        }
      }

      ctx.restore();
      hitRegionsRef.current = hits;
      raf = requestAnimationFrame(renderFrame);
    };

    raf = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [
    layoutIndex,
    currentFrame,
    floorView,
    layoutCompare,
    layer2D,
    blockedAisles,
    selectedBayId,
    animateMoves,
    preparedMoves,
    focusedMoveSeq,
    metricStats,
  ]);

  const findHitAt = (clientX: number, clientY: number): HitRegion | null => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const lx = clientX - rect.left;
    const ly = clientY - rect.top;
    // Check aisle headers first (top priority)
    for (let i = hitRegionsRef.current.length - 1; i >= 0; i--) {
      const h = hitRegionsRef.current[i];
      if (h.kind === "aisle" && lx >= h.x1 && lx <= h.x2 && ly >= h.y1 && ly <= h.y2) {
        return h;
      }
    }
    for (let i = hitRegionsRef.current.length - 1; i >= 0; i--) {
      const h = hitRegionsRef.current[i];
      if (h.kind === "bay" && lx >= h.x1 && lx <= h.x2 && ly >= h.y1 && ly <= h.y2) {
        return h;
      }
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origPanX: cameraRef.current.panX,
      origPanY: cameraRef.current.panY,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (d.active) {
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (Math.hypot(dx, dy) > 5) {
        d.moved = true;
      }
      if (d.moved) {
        cameraRef.current.panX = d.origPanX + dx;
        cameraRef.current.panY = d.origPanY + dy;
        setHoverTarget(null);
        return;
      }
    }

    const hit = findHitAt(e.clientX, e.clientY);
    const rect = containerRef.current?.getBoundingClientRect();
    if (!hit || !rect) {
      if (hoverTarget) setHoverTarget(null);
      return;
    }
    const tx = Math.min(Math.max(e.clientX - rect.left + 14, 12), rect.width - 230);
    const ty = Math.min(Math.max(e.clientY - rect.top - 14, 12), rect.height - 105);

    if (hit.kind === "aisle") {
      setHoverTarget((prev) =>
        prev?.kind === "aisle" && prev.aisleNum === hit.aisleNum
          ? prev
          : { kind: "aisle", aisleNum: hit.aisleNum, x: tx, y: ty }
      );
    } else {
      setHoverTarget((prev) =>
        prev?.kind === "bay" && prev.bayId === hit.bayId
          ? prev
          : { kind: "bay", bayId: hit.bayId, x: tx, y: ty }
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) return;
    const hit = findHitAt(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.kind === "aisle") {
      onToggleAisleBlock(hit.aisleNum);
    } else {
      onSelectBay(hit.bayId);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    adjustZoom(e.deltaY < 0 ? 0.2 : -0.2);
  };

  const hoveredBayNode =
    hoverTarget?.kind === "bay" && hoverTarget.bayId
      ? layoutIndex.nodeById.get(hoverTarget.bayId) ?? null
      : null;
  const hoveredBayIdx =
    hoverTarget?.kind === "bay" && hoverTarget.bayId
      ? layoutIndex.bayIdxMap.get(hoverTarget.bayId)
      : undefined;
  const hoveredBayHot =
    hoveredBayIdx !== undefined
      ? metricStats.activeHotMatrix[hoveredBayIdx] ?? [0, 0, 0]
      : [0, 0, 0];

  return (
    <div>
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onMouseLeave={() => {
          dragRef.current.active = false;
          setHoverTarget(null);
        }}
        className="relative bg-[#0F131A] h-[440px] sm:h-[520px] w-full overflow-hidden select-none"
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className={`w-full h-full block ${
            hoverTarget ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
          }`}
        />

        {/* Top-Right Camera HUD */}
        <div className="absolute top-3 right-3 z-20 flex items-center gap-1 rounded-md bg-zinc-950/85 backdrop-blur-sm border border-zinc-700/80 p-1 text-zinc-200 shadow-lg">
          <button
            type="button"
            title="Zoom out"
            onClick={() => adjustZoom(-0.25)}
            className="p-1 rounded hover:bg-zinc-800 transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="px-1.5 text-[10.5px] font-mono font-semibold text-zinc-300 w-10 text-center">
            {zoomPct}%
          </span>
          <button
            type="button"
            title="Zoom in"
            onClick={() => adjustZoom(0.25)}
            className="p-1 rounded hover:bg-zinc-800 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Reset camera view"
            onClick={resetCamera}
            className="p-1 rounded hover:bg-zinc-800 transition-colors border-l border-zinc-800 ml-0.5 pl-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Bottom-Left Interactive Hint */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 z-10 hidden sm:flex items-center gap-2 px-2.5 py-1 rounded bg-zinc-950/75 border border-zinc-800 text-[10px] text-zinc-400">
          <span>Click any rack bay to inspect</span>
          <span>·</span>
          <span>Click A01–A20 to block/unblock</span>
          <span>·</span>
          <span>Drag to pan · Ctrl+Scroll to zoom</span>
        </div>

        {/* Floating Tooltip */}
        {hoverTarget && (
          <div
            style={{ left: hoverTarget.x, top: hoverTarget.y }}
            className="pointer-events-none absolute z-30 w-56 rounded-md bg-zinc-950/95 border border-zinc-700 px-3 py-2 text-[11px] text-zinc-200 shadow-xl"
          >
            {hoverTarget.kind === "aisle" && hoverTarget.aisleNum ? (
              <div>
                <div className="font-mono font-bold text-white">
                  Aisle A{String(hoverTarget.aisleNum).padStart(2, "0")}
                </div>
                <div className="text-[10.5px] text-zinc-300 mt-0.5">
                  {blockedAisles.includes(hoverTarget.aisleNum)
                    ? "Currently CLOSED. Click to reopen this aisle."
                    : "Open aisle. Click to simulate an aisle blockage."}
                </div>
              </div>
            ) : (
              hoveredBayNode &&
              hoveredBayIdx !== undefined && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-white">
                      {formatBayTitle(hoveredBayNode.node_id)}
                    </span>
                    <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-zinc-800 text-teal-300 font-medium">
                      {formatZoneShort(hoveredBayNode.zone_type)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Travel Cost (C_l):</span>
                    <span className="font-mono text-teal-300 font-semibold">
                      {currentFrame.bay_costs[hoveredBayIdx]?.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400">
                    <span>Corridor Load (w_l):</span>
                    <span className="font-mono text-zinc-100">
                      {currentFrame.bay_loads[hoveredBayIdx]?.toFixed(1)} picks
                    </span>
                  </div>
                  <div className="flex justify-between text-zinc-400 pt-1 border-t border-zinc-800">
                    <span>Shelf Picks (G / M / H):</span>
                    <span className="font-mono text-amber-300 font-semibold">
                      {hoveredBayHot[0].toFixed(0)} / {hoveredBayHot[1].toFixed(0)} /{" "}
                      {hoveredBayHot[2].toFixed(0)}
                    </span>
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </div>

      {/* Always-Visible Tailored Visual Legend */}
      <div className="px-4 py-2.5 bg-[#161B23] text-zinc-300 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#F59E0B] border border-amber-200/70 inline-block" />
            High-Demand Pallet
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#14B8A6] border border-teal-200/60 inline-block" />
            Medium-Demand Pallet
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-[#5B6472] border border-white/20 inline-block" />
            Slow / Quiet Stock
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-[#2DD4BF] inline-block" />
            Active Fast Corridor
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-1 rounded-full bg-[#F59E0B] inline-block" />
            Congested Aisle
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 border-b-2 border-dashed border-red-500 inline-block" />
            Blocked Aisle
          </span>
        </div>
        {layoutCompare === "morphoslot" && animateMoves && (
          <span className="inline-flex items-center gap-1.5 text-amber-200 font-medium">
            <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 border border-white inline-block" />
            Forklift Relocating Hot SKU
          </span>
        )}
      </div>
    </div>
  );
};
