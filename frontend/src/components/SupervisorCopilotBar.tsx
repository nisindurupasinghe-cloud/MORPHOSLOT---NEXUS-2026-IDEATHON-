import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  FileText,
  RefreshCw,
  Send,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import {
  CopilotParseResponse,
  LiveSimParams,
  LiveSimResponse,
  ParamDiffChip,
  ShiftBriefResponse,
  ToastMessage,
} from "../types";
import { humanizeCopilotText } from "../utils/managerLabels";

interface SupervisorCopilotBarProps {
  params: LiveSimParams;
  simData: LiveSimResponse | null;
  loading: boolean;
  managerMode?: boolean;
  brief?: ShiftBriefResponse | null;
  onBriefChange?: (next: ShiftBriefResponse | null) => void;
  onApplyProposedParams: (nextParams: LiveSimParams) => Promise<void>;
  onNotify: (tone: ToastMessage["tone"], text: string) => void;
}

const EXAMPLE_COMMANDS = [
  "Avurudu dairy rush +50%, Aisle 10 forklift down, cap at 15 moves",
  "Reopen aisle 10, clear promos, switch to weekly cadence",
  "Short-staffed tonight, F06 2x promo, 15% bad barcodes",
];

const MANAGER_EXAMPLE_COMMANDS = [
  "Dairy rush +50%, Aisle 10 forklift down, cap at 15 moves",
  "Short-staffed tonight — cap at 15 moves, boost cold beverages 2x",
  "Reopen aisle 10, clear promos, switch to weekly cadence",
];

function chipToneClasses(tone: ParamDiffChip["tone"]): string {
  if (tone === "red") return "bg-red-50 text-red-800 border-red-200";
  if (tone === "amber") return "bg-amber-50 text-amber-900 border-amber-200";
  if (tone === "teal") return "bg-teal-50 text-teal-800 border-teal-200";
  return "bg-zinc-100 text-zinc-800 border-zinc-200";
}

const EngineBadge: React.FC<{
  engine: "gemini_api" | "offline_fallback";
  modelUsed: string | null;
  fallbackReason: string | null;
  latencyMs: number;
  managerMode?: boolean;
}> = ({ engine, modelUsed, fallbackReason, latencyMs, managerMode = false }) => {
  const isGemini = engine === "gemini_api";
  const tooltip = isGemini
    ? `Live structured JSON output via ${modelUsed ?? "Gemini API"} (${latencyMs.toFixed(0)} ms)`
    : `Deterministic local fallback (${latencyMs.toFixed(0)} ms)${
        fallbackReason ? ` · ${fallbackReason}` : ""
      }`;
  return (
    <span
      title={tooltip}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border whitespace-nowrap ${
        isGemini
          ? "bg-teal-50 text-teal-800 border-teal-200"
          : "bg-amber-50 text-amber-900 border-amber-200"
      }`}
    >
      {isGemini ? (
        <Sparkles className="w-3 h-3" />
      ) : (
        <WifiOff className="w-3 h-3" />
      )}
      {managerMode
        ? isGemini
          ? "AI Ready"
          : "Offline Mode"
        : isGemini
        ? `Gemini API (${modelUsed ?? "live"})`
        : "Offline Fallback"}
    </span>
  );
};

export const SupervisorCopilotBar: React.FC<SupervisorCopilotBarProps> = ({
  params,
  simData,
  loading,
  managerMode = false,
  brief: controlledBrief,
  onBriefChange,
  onApplyProposedParams,
  onNotify,
}) => {
  const [command, setCommand] = useState<string>("");
  const [parsing, setParsing] = useState<boolean>(false);
  const [briefLoading, setBriefLoading] = useState<boolean>(false);
  const [proposal, setProposal] = useState<CopilotParseResponse | null>(null);
  const [internalBrief, setInternalBrief] = useState<ShiftBriefResponse | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);

  const brief = onBriefChange ? controlledBrief ?? null : internalBrief;
  const setBrief = (next: ShiftBriefResponse | null) => {
    if (onBriefChange) onBriefChange(next);
    else setInternalBrief(next);
  };

  const examples = managerMode ? MANAGER_EXAMPLE_COMMANDS : EXAMPLE_COMMANDS;

  const handleParse = async (overrideCmd?: string) => {
    const text = (overrideCmd ?? command).trim();
    if (!text) return;
    if (overrideCmd) setCommand(overrideCmd);
    setParsing(true);
    setLocalError(null);
    try {
      const res = await fetch("/api/ai/parse-command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: text, current_params: params }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(errBody.detail || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as CopilotParseResponse;
      setProposal(data);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to parse shift command");
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmProposal = async () => {
    if (!proposal) return;
    const nextParams = proposal.proposed_params;
    setProposal(null);
    await onApplyProposedParams(nextParams);
    onNotify(
      "success",
      managerMode
        ? "Applied shift adjustments and updated floor plan"
        : "Confirmed copilot diff and ran solver cycle"
    );
  };

  const handleGenerateBrief = async () => {
    if (!simData) return;
    setBriefLoading(true);
    setLocalError(null);
    try {
      const res = await fetch("/api/ai/shift-brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: simData.session_id }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ detail: res.statusText }));
        throw new Error(errBody.detail || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as ShiftBriefResponse;
      setBrief(data);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to generate shift brief");
    } finally {
      setBriefLoading(false);
    }
  };

  const handleCopyBrief = async () => {
    if (!brief) return;
    const fmt = (s: string) => (managerMode ? humanizeCopilotText(s) : s);
    const text = [
      fmt(brief.headline),
      ...brief.bullets.map((b) => `- ${fmt(b)}`),
      `Watchout: ${fmt(brief.watchout)}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      onNotify("success", "Copied shift brief to clipboard");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify("error", "Could not copy shift brief");
    }
  };

  return (
    <section
      aria-label={managerMode ? "Shift Assistant" : "Bounded Supervisor Copilot"}
      className="bg-white rounded-lg border border-zinc-200 shadow-[0_1px_2px_rgba(16,24,40,0.04)] p-3.5 space-y-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-800 shrink-0">
          <Sparkles className="w-3.5 h-3.5 text-teal-700" />
          <span>{managerMode ? "Shift Assistant" : "Supervisor Copilot"}</span>
          {!managerMode && (
            <span
              title="Propose -> Validate -> Supervisor Confirm. Core Physarum + MILP solver stays 100% deterministic."
              className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 border border-zinc-200"
            >
              Bounded Edge
            </span>
          )}
        </div>

        <form
          className="flex-1 min-w-[240px] flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void handleParse();
          }}
        >
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder={
              managerMode
                ? "Tell MORPHOSLOT what is happening tonight (e.g., Dairy rush +50%, Aisle 10 forklift down, cap at 15 moves)"
                : "e.g., Avurudu dairy rush +50%, Aisle 10 forklift down, cap at 15 moves"
            }
            className="flex-1 min-w-0 px-3 py-1.5 rounded-md border border-zinc-200 bg-zinc-50 focus:bg-white text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
          />
          <button
            type="submit"
            disabled={parsing || !command.trim()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors shrink-0"
          >
            {parsing ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            {managerMode ? "Review Plan" : "Propose Diff"}
          </button>
        </form>

        <button
          type="button"
          disabled={briefLoading || !simData}
          onClick={() => void handleGenerateBrief()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-zinc-200 bg-white hover:bg-zinc-50 disabled:opacity-50 text-zinc-700 text-xs font-semibold transition-colors shrink-0"
        >
          {briefLoading ? (
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-teal-700" />
          )}
          {managerMode ? "Shift Handover Brief" : "Shift Brief"}
        </button>
      </div>

      {/* Compact 1-click example pills */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-zinc-400">Try:</span>
        {examples.map((ex) => (
          <button
            key={ex}
            type="button"
            disabled={parsing}
            onClick={() => void handleParse(ex)}
            className="px-2 py-0.5 rounded-md bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 text-zinc-600 hover:text-zinc-900 transition-colors truncate max-w-full"
          >
            {ex}
          </button>
        ))}
      </div>

      {localError && (
        <div className="p-2.5 rounded-md bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{localError}</span>
        </div>
      )}

      {/* Propose -> Validate -> Confirm Tray (never auto-executes solver) */}
      {proposal && (
        <div className="rounded-md border border-teal-200 bg-teal-50/40 p-3 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-zinc-900">
                {managerMode
                  ? "Proposed Shift Adjustments (Review before running)"
                  : "Proposed Parameter Diff (Review before running)"}
              </span>
              <EngineBadge
                engine={proposal.engine}
                modelUsed={proposal.model_used}
                fallbackReason={proposal.fallback_reason}
                latencyMs={proposal.latency_ms}
                managerMode={managerMode}
              />
            </div>
            <button
              type="button"
              aria-label="Dismiss proposal"
              onClick={() => setProposal(null)}
              className="text-zinc-500 hover:text-zinc-900 p-0.5"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-[11px] text-zinc-600">
            {managerMode ? humanizeCopilotText(proposal.reasoning) : proposal.reasoning}
          </p>

          {proposal.changes.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {proposal.changes.map((c, idx) => (
                <span
                  key={`${c.field}-${idx}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] ${
                    managerMode ? "font-medium" : "font-mono"
                  } ${chipToneClasses(c.tone)}`}
                >
                  <span className="font-sans font-semibold">
                    {managerMode ? humanizeCopilotText(c.label) : c.label}:
                  </span>
                  <span className="opacity-70 line-through">
                    {managerMode ? humanizeCopilotText(c.before) : c.before}
                  </span>
                  <span>→</span>
                  <span className="font-bold">
                    {managerMode ? humanizeCopilotText(c.after) : c.after}
                  </span>
                </span>
              ))}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500 italic">
              {managerMode
                ? "No changes from the current shift plan."
                : "No parameter differences from current active configuration."}
            </div>
          )}

          {proposal.warnings.length > 0 && (
            <ul className="list-disc pl-4 text-[11px] text-amber-900 space-y-0.5">
              {proposal.warnings.map((w, i) => (
                <li key={i}>{managerMode ? humanizeCopilotText(w) : w}</li>
              ))}
            </ul>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setProposal(null)}
              className="px-2.5 py-1 rounded-md border border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50 text-xs font-medium"
            >
              Dismiss
            </button>
            <button
              type="button"
              disabled={loading || proposal.changes.length === 0}
              onClick={() => void handleConfirmProposal()}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {managerMode ? "Apply & Run" : "Confirm & Run Cycle"}
            </button>
          </div>
        </div>
      )}

      {/* Grounded Shift Handoff Brief */}
      {brief && (
        <div className="rounded-md border border-zinc-200 bg-zinc-50/80 p-3 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-zinc-900">
                {managerMode ? humanizeCopilotText(brief.headline) : brief.headline}
              </span>
              <EngineBadge
                engine={brief.engine}
                modelUsed={brief.model_used}
                fallbackReason={brief.fallback_reason}
                latencyMs={brief.latency_ms}
                managerMode={managerMode}
              />
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopyBrief()}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-zinc-200 bg-white hover:bg-zinc-100 text-[11px] font-medium text-zinc-700"
              >
                {copied ? (
                  <ClipboardCheck className="w-3 h-3 text-teal-700" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                {copied ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                aria-label="Close shift brief"
                onClick={() => setBrief(null)}
                className="text-zinc-500 hover:text-zinc-900 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <ul className="list-disc pl-4 space-y-1 text-zinc-700 leading-relaxed">
            {brief.bullets.map((b, i) => (
              <li key={i}>{managerMode ? humanizeCopilotText(b) : b}</li>
            ))}
          </ul>

          <div className="text-[11px] text-amber-900 bg-amber-50/70 border border-amber-200/80 rounded px-2.5 py-1.5">
            <strong>Watchout:</strong>{" "}
            {managerMode ? humanizeCopilotText(brief.watchout) : brief.watchout}
          </div>
        </div>
      )}
    </section>
  );
};
