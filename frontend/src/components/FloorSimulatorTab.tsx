import React, { useCallback, useEffect, useMemo, useState } from "react";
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
  HelpCircle,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Truck,
  X,
} from "lucide-react";
import {
  TimelineFrame,
  TimelineLayoutNode,
  TimelineSimParams,
  TimelineSimResponse,
} from "../types";
import {
  BayInspectorPanel,
  InspectorTabMode,
} from "./simulator/BayInspectorPanel";
import { OrderRaceCanvas } from "./simulator/OrderRaceCanvas";
import {
  DEFAULT_PICKER_SPEED_MPS,
  buildNightStory,
  describeAisleBalance,
} from "./simulator/simUtils";
import {
  FloorViewMode,
  Layer2DMetric,
  LayoutCompareMode,
  WarehouseFloorCanvas,
} from "./simulator/WarehouseFloorCanvas";

interface FloorSimulatorTabProps {
  timeline: TimelineSimResponse | null;
  params: TimelineSimParams;
  loading: boolean;
  error: string | null;
  onParamsChange: (next: TimelineSimParams) => void;
  onRunTimeline: (override?: TimelineSimParams) => Promise<void>;
}

type SimMode = "timelapse" | "race";
type ChartMetricMode = "walk" | "perishable";

interface TrajectoryChartPanelProps {
  trajectorySeries: {
    night: number;
    static_abc: number;
    coi: number;
    morphoslot: number;
    perish_static: number;
    perish_morph: number;
  }[];
  chartMetric: ChartMetricMode;
  onChartMetricChange: (mode: ChartMetricMode) => void;
  numNights: number;
  seasonalFlipNight: number;
  currentNight: number;
  onSelectNight: (nightNum: number) => void;
}

function computeNiceAxis(
  minVal: number,
  maxVal: number,
  step: number,
  clampRange?: [number, number]
): { domain: [number, number]; ticks: number[] } {
  const safeStep = Math.max(step, 1);
  let lo = Math.floor(minVal / safeStep) * safeStep;
  let hi = Math.ceil(maxVal / safeStep) * safeStep;
  if (hi <= lo) {
    hi = lo + safeStep;
  }
  if (clampRange) {
    lo = Math.max(clampRange[0], lo);
    hi = Math.min(clampRange[1], hi);
    if (hi <= lo) {
      hi = Math.min(clampRange[1], lo + safeStep);
    }
  }
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += safeStep) {
    ticks.push(Number(v.toFixed(4)));
  }
  return { domain: [lo, hi], ticks };
}

function formatSigned(val: number, decimals = 1): string {
  const threshold = 0.5 * Math.pow(10, -decimals);
  const normalized = Math.abs(val) < threshold ? 0 : val;
  if (normalized > 0) return `+${normalized.toFixed(decimals)}`;
  return normalized.toFixed(decimals);
}

const TrajectoryChartPanel: React.FC<TrajectoryChartPanelProps> = React.memo(
  ({
    trajectorySeries,
    chartMetric,
    onChartMetricChange,
    numNights,
    seasonalFlipNight,
    currentNight,
    onSelectNight,
  }) => {
    const axisSpec = useMemo(() => {
      if (trajectorySeries.length === 0) {
        return chartMetric === "walk"
          ? { domain: [240, 310] as [number, number], ticks: [240, 260, 280, 300, 310] }
          : { domain: [20, 100] as [number, number], ticks: [20, 40, 60, 80, 100] };
      }
      if (chartMetric === "perishable") {
        const vals = trajectorySeries.flatMap((d) => [
          d.perish_static,
          d.perish_morph,
        ]);
        return computeNiceAxis(
          Math.min(...vals) - 3,
          Math.max(...vals) + 3,
          10,
          [0, 100]
        );
      }
      const vals = trajectorySeries.flatMap((d) => [
        d.static_abc,
        d.coi,
        d.morphoslot,
      ]);
      const minV = Math.min(...vals);
      const maxV = Math.max(...vals);
      const step = maxV - minV < 20 ? 5 : 10;
      return computeNiceAxis(minV - 2, maxV + 2, step);
    }, [trajectorySeries, chartMetric]);

    return (
      <div className="lg:col-span-7 bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-900">
              {chartMetric === "walk"
                ? `Pick Walk Distance (Night 1 → ${numNights})`
                : `Perishables in Prime Zone (Night 1 → ${numNights})`}
            </h3>
            <p className="text-xs text-zinc-500">
              Click any night on the chart to jump directly to that frame · Flip at Night{" "}
              {seasonalFlipNight}
            </p>
          </div>
          <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => onChartMetricChange("walk")}
              className={`px-2.5 py-1 rounded-[4px] ${
                chartMetric === "walk"
                  ? "bg-white text-zinc-900 font-semibold shadow-sm"
                  : "text-zinc-600"
              }`}
            >
              Walk Distance
            </button>
            <button
              type="button"
              onClick={() => onChartMetricChange("perishable")}
              className={`px-2.5 py-1 rounded-[4px] ${
                chartMetric === "perishable"
                  ? "bg-white text-zinc-900 font-semibold shadow-sm"
                  : "text-zinc-600"
              }`}
            >
              Perishable Share
            </button>
          </div>
        </div>

        <div className="h-72 flex-1 min-h-[250px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={trajectorySeries}
              margin={{ top: 10, right: 16, left: 0, bottom: 12 }}
              onClick={(state) => {
                if (state && state.activeLabel !== undefined) {
                  const n = Number(state.activeLabel);
                  if (Number.isFinite(n)) onSelectNight(n);
                }
              }}
              style={{ cursor: "pointer" }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#E4E7EC" />
              <XAxis
                dataKey="night"
                tick={{ fontSize: 11, fill: "#71717A" }}
                tickFormatter={(v) => `N${v}`}
              />
              <YAxis
                domain={axisSpec.domain}
                ticks={axisSpec.ticks}
                tick={{ fontSize: 11, fill: "#71717A" }}
                unit={chartMetric === "walk" ? " m" : "%"}
                width={54}
              />
              <Tooltip
                formatter={(val: number) =>
                  chartMetric === "walk"
                    ? `${val.toFixed(2)} m`
                    : `${val.toFixed(1)}%`
                }
                labelFormatter={(l) => `Night ${l} (click to inspect)`}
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
              <ReferenceLine x={currentNight} stroke="#18181B" strokeWidth={1.6} />

              {chartMetric === "walk" && (
                <Line
                  key="static_abc"
                  type="monotone"
                  dataKey="static_abc"
                  name="Static ABC"
                  stroke="#A1A1AA"
                  strokeDasharray="4 3"
                  strokeWidth={1.8}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {chartMetric === "walk" && (
                <Line
                  key="coi"
                  type="monotone"
                  dataKey="coi"
                  name="Demand COI"
                  stroke="#52525B"
                  strokeWidth={1.8}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {chartMetric === "walk" && (
                <Line
                  key="morphoslot"
                  type="monotone"
                  dataKey="morphoslot"
                  name="MORPHOSLOT"
                  stroke="#0F766E"
                  strokeWidth={2.5}
                  dot={{ r: 2.5 }}
                  isAnimationActive={false}
                />
              )}
              {chartMetric === "perishable" && (
                <Line
                  key="perish_static"
                  type="monotone"
                  dataKey="perish_static"
                  name="Static ABC"
                  stroke="#A1A1AA"
                  strokeDasharray="4 3"
                  strokeWidth={1.8}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {chartMetric === "perishable" && (
                <Line
                  key="perish_morph"
                  type="monotone"
                  dataKey="perish_morph"
                  name="MORPHOSLOT"
                  stroke="#0F766E"
                  strokeWidth={2.5}
                  dot={{ r: 2.5 }}
                  isAnimationActive={false}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  }
);

export const FloorSimulatorTab: React.FC<FloorSimulatorTabProps> = ({
  timeline,
  params,
  loading,
  error,
  onParamsChange,
  onRunTimeline,
}) => {
  const [simMode, setSimMode] = useState<SimMode>("timelapse");
  const [floorView, setFloorView] = useState<FloorViewMode>("25d");
  const [layoutCompare, setLayoutCompare] =
    useState<LayoutCompareMode>("morphoslot");
  const [layer2D, setLayer2D] = useState<Layer2DMetric>("demand");
  const [inspectorTab, setInspectorTab] = useState<InspectorTabMode>("rack");
  const [chartMetric, setChartMetric] = useState<ChartMetricMode>("walk");
  const [optionsOpen, setOptionsOpen] = useState<boolean>(false);
  const [guideOpen, setGuideOpen] = useState<boolean>(false);

  // Mode 1: Multi-Night Playback State
  const [nightIdx, setNightIdx] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<1 | 2>(1);
  const [animateMoves, setAnimateMoves] = useState<boolean>(true);
  const [selectedBayId, setSelectedBayId] = useState<string>("B_10_01");
  const [focusRequest, setFocusRequest] = useState<{
    bayId: string;
    seq: number;
  } | null>(null);
  const [focusedMoveSeq, setFocusedMoveSeq] = useState<number | null>(null);

  // Mode 2: S-Shape Picker Race State
  const [selectedOrderIdx, setSelectedOrderIdx] = useState<number>(0);
  const [racePlaying, setRacePlaying] = useState<boolean>(false);
  const [raceTimeSec, setRaceTimeSec] = useState<number>(0);
  const [raceSpeed, setRaceSpeed] = useState<1 | 2 | 4>(2);
  const [highlightedSkuId, setHighlightedSkuId] = useState<string | null>(null);

  // Initialize playback when new timeline loads
  useEffect(() => {
    if (!timeline || timeline.frames.length === 0) return;
    setNightIdx(timeline.frames.length - 1);
    setIsPlaying(false);
    setFocusedMoveSeq(null);
    setSelectedOrderIdx(0);
    setRacePlaying(false);
    setRaceTimeSec(0);
    setHighlightedSkuId(null);
  }, [timeline]);

  // Multi-night auto-playback timer
  useEffect(() => {
    if (!isPlaying || !timeline || timeline.frames.length === 0) return;
    const intervalMs = Math.round(950 / playSpeed);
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

  // Keyboard shortcuts (Space = Play/Pause, Left/Right = Step Night)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (!timeline || timeline.frames.length === 0) return;

      if (e.code === "Space") {
        e.preventDefault();
        if (simMode === "timelapse") {
          if (nightIdx >= timeline.frames.length - 1 && !isPlaying) {
            setNightIdx(0);
          }
          setIsPlaying((p) => !p);
        } else {
          setRacePlaying((p) => !p);
        }
      } else if (simMode === "timelapse" && e.code === "ArrowLeft") {
        e.preventDefault();
        setIsPlaying(false);
        setNightIdx((n) => Math.max(0, n - 1));
      } else if (simMode === "timelapse" && e.code === "ArrowRight") {
        e.preventDefault();
        setIsPlaying(false);
        setNightIdx((n) => Math.min(timeline.frames.length - 1, n + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [simMode, timeline, nightIdx, isPlaying]);

  const currentFrame: TimelineFrame | null = useMemo(() => {
    if (!timeline || timeline.frames.length === 0) return null;
    return timeline.frames[Math.min(nightIdx, timeline.frames.length - 1)];
  }, [timeline, nightIdx]);

  const layoutMaps = useMemo(() => {
    if (!timeline) {
      return {
        nodeById: new Map<string, TimelineLayoutNode>(),
        bayIndex: new Map<string, number>(),
      };
    }
    const nodeById = new Map<string, TimelineLayoutNode>();
    for (const n of timeline.layout.nodes) nodeById.set(n.node_id, n);
    const bayIndex = new Map<string, number>();
    timeline.layout.bay_node_ids.forEach((id, i) => bayIndex.set(id, i));
    return { nodeById, bayIndex };
  }, [timeline]);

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
      perish_static: fr.metrics.perishable_golden_static_pct,
      perish_morph: fr.metrics.perishable_golden_morphoslot_pct,
    }));
  }, [timeline]);

  const activeOrder = useMemo(() => {
    if (!timeline || timeline.sample_orders.length === 0) return null;
    return timeline.sample_orders[
      Math.min(selectedOrderIdx, timeline.sample_orders.length - 1)
    ];
  }, [timeline, selectedOrderIdx]);

  const pickerSpeedMps =
    timeline?.metadata.picker_speed_mps ?? DEFAULT_PICKER_SPEED_MPS;

  const raceTotals = useMemo(() => {
    if (!activeOrder) return { staticSec: 1, morphSec: 1, maxSec: 1 };
    const staticSec =
      activeOrder.static_route.distance_m / Math.max(pickerSpeedMps, 0.1);
    const morphSec =
      activeOrder.morphoslot_route.distance_m / Math.max(pickerSpeedMps, 0.1);
    return {
      staticSec,
      morphSec,
      maxSec: Math.max(staticSec, morphSec, 1),
    };
  }, [activeOrder, pickerSpeedMps]);

  useEffect(() => {
    if (simMode !== "race" || !racePlaying || !activeOrder) return;
    let raf = 0;
    let last = performance.now();
    let accDt = 0;
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
      last = now;
      accDt += dt;
      if (accDt >= 0.035) {
        const step = accDt * 15 * raceSpeed;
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

  const handleSelectBayAndFocus = useCallback((bayId: string) => {
    setSelectedBayId(bayId);
    setFocusRequest((prev) => ({ bayId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const handleFocusMove = useCallback(
    (moveSeq: number | null, targetBayId?: string) => {
      setFocusedMoveSeq(moveSeq);
      if (targetBayId) {
        setSelectedBayId(targetBayId);
        setFocusRequest((prev) => ({
          bayId: targetBayId,
          seq: (prev?.seq ?? 0) + 1,
        }));
      }
    },
    []
  );

  const selectedBayNode = layoutMaps.nodeById.get(selectedBayId) ?? null;
  const selectedBayIdx = layoutMaps.bayIndex.get(selectedBayId);
  const selectedBayCost =
    currentFrame && selectedBayIdx !== undefined
      ? currentFrame.bay_costs[selectedBayIdx] ?? null
      : null;
  const selectedBayHot: [number, number, number] =
    currentFrame && selectedBayIdx !== undefined
      ? (layoutCompare === "static" && currentFrame.static_bay_level_hot
          ? currentFrame.static_bay_level_hot[selectedBayIdx]
          : currentFrame.bay_level_hot[selectedBayIdx]) ?? [0, 0, 0]
      : [0, 0, 0];
  const selectedBayOcc: [number, number, number] =
    currentFrame && selectedBayIdx !== undefined
      ? currentFrame.bay_level_occ[selectedBayIdx] ?? [0, 0, 0]
      : [0, 0, 0];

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

  const nightStory = useMemo(() => {
    if (!timeline || !currentFrame) return null;
    return buildNightStory(
      currentFrame,
      timeline.metadata,
      params.blocked_aisles,
      layoutCompare
    );
  }, [timeline, currentFrame, params.blocked_aisles, layoutCompare]);

  const operationalImpact = useMemo(() => {
    if (!timeline || !currentFrame) return null;
    const m = currentFrame.metrics;
    const orders = m.order_count ?? timeline.metadata.orders_per_night;
    const totalStaticM =
      m.total_static_distance_m ?? m.static_abc_distance_m * orders;
    const totalMorphM =
      m.total_morphoslot_distance_m ?? m.morphoslot_distance_m * orders;
    const savedTonightM = Math.max(0, totalStaticM - totalMorphM);
    const savedKm = savedTonightM / 1000;
    const savedMin = savedTonightM / Math.max(pickerSpeedMps, 0.1) / 60;
    const walkPctDiff =
      ((m.morphoslot_distance_m - m.static_abc_distance_m) /
        Math.max(m.static_abc_distance_m, 1)) *
      100;
    const perishGainPts =
      m.perishable_golden_morphoslot_pct - m.perishable_golden_static_pct;
    const balance = describeAisleBalance(m.aisle_gini_morphoslot);

    return {
      orders,
      savedKm,
      savedMin,
      walkPctDiff,
      perishGainPts,
      balance,
    };
  }, [timeline, currentFrame, pickerSpeedMps]);

  const scaleOrders =
    timeline && timeline.metadata.num_skus === params.num_skus
      ? timeline.metadata.orders_per_night
      : params.orders_per_night;
  const matchingFrame =
    currentFrame && timeline && timeline.metadata.num_skus === params.num_skus
      ? currentFrame
      : null;

  return (
    <div className="space-y-4 tabular-nums">
      {/* Unified Top Control Bar */}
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
              Warehouse Time-Lapse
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
              Order Picker Race
            </button>
          </div>

          {/* Right: View + Layout Compare + Scenario + Guide + Settings */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {simMode === "timelapse" && (
              <>
                <div
                  role="group"
                  aria-label="Floor projection"
                  className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium"
                >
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
                    2.5D Digital Twin
                  </button>
                  <button
                    type="button"
                    onClick={() => setFloorView("2d")}
                    className={`px-2.5 py-1 rounded-[5px] transition-colors ${
                      floorView === "2d"
                        ? "bg-white text-zinc-900 font-semibold shadow-sm"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    2D Floor Plan
                  </button>
                </div>

                <div
                  role="group"
                  aria-label="Layout comparison"
                  className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium"
                >
                  <button
                    type="button"
                    onClick={() => setLayoutCompare("morphoslot")}
                    className={`px-2.5 py-1 rounded-[5px] transition-colors ${
                      layoutCompare === "morphoslot"
                        ? "bg-teal-700 text-white font-semibold shadow-sm"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    MORPHOSLOT
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayoutCompare("static")}
                    className={`px-2.5 py-1 rounded-[5px] transition-colors ${
                      layoutCompare === "static"
                        ? "bg-zinc-900 text-white font-semibold shadow-sm"
                        : "text-zinc-600 hover:text-zinc-900"
                    }`}
                  >
                    Static ABC
                  </button>
                </div>
              </>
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
                <option value="normal">Normal Operations</option>
                <option value="surge30">+30% Peak Surge</option>
                <option value="blocked10">Blocked Aisle A10</option>
              </select>
            </label>

            <button
              type="button"
              aria-expanded={guideOpen}
              onClick={() => setGuideOpen((g) => !g)}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border transition-colors ${
                guideOpen
                  ? "bg-teal-700 text-white border-teal-700"
                  : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50"
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              Guide
            </button>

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
              Settings
            </button>
          </div>
        </div>

        {/* Always-Visible Interactive Scale Note */}
        <div className="pt-2 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2 py-0.5 rounded bg-zinc-100 border border-zinc-200 font-mono font-semibold text-zinc-800">
              Interactive Scale: {params.num_skus.toLocaleString()} SKUs ·{" "}
              {scaleOrders} ord/n
            </span>
            <span>
              {params.num_skus >= 4000 ? (
                <>
                  Full 4,000-SKU facility density (single-seed interactive replay at{" "}
                  {scaleOrders} ord/n vs. 320 ord/n in Live Sidecar &amp; 30-seed medians
                  in Benchmarks)
                  {matchingFrame
                    ? ` — Night ${matchingFrame.night_day}: ${matchingFrame.metrics.morphoslot_distance_m.toFixed(0)} m walk, ${matchingFrame.metrics.perishable_golden_morphoslot_pct.toFixed(0)}% perishable prime, ${matchingFrame.metrics.aisle_gini_morphoslot.toFixed(2)} Gini.`
                    : "."}
                </>
              ) : (
                <>
                  Lighter interactive replay vs. 4,000 SKUs · 320 ord/n in Live Sidecar
                  &amp; Benchmarks — more open-slot slack yields shorter walks, higher
                  perishable prime share, and higher aisle Gini
                  {matchingFrame
                    ? ` (Night ${matchingFrame.night_day}: ${matchingFrame.metrics.morphoslot_distance_m.toFixed(0)} m, ${matchingFrame.metrics.perishable_golden_morphoslot_pct.toFixed(0)}%, ${matchingFrame.metrics.aisle_gini_morphoslot.toFixed(2)}).`
                    : "."}
                </>
              )}
            </span>
          </div>
        </div>

        {/* 30-Second Plain-English Guide Strip */}
        {guideOpen && (
          <div className="pt-3 border-t border-zinc-100 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-md bg-zinc-50 border border-zinc-200 p-3">
              <div className="font-semibold text-zinc-900 mb-1">
                1. What the Colors Mean
              </div>
              <p className="text-[11.5px] text-zinc-600 leading-relaxed">
                Bright <strong className="text-amber-700">gold</strong> and{" "}
                <strong className="text-teal-700">teal</strong> pallets are high-demand items.
                Compare <strong>Static ABC</strong> vs <strong>MORPHOSLOT</strong> to see hot items
                move from distant rear/high racks down to the dock-adjacent Ground Golden Zone.
              </p>
            </div>
            <div className="rounded-md bg-zinc-50 border border-zinc-200 p-3">
              <div className="font-semibold text-zinc-900 mb-1">
                2. How Slime-Mould Flow Works
              </div>
              <p className="text-[11.5px] text-zinc-600 leading-relaxed">
                Glowing floor particles show active corridor traffic from the Dispatch Dock.
                Click any aisle header (<strong>A01–A20</strong>) to simulate a blocked aisle—traffic
                and forklift moves instantly reroute around it while keeping Cold Room &amp; weight locks 100% safe.
              </p>
            </div>
            <div className="rounded-md bg-zinc-50 border border-zinc-200 p-3">
              <div className="font-semibold text-zinc-900 mb-1">
                3. Compare on Sample Orders
              </div>
              <p className="text-[11.5px] text-zinc-600 leading-relaxed">
                Switch to <strong>Order Picker Race</strong> to watch two pickers walk the exact same
                customer order side-by-side (Static ABC vs MORPHOSLOT), or search any SKU/Bay in the
                inspector and export the forklift move CSV.
              </p>
            </div>
          </div>
        )}

        {/* Collapsible Scale, Budget & Noise Settings */}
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
                  <option value={2000}>2,000 (Medium)</option>
                  <option value={4000}>4,000 (Full Facility)</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-1.5 text-[11px]">
                <span className="text-zinc-500 font-medium">Nightly Move Limit</span>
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
                  <option value={15}>15 moves/night</option>
                  <option value={25}>25 moves/night</option>
                  <option value={40}>40 moves/night</option>
                </select>
              </label>

              <label className="inline-flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-md px-2.5 py-1.5 text-[11px]">
                <span className="text-zinc-500 font-medium">Barcode Noise</span>
                <select
                  value={params.missing_id_rate}
                  disabled={loading}
                  onChange={(e) => {
                    const next = {
                      ...params,
                      missing_id_rate: Number(e.target.value),
                    };
                    onParamsChange(next);
                    void onRunTimeline(next);
                  }}
                  className="bg-transparent font-mono font-semibold text-zinc-900 focus:outline-none"
                >
                  <option value={0}>0% Clean</option>
                  <option value={0.03}>3% Realistic Legacy</option>
                  <option value={0.15}>15% Degraded Stress</option>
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
              {loading ? "Simulating…" : "Re-run Simulation"}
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

      {!timeline && !error && (
        <div className="space-y-4">
          <div className="rounded-lg border border-zinc-200 bg-white px-4 py-3 flex items-center gap-2.5 text-xs text-zinc-700 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <RefreshCw className="w-4 h-4 animate-spin text-teal-700 shrink-0" />
            <span>
              Running 20-night warehouse timeline simulation…{" "}
              <span className="text-zinc-400">(initial cold start takes ~3s)</span>
            </span>
          </div>
          <div className="h-[520px] rounded-lg bg-[#0F131A] border border-zinc-800 animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 animate-pulse">
            <div className="lg:col-span-7 h-72 rounded-lg bg-white border border-zinc-200" />
            <div className="lg:col-span-5 h-72 rounded-lg bg-white border border-zinc-200" />
          </div>
        </div>
      )}

      {/* =====================================================================
          MODE 1: MULTI-NIGHT WAREHOUSE TIME-LAPSE
         ===================================================================== */}
      {timeline && currentFrame && simMode === "timelapse" && (
        <div className="space-y-4">
          {/* Plain-English Contextual Story Banner */}
          {nightStory && (
            <div
              className={`rounded-lg border px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                nightStory.tone === "amber"
                  ? "bg-amber-50/70 border-amber-200 text-amber-950"
                  : nightStory.tone === "red"
                  ? "bg-red-50/70 border-red-200 text-red-950"
                  : nightStory.tone === "teal"
                  ? "bg-teal-50/60 border-teal-200 text-teal-950"
                  : "bg-white border-zinc-200 text-zinc-800"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                    nightStory.tone === "amber"
                      ? "bg-amber-200/80 text-amber-950"
                      : nightStory.tone === "red"
                      ? "bg-red-200/80 text-red-950"
                      : nightStory.tone === "teal"
                      ? "bg-teal-700 text-white"
                      : "bg-zinc-200 text-zinc-800"
                  }`}
                >
                  {nightStory.badge}
                </span>
                <span className="font-semibold">{nightStory.headline}</span>
                <span className="text-[11.5px] opacity-85">{nightStory.detail}</span>
              </div>
              <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                Synthetic ~8,000 m² simulation
              </span>
            </div>
          )}

          {/* Main Digital Twin Viewport Card */}
          <div className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
            {/* Viewport Header */}
            <div className="px-4 py-2.5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-900">
                  Night {currentFrame.night_day} of {timeline.metadata.num_nights}
                </h2>
                <span className="text-[11px] text-zinc-500">
                  Showing{" "}
                  <strong className="text-zinc-800">
                    {layoutCompare === "morphoslot"
                      ? "MORPHOSLOT Adapted Layout"
                      : "Static ABC Baseline"}
                  </strong>
                </span>
                {loading && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-100 text-[10.5px] text-zinc-700 font-medium">
                    <RefreshCw className="w-3 h-3 animate-spin text-teal-700" />
                    Recalculating…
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
                        { id: "demand", label: "Pick Demand" },
                        { id: "cost", label: "Travel Cost" },
                        { id: "flow", label: "Corridor Flow" },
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

                {layoutCompare === "morphoslot" && (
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
                    Forklifts ({approvedMoves.length})
                  </button>
                )}
              </div>
            </div>

            {params.blocked_aisles.length > 0 && (
              <div className="px-4 py-1.5 bg-red-50/70 border-b border-red-200/80 flex flex-wrap items-center gap-2 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-red-800">
                  <AlertOctagon className="w-3.5 h-3.5" />
                  Blocked Aisles (click to reopen):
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

            {/* High-DPI Interactive Warehouse Canvas */}
            <WarehouseFloorCanvas
              nodes={timeline.layout.nodes}
              edges={timeline.layout.edges}
              currentFrame={currentFrame}
              floorView={floorView}
              layoutCompare={layoutCompare}
              layer2D={layer2D}
              blockedAisles={params.blocked_aisles}
              selectedBayId={selectedBayId}
              animateMoves={animateMoves}
              approvedMoves={approvedMoves}
              focusedMoveSeq={focusedMoveSeq}
              focusRequest={focusRequest}
              onSelectBay={setSelectedBayId}
              onToggleAisleBlock={toggleAisleBlock}
            />

            {/* Playback Transport + Milestones */}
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

                {/* Milestone Quick-Jumps */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {milestones.map((ms) => (
                    <button
                      key={ms.label}
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setNightIdx(ms.idx);
                      }}
                      className={`px-2 py-1 rounded border font-mono transition-colors ${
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
          </div>

          {/* Scope Reconciliation Subtitle + 4-Card Practical Operational Impact Strip */}
          {operationalImpact && (
            <div className="space-y-2">
              <div className="text-[11px] text-zinc-500 flex flex-wrap items-center justify-between gap-2 px-0.5">
                <span>
                  Interactive single-seed replay · Seed {timeline.metadata.seed} ·{" "}
                  {timeline.metadata.num_skus.toLocaleString()} SKUs ·{" "}
                  {operationalImpact.orders} orders/night @ {pickerSpeedMps} m/s
                </span>
                <span className="text-zinc-400">
                  Full 4,000-SKU 30-seed medians in Benchmarks
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white rounded-lg border border-zinc-200 p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="text-[11px] font-medium text-zinc-500">
                  Avg Walk / Order (Night {currentFrame.night_day})
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-xl font-bold font-mono text-zinc-900">
                    {currentFrame.metrics.morphoslot_distance_m.toFixed(1)} m
                  </span>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      operationalImpact.walkPctDiff < -0.05
                        ? "text-teal-700"
                        : operationalImpact.walkPctDiff > 0.05
                        ? "text-red-700"
                        : "text-zinc-500"
                    }`}
                  >
                    {formatSigned(operationalImpact.walkPctDiff, 1)}% vs Static
                  </span>
                </div>
                <div className="text-[10.5px] text-zinc-400 mt-1">
                  Static ABC baseline: {currentFrame.metrics.static_abc_distance_m.toFixed(1)} m
                </div>
              </div>

              <div className="bg-white rounded-lg border border-zinc-200 p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="text-[11px] font-medium text-zinc-500">
                  Est. Walking Saved Tonight
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span
                    className={`text-xl font-bold font-mono ${
                      operationalImpact.savedKm > 0
                        ? "text-teal-800"
                        : "text-zinc-700"
                    }`}
                  >
                    {operationalImpact.savedKm.toFixed(2)} km
                  </span>
                  <span className="text-xs font-mono font-semibold text-zinc-700">
                    ~{operationalImpact.savedMin.toFixed(0)} min
                  </span>
                </div>
                <div className="text-[10.5px] text-zinc-400 mt-1">
                  Simulated across {operationalImpact.orders} orders @ {pickerSpeedMps} m/s
                </div>
              </div>

              <div className="bg-white rounded-lg border border-zinc-200 p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="text-[11px] font-medium text-zinc-500">
                  Perishables in Prime Zone
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-xl font-bold font-mono text-zinc-900">
                    {currentFrame.metrics.perishable_golden_morphoslot_pct.toFixed(1)}%
                  </span>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      operationalImpact.perishGainPts > 0.05
                        ? "text-teal-700"
                        : operationalImpact.perishGainPts < -0.05
                        ? "text-red-700"
                        : "text-zinc-500"
                    }`}
                  >
                    {formatSigned(operationalImpact.perishGainPts, 1)} pts
                  </span>
                </div>
                <div className="text-[10.5px] text-zinc-400 mt-1">
                  {currentFrame.metrics.zone_violations} cold-room / weight violations
                </div>
              </div>

              <div className="bg-white rounded-lg border border-zinc-200 p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.03)]">
                <div className="text-[11px] font-medium text-zinc-500">
                  Forklift Budget &amp; Aisle Balance
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="text-xl font-bold font-mono text-zinc-900">
                    {currentFrame.metrics.moves_used}/{timeline.metadata.move_budget}
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      operationalImpact.balance.tone === "good"
                        ? "text-teal-700"
                        : operationalImpact.balance.tone === "moderate"
                        ? "text-amber-700"
                        : "text-red-700"
                    }`}
                  >
                    {operationalImpact.balance.label}
                  </span>
                </div>
                <div className="text-[10.5px] text-zinc-400 mt-1">
                  Aisle concentration Gini: {currentFrame.metrics.aisle_gini_morphoslot.toFixed(3)}
                </div>
              </div>
            </div>
            </div>
          )}

          {/* Lower Split: Interactive Trajectory Chart + Actionable Bay Inspector */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <TrajectoryChartPanel
              trajectorySeries={trajectorySeries}
              chartMetric={chartMetric}
              onChartMetricChange={setChartMetric}
              numNights={timeline.metadata.num_nights}
              seasonalFlipNight={timeline.metadata.seasonal_flip_night}
              currentNight={currentFrame.night_day}
              onSelectNight={(n) => {
                setIsPlaying(false);
                setNightIdx(Math.max(0, Math.min(timeline.frames.length - 1, n - 1)));
              }}
            />

            <BayInspectorPanel
              timeline={timeline}
              currentFrame={currentFrame}
              selectedBayId={selectedBayId}
              selectedBayNode={selectedBayNode}
              selectedBayCost={selectedBayCost}
              selectedBayHot={selectedBayHot}
              selectedBayOcc={selectedBayOcc}
              layoutCompare={layoutCompare}
              blockedAisles={params.blocked_aisles}
              approvedMoves={approvedMoves}
              focusedMoveSeq={focusedMoveSeq}
              inspectorTab={inspectorTab}
              onInspectorTabChange={setInspectorTab}
              onSelectBayAndFocus={handleSelectBayAndFocus}
              onFocusMove={handleFocusMove}
              onToggleAisleBlock={toggleAisleBlock}
            />
          </div>
        </div>
      )}

      {/* =====================================================================
          MODE 2: SYNCHRONIZED BEFORE-VS-AFTER S-SHAPE PICKER RACE
         ===================================================================== */}
      {timeline && simMode === "race" && activeOrder && (
        <div className="space-y-4">
          {/* Order Selector & Race Transport Bar */}
          <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Order Dropdown + Prev/Next */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-zinc-900">
                  Customer Order
                </span>
                <button
                  type="button"
                  aria-label="Previous order"
                  disabled={selectedOrderIdx <= 0}
                  onClick={() => {
                    setSelectedOrderIdx((i) => Math.max(0, i - 1));
                    setRacePlaying(false);
                    setRaceTimeSec(0);
                    setHighlightedSkuId(null);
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
                    setHighlightedSkuId(null);
                  }}
                  className="border border-zinc-200 bg-zinc-50 rounded-md px-2.5 py-1.5 text-xs font-mono font-semibold text-zinc-900 focus:outline-none"
                >
                  {timeline.sample_orders.map((ord, idx) => (
                    <option key={ord.order_id} value={idx}>
                      {ord.order_id} · {ord.sku_count} items (
                      {ord.distance_saved_m >= 0
                        ? `saved ${ord.distance_saved_m.toFixed(0)}m`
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
                    setHighlightedSkuId(null);
                  }}
                  className="p-1.5 rounded-md border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Plain-English Comparison Summary */}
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
                <span
                  className={`px-2 py-0.5 rounded border font-mono font-semibold ${
                    activeOrder.distance_saved_m > 0.05
                      ? "bg-teal-50 border-teal-200 text-teal-800"
                      : activeOrder.distance_saved_m < -0.05
                      ? "bg-red-50 border-red-200 text-red-800"
                      : "bg-zinc-100 border-zinc-200 text-zinc-700"
                  }`}
                >
                  {activeOrder.distance_saved_m > 0.05
                    ? `-${activeOrder.distance_saved_m.toFixed(1)} m (-${activeOrder.distance_saved_pct.toFixed(1)}%)`
                    : activeOrder.distance_saved_m < -0.05
                    ? `+${Math.abs(activeOrder.distance_saved_m).toFixed(1)} m (+${Math.abs(activeOrder.distance_saved_pct).toFixed(1)}%)`
                    : "0.0 m (0.0%)"}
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
              <span className="text-[11px] font-mono text-zinc-500 w-24">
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
              <span className="hidden sm:inline text-[11px] text-zinc-500">
                Walking speed {pickerSpeedMps} m/s · Illustrative single-order S-shape replay · full 30-seed warehouse medians in Benchmarks
              </span>
            </div>
          </section>

          {/* Split-Screen Canvas Race */}
          <OrderRaceCanvas
            order={activeOrder}
            blockedAisles={params.blocked_aisles}
            raceTimeSec={raceTimeSec}
            pickerSpeedMps={pickerSpeedMps}
            highlightedSkuId={highlightedSkuId}
          />

          {/* Interactive SKU-by-SKU Relocation Comparison Table */}
          <section className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <div>
                <h3 className="text-xs font-semibold text-zinc-900">
                  Order {activeOrder.order_id} · Where Each Item Was Picked (
                  {activeOrder.relocated_sku_count}/{activeOrder.sku_count} relocated)
                </h3>
                <p className="text-[11px] text-zinc-500">
                  Hover or click any row to spotlight that SKU on both warehouse maps above.
                </p>
              </div>
              <span className="text-[11px] text-zinc-400">
                Aggregate slot simulation · no worker tracking
              </span>
            </div>

            <div className="overflow-x-auto border border-zinc-200 rounded-md">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 text-zinc-600 border-b border-zinc-200">
                  <tr>
                    <th className="py-2 px-3">SKU</th>
                    <th className="py-2 px-3">Storage Rule</th>
                    <th className="py-2 px-3">Static ABC Slot</th>
                    <th className="py-2 px-3">MORPHOSLOT Slot</th>
                    <th className="py-2 px-3 text-right">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 font-mono">
                  {activeOrder.sku_comparison.map((row) => {
                    const isSpot = highlightedSkuId === row.sku_id;
                    return (
                      <tr
                        key={row.sku_id}
                        onMouseEnter={() => setHighlightedSkuId(row.sku_id)}
                        onMouseLeave={() => setHighlightedSkuId(null)}
                        onClick={() =>
                          setHighlightedSkuId((prev) =>
                            prev === row.sku_id ? null : row.sku_id
                          )
                        }
                        className={`cursor-pointer transition-colors ${
                          isSpot ? "bg-amber-50/90" : "hover:bg-zinc-50"
                        }`}
                      >
                        <td className="py-1.5 px-3 font-semibold text-zinc-900">
                          {row.sku_id}
                        </td>
                        <td className="py-1.5 px-3 text-zinc-600 font-sans">
                          {row.temp_zone === "CHILLED" ? "Cold Room" : "Ambient"}
                          {row.expiry_sensitive ? " · Expiry" : ""}
                        </td>
                        <td className="py-1.5 px-3 text-zinc-600">
                          {row.static_slot_id}
                        </td>
                        <td className="py-1.5 px-3 text-zinc-900 font-semibold">
                          {row.morph_slot_id}
                        </td>
                        <td className="py-1.5 px-3 text-right font-sans">
                          {row.relocated ? (
                            <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 text-[10.5px] font-semibold">
                              Relocated ({row.static_level}→{row.morph_level})
                            </span>
                          ) : (
                            <span className="text-zinc-400 text-[11px]">
                              Unchanged
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
