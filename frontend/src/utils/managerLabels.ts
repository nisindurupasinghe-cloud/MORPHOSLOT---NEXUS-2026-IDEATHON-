import { SlottingMove } from "../types";

export const FAMILY_LABELS: Record<string, string> = {
  F01: "Chilled Dairy & Milk",
  F02: "Fresh Produce & Greens",
  F03: "Cold Beverages & Juices",
  F04: "Chilled Meats & Seafood",
  F05: "Bakery & Short-Shelf Deli",
  F06: "Rice, Grains & Staples",
  F07: "Cooking Oils & Spices",
  F08: "Packaged Snacks & Biscuits",
  F09: "Tea, Coffee & Dry Beverages",
  F10: "Canned & Preserved Foods",
  F11: "Personal Care & Toiletries",
  F12: "Household Cleaning & Laundry",
  F13: "Baby Care & Nutrition",
  F14: "Paper Goods & Disposables",
  F15: "Breakfast Cereals & Spreads",
  F16: "Health & OTC Wellness",
  F17: "Pet Food & Supplies",
  F18: "Seasonal & Festival Packs",
  F19: "Home & Kitchen Essentials",
  F20: "Stationery & General Merch",
  F21: "Bulk Bottled Water & Cases",
  F22: "Bulk Sugar, Flour & Sacks",
  F23: "Bulk Detergents & Drums",
  F24: "Hardware & Heavy Cartons",
  F25: "Bulk Agro & Multi-Pack Cases",
};

export function formatBoostLabel(familyId: string, mult: number): string {
  const label = FAMILY_LABELS[familyId] ?? familyId;
  if (Math.abs(mult - Math.round(mult)) < 0.05 && mult >= 2) {
    return `${label} (${Math.round(mult)}×)`;
  }
  const pct = Math.round((mult - 1) * 100);
  if (pct > 0) {
    return `${label} (+${pct}%)`;
  }
  return `${label} (${mult.toFixed(1)}×)`;
}

export function humanizeCopilotText(text: string): string {
  let out = text.replace(
    /\bpromo\[(F(?:0[1-9]|1[0-9]|2[0-5]))\]/gi,
    (_, rawFid: string) => {
      const fid = rawFid.toUpperCase();
      return `Rush Boost (${FAMILY_LABELS[fid] ?? fid})`;
    }
  );
  for (const [fid, label] of Object.entries(FAMILY_LABELS)) {
    out = out.replace(
      new RegExp(`\\b${fid}\\s*·\\s*`, "g"),
      (match, offset: number, source: string) =>
        source.slice(offset + match.length).startsWith(label) ? "" : match
    );
  }
  out = out.replace(/\bF(0[1-9]|1[0-9]|2[0-5])\b/g, (match) => {
    return FAMILY_LABELS[match] ?? match;
  });
  out = out.replace(/β\s*=\s*/g, "Boost ");
  out = out.replace(/\bbeta\s*=\s*/gi, "Boost ");
  out = out.replace(/\bmove_budget\b/g, "Relocation Cap");
  out = out.replace(/\bdemand_multiplier\b/g, "Demand Surge");
  out = out.replace(/\bmissing_id_rate\b/g, "Bad Barcode Rate");
  out = out.replace(/\bhorizon_nights\b/g, "Planning Horizon");
  out = out.replace(/\bmove_cost_lambda\b/g, "Move Cost");
  out = out.replace(/\bhysteresis_epsilon\b/g, "Stability Buffer");
  out = out.replace(/\bfamily_id\b/g, "product category");
  out = out.replace(/\bCross-Reference Assist\b/g, "Exact Barcode Lookup");
  out = out.replace(/\bPromo pre-warm\b/g, "Rush Boost");
  out = out.replace(/\bCOI baseline\b/g, "standard baseline");
  return out;
}

export function getMoveReason(move: SlottingMove): {
  label: string;
  tone: "sky" | "teal" | "amber" | "zinc";
} {
  if (move.sku_temp_zone === "CHILLED") {
    return { label: "Perishable Priority", tone: "sky" };
  }
  if (
    move.to_slot_id.includes("-G") &&
    !move.from_slot_id.includes("-G")
  ) {
    return { label: "Move to Golden Level", tone: "teal" };
  }
  if (move.action_type === "PAIRWISE_SWAP") {
    return { label: "High Demand → Closer to Dock", tone: "teal" };
  }
  return { label: "High Demand → Closer to Dock", tone: "zinc" };
}

export function formatZoneName(zoneType: string | null | undefined): string {
  if (zoneType === "CHILLED") return "Cold Storage";
  if (zoneType === "AMBIENT_HEAVY") return "Heavy Racks";
  if (zoneType === "AMBIENT") return "Ambient Racks";
  if (zoneType === "DOCK") return "Loading Dock";
  return zoneType ?? "Standard Rack";
}
