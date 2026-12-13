import React, { useMemo, useState } from "react";
import {
  AlertOctagon,
  ArrowRight,
  Download,
  MapPin,
  Search,
  ShieldCheck,
  Truck,
} from "lucide-react";
import {
  BayShelfSlot,
  SlottingMove,
  TimelineFrame,
  TimelineLayoutNode,
  TimelineSimResponse,
} from "../../types";
import {
  exportMovesToCsv,
  formatBayTitle,
  formatZoneShort,
  slotIdToBayNode,
  slotIdToLevel,
} from "./simUtils";
import { LayoutCompareMode } from "./WarehouseFloorCanvas";

export type InspectorTabMode = "rack" | "moves";

interface BayInspectorPanelProps {
  timeline: TimelineSimResponse;
  currentFrame: TimelineFrame;
  selectedBayId: string;
  selectedBayNode: TimelineLayoutNode | null;
  selectedBayCost: number | null;
  selectedBayHot: [number, number, number];
  selectedBayOcc: [number, number, number];
  layoutCompare: LayoutCompareMode;
  blockedAisles: number[];
  approvedMoves: SlottingMove[];
  focusedMoveSeq: number | null;
  inspectorTab: InspectorTabMode;
  onInspectorTabChange: (tab: InspectorTabMode) => void;
  onSelectBayAndFocus: (bayId: string) => void;
  onFocusMove: (moveSeq: number | null, targetBayId?: string) => void;
  onToggleAisleBlock: (aisleNum: number) => void;
}

interface SearchHit {
  bayId: string;
  label: string;
  sublabel: string;
}

export const BayInspectorPanel: React.FC<BayInspectorPanelProps> = ({
  timeline,
  currentFrame,
  selectedBayId,
  selectedBayNode,
  selectedBayCost,
  selectedBayHot,
  selectedBayOcc,
  layoutCompare,
  blockedAisles,
  approvedMoves,
  focusedMoveSeq,
  inspectorTab,
  onInspectorTabChange,
  onSelectBayAndFocus,
  onFocusMove,
  onToggleAisleBlock,
}) => {
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [moveFilter, setMoveFilter] = useState<string>("");

  const activeInventoryMap = useMemo(() => {
    if (layoutCompare === "static" && timeline.bay_inventory_initial) {
      return timeline.bay_inventory_initial;
    }
    return timeline.bay_inventory_final;
  }, [layoutCompare, timeline]);

  const selectedBayInventory = activeInventoryMap[selectedBayId];

  // Quick search index across bays, aisles, and top SKU slots
  const searchResults = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim().toUpperCase();
    if (!q) return [];
    const hits: SearchHit[] = [];
    const seen = new Set<string>();

    // 1. Match aisle shorthand like "A10" or "10"
    const aisleMatch = /^A?(\d{1,2})$/.exec(q);
    if (aisleMatch) {
      const aNum = Number(aisleMatch[1]);
      if (aNum >= 1 && aNum <= 20) {
        const bayId = `B_${String(aNum).padStart(2, "0")}_01`;
        hits.push({
          bayId,
          label: `Aisle ${String(aNum).padStart(2, "0")} · Front Bay 01`,
          sublabel: `Jump to ${bayId}`,
        });
        seen.add(bayId);
      }
    }

    // 2. Match bay node IDs (e.g. B_05_03)
    for (const n of timeline.layout.nodes) {
      if (n.kind !== "bay") continue;
      if (
        n.node_id.toUpperCase().includes(q) ||
        formatBayTitle(n.node_id).toUpperCase().includes(q)
      ) {
        if (!seen.has(n.node_id)) {
          hits.push({
            bayId: n.node_id,
            label: formatBayTitle(n.node_id),
            sublabel: `${n.node_id} · ${formatZoneShort(n.zone_type)}`,
          });
          seen.add(n.node_id);
          if (hits.length >= 6) return hits;
        }
      }
    }

    // 3. Match SKUs inside bay inventory & current night moves
    for (const mv of approvedMoves) {
      if (mv.sku_id.toUpperCase().includes(q)) {
        const toBay = slotIdToBayNode(mv.to_slot_id);
        if (toBay && !seen.has(`${mv.sku_id}-${toBay}`)) {
          hits.push({
            bayId: toBay,
            label: `${mv.sku_id} → ${formatBayTitle(toBay)}`,
            sublabel: `Night ${currentFrame.night_day} move (${mv.from_slot_id} → ${mv.to_slot_id})`,
          });
          seen.add(`${mv.sku_id}-${toBay}`);
          if (hits.length >= 6) return hits;
        }
      }
    }

    for (const [bayId, tiers] of Object.entries(activeInventoryMap)) {
      for (const lvl of ["G", "M", "H"] as const) {
        for (const item of tiers[lvl] as BayShelfSlot[]) {
          if (item.sku_id.toUpperCase().includes(q)) {
            hits.push({
              bayId,
              label: `${item.sku_id} · ${formatBayTitle(bayId)}`,
              sublabel: `Shelf ${lvl} · ${item.eff_picks.toFixed(1)} picks`,
            });
            if (hits.length >= 6) return hits;
          }
        }
      }
    }

    return hits;
  }, [searchQuery, timeline.layout.nodes, activeInventoryMap, approvedMoves, currentFrame.night_day]);

  const bayMovesThisNight = useMemo(() => {
    return approvedMoves.filter(
      (m) =>
        slotIdToBayNode(m.from_slot_id) === selectedBayId ||
        slotIdToBayNode(m.to_slot_id) === selectedBayId
    );
  }, [approvedMoves, selectedBayId]);

  const filteredMoves = useMemo(() => {
    const q = moveFilter.trim().toUpperCase();
    if (!q) return approvedMoves;
    return approvedMoves.filter(
      (m) =>
        m.sku_id.toUpperCase().includes(q) ||
        m.from_slot_id.toUpperCase().includes(q) ||
        m.to_slot_id.toUpperCase().includes(q)
    );
  }, [approvedMoves, moveFilter]);

  const bayAisleNum = selectedBayNode?.aisle_num ?? null;
  const isBayAisleBlocked =
    bayAisleNum !== null && blockedAisles.includes(bayAisleNum);

  return (
    <div className="lg:col-span-5 bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-4 flex flex-col">
      {/* Quick Search Bar */}
      <div className="relative mb-3">
        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Find SKU, Bay (B_10_01), or Aisle (A10)…"
          className="w-full pl-8 pr-3 py-1.5 rounded-md border border-zinc-200 bg-zinc-50 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-teal-600"
        />
        {searchResults.length > 0 && (
          <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-md border border-zinc-200 bg-white shadow-lg divide-y divide-zinc-100 max-h-56 overflow-y-auto">
            {searchResults.map((hit, idx) => (
              <button
                key={`${hit.bayId}-${idx}`}
                type="button"
                onClick={() => {
                  onSelectBayAndFocus(hit.bayId);
                  setSearchQuery("");
                }}
                className="w-full px-3 py-2 text-left hover:bg-teal-50/70 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-900 truncate">
                    {hit.label}
                  </div>
                  <div className="text-[10.5px] text-zinc-500 truncate">
                    {hit.sublabel}
                  </div>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Bay Header + Direct Aisle Block Action */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-zinc-200 mb-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="text-xs font-bold text-zinc-900">
              {formatBayTitle(selectedBayId)}
            </span>
            <span className="font-mono text-[10px] text-zinc-400">
              ({selectedBayId})
            </span>
            {selectedBayNode && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 border border-zinc-200 font-medium">
                {formatZoneShort(selectedBayNode.zone_type)}
              </span>
            )}
          </div>
          {selectedBayCost !== null && (
            <div className="text-[10.5px] text-zinc-500 mt-0.5">
              Travel Cost C<sub>l</sub>:{" "}
              <span className="font-mono font-semibold text-zinc-800">
                {selectedBayCost.toFixed(2)}
              </span>{" "}
              · Coordinate ({selectedBayNode?.x_m ?? 0}m, {selectedBayNode?.y_m ?? 0}m)
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {bayAisleNum !== null && (
            <button
              type="button"
              onClick={() => onToggleAisleBlock(bayAisleNum)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-semibold border transition-colors ${
                isBayAisleBlocked
                  ? "bg-red-50 text-red-800 border-red-300 hover:bg-red-100"
                  : "bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50"
              }`}
            >
              <AlertOctagon className="w-3 h-3" />
              {isBayAisleBlocked
                ? `Unblock A${String(bayAisleNum).padStart(2, "0")}`
                : `Block A${String(bayAisleNum).padStart(2, "0")}`}
            </button>
          )}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="inline-flex rounded-md bg-zinc-100 p-0.5 border border-zinc-200 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => onInspectorTabChange("rack")}
            className={`px-2.5 py-1 rounded-[4px] ${
              inspectorTab === "rack"
                ? "bg-white text-zinc-900 font-semibold shadow-sm"
                : "text-zinc-600"
            }`}
          >
            Shelf Elevation
          </button>
          <button
            type="button"
            onClick={() => onInspectorTabChange("moves")}
            className={`px-2.5 py-1 rounded-[4px] inline-flex items-center gap-1 ${
              inspectorTab === "moves"
                ? "bg-white text-zinc-900 font-semibold shadow-sm"
                : "text-zinc-600"
            }`}
          >
            Night {currentFrame.night_day} Moves ({approvedMoves.length})
          </button>
        </div>

        {inspectorTab === "moves" && approvedMoves.length > 0 && (
          <button
            type="button"
            onClick={() => exportMovesToCsv(approvedMoves, currentFrame.night_day)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 text-[10.5px] font-semibold text-zinc-700"
          >
            <Download className="w-3 h-3 text-teal-700" />
            Export CSV
          </button>
        )}
      </div>

      {inspectorTab === "rack" ? (
        <div className="space-y-2.5 flex-1">
          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span>
              {layoutCompare === "static"
                ? "Initial Static ABC Roster (Day 1 positions)"
                : `Adapted Roster · Night ${currentFrame.night_day} shelf demand`}
            </span>
            <span className="inline-flex items-center gap-1 text-teal-700 font-medium">
              <ShieldCheck className="w-3.5 h-3.5" />
              Zone Locked
            </span>
          </div>

          {(
            [
              {
                lvl: "H" as const,
                title: "High Reserve Rack (Level H)",
                hint: "Best for slow/seasonal overflow",
                idx: 2,
              },
              {
                lvl: "M" as const,
                title: "Mid Reach Shelf (Level M)",
                hint: "Standard waist-to-shoulder reach",
                idx: 1,
              },
              {
                lvl: "G" as const,
                title: "Golden Zone Ground (Level G)",
                hint: "Fastest ergonomic pick height",
                idx: 0,
              },
            ] as const
          ).map((tier) => {
            const hotVal = selectedBayHot[tier.idx] ?? 0;
            const occCount = selectedBayOcc[tier.idx] ?? 0;
            const slots = selectedBayInventory?.[tier.lvl] ?? [];
            const fillPct = Math.min(100, Math.round((occCount / 6) * 100));

            return (
              <div
                key={tier.lvl}
                className={`rounded-md border p-2.5 text-xs ${
                  tier.lvl === "G"
                    ? "border-teal-700/35 bg-teal-50/35"
                    : "border-zinc-200 bg-zinc-50/70"
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div>
                    <span className="font-semibold text-zinc-900 text-[11px]">
                      {tier.title}
                    </span>
                    <span className="hidden sm:inline text-[10px] text-zinc-400 ml-1.5">
                      · {tier.hint}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-700 font-semibold shrink-0">
                    {occCount}/6 slots · {hotVal.toFixed(0)} picks
                  </span>
                </div>

                {/* Visual occupancy fill bar */}
                <div className="h-1.5 w-full rounded-full bg-zinc-200/80 overflow-hidden mb-2">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      tier.lvl === "G" ? "bg-teal-600" : "bg-zinc-600"
                    }`}
                    style={{ width: `${fillPct}%` }}
                  />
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
                    Open shelf capacity available
                  </div>
                )}
              </div>
            );
          })}

          {layoutCompare === "morphoslot" && bayMovesThisNight.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50/60 px-2.5 py-2 text-[11px]">
              <div className="flex items-center gap-1.5 font-semibold text-amber-900 mb-1">
                <Truck className="w-3.5 h-3.5 text-amber-700" />
                Night {currentFrame.night_day} Forklift Activity in This Bay
              </div>
              <div className="space-y-1">
                {bayMovesThisNight.slice(0, 3).map((mv) => {
                  const incoming = slotIdToBayNode(mv.to_slot_id) === selectedBayId;
                  return (
                    <button
                      key={mv.move_seq}
                      type="button"
                      onClick={() =>
                        onFocusMove(
                          focusedMoveSeq === mv.move_seq ? null : mv.move_seq,
                          selectedBayId
                        )
                      }
                      className="w-full text-left flex items-center justify-between gap-2 text-[10.5px] font-mono text-amber-950 hover:underline"
                    >
                      <span>
                        {incoming ? "IN" : "OUT"} · {mv.sku_id} ({mv.from_slot_id} →{" "}
                        {mv.to_slot_id})
                      </span>
                      <span className="text-teal-800 font-semibold">
                        +{mv.projected_horizon_saving.toFixed(1)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2 flex-1 flex flex-col">
          <input
            type="text"
            value={moveFilter}
            onChange={(e) => setMoveFilter(e.target.value)}
            placeholder="Filter moves by SKU or slot…"
            className="w-full px-2.5 py-1.5 rounded-md border border-zinc-200 bg-zinc-50 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-teal-600"
          />
          <div className="overflow-y-auto max-h-64 border border-zinc-200 rounded-md telemetry-scroll flex-1">
            <table className="w-full text-[11px] text-left">
              <thead className="bg-zinc-50 text-zinc-600 sticky top-0 border-b border-zinc-200">
                <tr>
                  <th className="py-1.5 px-2">SKU</th>
                  <th className="py-1.5 px-2">From → To</th>
                  <th className="py-1.5 px-2 text-right">Benefit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 font-mono">
                {filteredMoves.map((m) => {
                  const isFoc = focusedMoveSeq === m.move_seq;
                  const lFrom = slotIdToLevel(m.from_slot_id);
                  const lTo = slotIdToLevel(m.to_slot_id);
                  return (
                    <tr
                      key={m.move_seq}
                      onClick={() =>
                        onFocusMove(
                          isFoc ? null : m.move_seq,
                          slotIdToBayNode(m.to_slot_id)
                        )
                      }
                      className={`cursor-pointer transition-colors ${
                        isFoc ? "bg-teal-50/80" : "hover:bg-zinc-50"
                      }`}
                    >
                      <td className="py-1.5 px-2 font-semibold text-zinc-900">
                        <div>{m.sku_id}</div>
                        <div className="text-[9.5px] font-sans font-normal text-zinc-500">
                          {m.action_type === "PAIRWISE_SWAP" ? "Swap (2)" : "Move (1)"}
                        </div>
                      </td>
                      <td className="py-1.5 px-2 text-zinc-600">
                        <div>
                          {m.from_slot_id} → {m.to_slot_id}
                        </div>
                        {lFrom && lTo && lFrom !== lTo && (
                          <span className="inline-block mt-0.5 px-1 py-0.2 rounded bg-teal-50 border border-teal-200 text-teal-800 text-[9.5px]">
                            Shelf {lFrom}→{lTo}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-right text-teal-700 font-semibold">
                        +{m.projected_horizon_saving.toFixed(1)}
                      </td>
                    </tr>
                  );
                })}
                {filteredMoves.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-8 text-center text-zinc-400 font-sans">
                      {approvedMoves.length === 0
                        ? `No forklift relocations needed on Night ${currentFrame.night_day}.`
                        : "No moves match your filter."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
