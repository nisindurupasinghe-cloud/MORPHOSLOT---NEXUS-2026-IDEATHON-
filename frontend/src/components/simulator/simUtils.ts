import {
  SlottingMove,
  TimelineFrame,
  TimelineSimResponse,
} from "../../types";

export const DEFAULT_PICKER_SPEED_MPS = 1.2;

// Virtual coordinate space for 2.5D isometric warehouse projection
export const ISO_BASE_W = 1060;
export const ISO_BASE_H = 620;

// Virtual coordinate space for 2D architectural blueprint
export const PLAN_BASE_W = 1020;
export const PLAN_BASE_H = 540;
export const PLAN_PAD_LEFT = 76;
export const PLAN_PAD_RIGHT = 34;
export const PLAN_PAD_TOP = 64;
export const PLAN_PAD_BOTTOM = 68;
export const PLAN_SCALE_X = (PLAN_BASE_W - PLAN_PAD_LEFT - PLAN_PAD_RIGHT) / 100;
export const PLAN_SCALE_Y = (PLAN_BASE_H - PLAN_PAD_TOP - PLAN_PAD_BOTTOM) / 80;

/**
 * Calibrated isometric projection mapping warehouse (x in 0..100m, y in -8..86m, z in 0..32)
 * into a centered 1060x620 virtual canvas with generous margins for dock trailers, rear headers, and 3-tier racks.
 */
export function isoProject(x: number, y: number, z = 0): [number, number] {
  const u = x - 50;
  const v = y - 38;
  const ix = 528 + u * 5.25 + v * 3.15;
  const iy = 326 - v * 2.7 + u * 1.32 - z;
  return [ix, iy];
}

export function planProject(x: number, y: number): [number, number] {
  return [
    PLAN_PAD_LEFT + x * PLAN_SCALE_X,
    PLAN_PAD_TOP + (80 - y) * PLAN_SCALE_Y,
  ];
}

export function slotIdToBayNode(slotId: string): string {
  const parts = slotId.split("-");
  if (parts.length < 2) return "";
  return `B_${parts[0].replace(/^A/, "")}_${parts[1]}`;
}

export function slotIdToLevel(slotId: string): "G" | "M" | "H" | "" {
  const parts = slotId.split("-");
  if (parts.length < 4) return "";
  const ch = parts[3].charAt(0);
  if (ch === "G" || ch === "M" || ch === "H") return ch;
  return "";
}

export function formatBayTitle(bayId: string): string {
  const m = /^B_(\d+)_(\d+)$/.exec(bayId);
  if (!m) return bayId;
  return `Aisle ${m[1]} · Bay ${m[2]}`;
}

export function formatZoneLabel(zoneType: string | null | undefined): string {
  if (zoneType === "CHILLED") return "Cold Room (2–4°C)";
  if (zoneType === "AMBIENT_HEAVY") return "Heavy / Bulk";
  if (zoneType === "DOCK") return "Dispatch Dock";
  return "Standard Ambient";
}

export function formatZoneShort(zoneType: string | null | undefined): string {
  if (zoneType === "CHILLED") return "Cold Room";
  if (zoneType === "AMBIENT_HEAVY") return "Heavy / Bulk";
  if (zoneType === "DOCK") return "Dock";
  return "Standard";
}

export function describeAisleBalance(gini: number): {
  label: string;
  tone: "good" | "moderate" | "uneven";
} {
  if (gini < 0.28) return { label: "Well Balanced", tone: "good" };
  if (gini < 0.42) return { label: "Moderate Spread", tone: "moderate" };
  return { label: "Uneven Traffic", tone: "uneven" };
}

export interface PalletColorSpec {
  top: string;
  left: string;
  right: string;
  edge: string;
  glow: string | null;
  heatNorm: number;
}

/**
 * Perceptual pallet & shelf-tier color ramp:
 * - Quiet / cold stock stays in natural industrial zone tones (cool blue-grey, cardboard slate, warm timber)
 * - Medium-demand stock transitions to rich teal (#14B8A6 -> #2DD4BF)
 * - Peak high-velocity movers glow warm gold-amber (#F59E0B -> #FDE047) so stranded hot SKUs pop immediately.
 */
export function palletDemandColors(
  hot: number,
  maxHot: number,
  zoneType: string | null,
  isSelected: boolean
): PalletColorSpec {
  const norm = Math.max(0, Math.min(1, hot / Math.max(maxHot, 1e-6)));
  if (isSelected) {
    return {
      top: "#5EEAD4",
      left: "#0F766E",
      right: "#115E59",
      edge: "#FFFFFF",
      glow: "rgba(94, 234, 212, 0.55)",
      heatNorm: norm,
    };
  }

  if (norm >= 0.72) {
    const f = (norm - 0.72) / 0.28;
    const h = Math.round(40 + f * 6);
    const lTop = Math.round(58 + f * 12);
    return {
      top: `hsl(${h}, 92%, ${lTop}%)`,
      left: `hsl(${h}, 85%, ${lTop - 13}%)`,
      right: `hsl(${h}, 82%, ${lTop - 22}%)`,
      edge: "rgba(254, 240, 138, 0.65)",
      glow: `rgba(245, 158, 11, ${(0.25 + f * 0.35).toFixed(2)})`,
      heatNorm: norm,
    };
  }

  if (norm >= 0.25) {
    const f = (norm - 0.25) / 0.47;
    const lTop = Math.round(44 + f * 14);
    return {
      top: `hsl(173, ${Math.round(52 + f * 24)}%, ${lTop}%)`,
      left: `hsl(173, ${Math.round(50 + f * 22)}%, ${lTop - 11}%)`,
      right: `hsl(173, ${Math.round(48 + f * 20)}%, ${lTop - 20}%)`,
      edge: "rgba(153, 246, 228, 0.38)",
      glow: f > 0.5 ? `rgba(45, 212, 191, ${(f * 0.24).toFixed(2)})` : null,
      heatNorm: norm,
    };
  }

  if (zoneType === "CHILLED") {
    return {
      top: "#537188",
      left: "#3B5366",
      right: "#2B3E4D",
      edge: "rgba(148, 197, 219, 0.28)",
      glow: null,
      heatNorm: norm,
    };
  }
  if (zoneType === "AMBIENT_HEAVY") {
    return {
      top: "#7A6A56",
      left: "#5C4F3F",
      right: "#443A2E",
      edge: "rgba(217, 179, 130, 0.26)",
      glow: null,
      heatNorm: norm,
    };
  }
  return {
    top: "#5B6472",
    left: "#434B57",
    right: "#313842",
    edge: "rgba(255, 255, 255, 0.16)",
    glow: null,
    heatNorm: norm,
  };
}

const COST_STOPS: [number, [number, number, number]][] = [
  [0.0, [94, 234, 212]], // fast / low cost
  [0.38, [20, 184, 166]], // mid-fast
  [0.72, [100, 116, 139]], // medium
  [1.0, [217, 119, 6]], // high cost / congested
];

export function costRampColor(tRaw: number): string {
  const t = Math.max(0, Math.min(1, tRaw));
  for (let i = 0; i < COST_STOPS.length - 1; i++) {
    const [t0, c0] = COST_STOPS[i];
    const [t1, c1] = COST_STOPS[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / Math.max(t1 - t0, 1e-6);
      const r = Math.round(c0[0] + f * (c1[0] - c0[0]));
      const g = Math.round(c0[1] + f * (c1[1] - c0[1]));
      const b = Math.round(c0[2] + f * (c1[2] - c0[2]));
      return `rgb(${r}, ${g}, ${b})`;
    }
  }
  return "rgb(217, 119, 6)";
}

/**
 * Orthogonal warehouse forklift path using front (y=0), middle (y=40), and rear (y=80) cross-aisles.
 */
export function orthogonalAisleWaypoints(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { waypoints: [number, number][]; totalLengthM: number } {
  let waypoints: [number, number][];
  if (Math.abs(x1 - x2) < 0.5) {
    waypoints = [
      [x1, y1],
      [x2, y2],
    ];
  } else {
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
    waypoints = [
      [x1, y1],
      [x1, bestCy],
      [x2, bestCy],
      [x2, y2],
    ];
  }
  let totalLengthM = 0;
  for (let i = 1; i < waypoints.length; i++) {
    totalLengthM += Math.hypot(
      waypoints[i][0] - waypoints[i - 1][0],
      waypoints[i][1] - waypoints[i - 1][1]
    );
  }
  return { waypoints, totalLengthM };
}

export function samplePolylineAt(
  waypoints: [number, number][],
  progressRaw: number
): { x: number; y: number; angleRad: number; completed: [number, number][] } {
  if (waypoints.length === 0) {
    return { x: 50, y: 0, angleRad: 0, completed: [] };
  }
  if (waypoints.length === 1) {
    return {
      x: waypoints[0][0],
      y: waypoints[0][1],
      angleRad: 0,
      completed: [waypoints[0]],
    };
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
    return {
      x: waypoints[0][0],
      y: waypoints[0][1],
      angleRad: 0,
      completed: [waypoints[0]],
    };
  }
  const targetDist = p * total;
  let acc = 0;
  const completed: [number, number][] = [waypoints[0]];
  for (let i = 0; i < segLens.length; i++) {
    const seg = segLens[i];
    if (acc + seg >= targetDist) {
      const f = seg > 1e-6 ? (targetDist - acc) / seg : 0;
      const dx = waypoints[i + 1][0] - waypoints[i][0];
      const dy = waypoints[i + 1][1] - waypoints[i][1];
      const x = waypoints[i][0] + f * dx;
      const y = waypoints[i][1] + f * dy;
      const angleRad = Math.atan2(dy, dx);
      completed.push([x, y]);
      return { x, y, angleRad, completed };
    }
    acc += seg;
    completed.push(waypoints[i + 1]);
  }
  const prev = waypoints[waypoints.length - 2];
  const last = waypoints[waypoints.length - 1];
  return {
    x: last[0],
    y: last[1],
    angleRad: Math.atan2(last[1] - prev[1], last[0] - prev[0]),
    completed: waypoints,
  };
}

export interface NightStory {
  badge: string;
  tone: "neutral" | "amber" | "teal" | "red";
  headline: string;
  detail: string;
}

export function buildNightStory(
  frame: TimelineFrame,
  metadata: TimelineSimResponse["metadata"],
  blockedAisles: number[],
  layoutCompare: "morphoslot" | "static"
): NightStory {
  const staticM = frame.metrics.static_abc_distance_m;
  const morphM = frame.metrics.morphoslot_distance_m;
  const savedM = Math.max(0, staticM - morphM);
  const savedPct = staticM > 0 ? (savedM / staticM) * 100 : 0;
  const movesUsed = frame.metrics.moves_used;

  if (layoutCompare === "static") {
    return {
      badge: "Baseline Comparison",
      tone: "neutral",
      headline: `Viewing Static ABC (Unadapted Layout) on Night ${frame.night_day}`,
      detail: `Slots stay frozen from Day 1. Bright gold/teal boxes in rear aisles show fast-moving items stranded far from the Dispatch Dock (${staticM.toFixed(1)} m avg walk vs ${morphM.toFixed(1)} m with MORPHOSLOT).`,
    };
  }

  if (blockedAisles.length > 0) {
    const aisleTags = blockedAisles
      .map((a) => `A${String(a).padStart(2, "0")}`)
      .join(", ");
    return {
      badge: "Aisle Closure Active",
      tone: "red",
      headline: `${aisleTags} blocked — traffic rerouted around hazard`,
      detail: `MORPHOSLOT detects the closure, steers corridor flow onto open parallel aisles, and executes ${movesUsed} safe relocations so pick walks drop to ${morphM.toFixed(1)} m (${savedPct.toFixed(1)}% shorter than Static ABC).`,
    };
  }

  if (frame.is_seasonal_flip) {
    return {
      badge: "Seasonal Demand Flip",
      tone: "amber",
      headline: `Night ${frame.night_day}: Customer demand just shifted across product families`,
      detail: `Newly surging SKUs are currently sitting in deep racks. Watch MORPHOSLOT conduct ${movesUsed} targeted forklift moves tonight while keeping cold-room and weight locks 100% intact.`,
    };
  }

  if (frame.night_day < metadata.seasonal_flip_night) {
    return {
      badge: "Steady Operations",
      tone: "neutral",
      headline: `Night ${frame.night_day}: Pre-shift optimization pulling top sellers forward`,
      detail: `High-velocity SKUs move from high/rear racks into dock-adjacent Ground (Golden Zone) bays, cutting average pick walks by ${savedM.toFixed(1)} m (${savedPct.toFixed(1)}%) with ${movesUsed} moves.`,
    };
  }

  return {
    badge: "Post-Flip Adaptation",
    tone: "teal",
    headline: `Night ${frame.night_day}: Warehouse reshaped around the new seasonal winners`,
    detail: `Slime-mould corridor highways now connect the Dispatch Dock directly to hot bays. Average walk is ${morphM.toFixed(1)} m (${savedPct.toFixed(1)}% shorter than Static ABC) with zero zone violations.`,
  };
}

export function exportMovesToCsv(moves: SlottingMove[], nightDay: number): void {
  const headers = [
    "move_seq",
    "action_type",
    "aisle_order",
    "sku_id",
    "from_slot_id",
    "to_slot_id",
    "swap_partner_sku_id",
    "moves_consumed",
    "projected_horizon_saving",
    "zone_check_passed",
  ];
  const rows = moves.map((m) =>
    [
      m.move_seq,
      m.action_type,
      m.aisle_order,
      m.sku_id,
      m.from_slot_id,
      m.to_slot_id,
      m.swap_partner_sku_id ?? "",
      m.moves_consumed,
      m.projected_horizon_saving,
      m.zone_check_passed,
    ].join(",")
  );
  const csv = [headers.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `morphoslot_night_${String(nightDay).padStart(2, "0")}_moves.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
