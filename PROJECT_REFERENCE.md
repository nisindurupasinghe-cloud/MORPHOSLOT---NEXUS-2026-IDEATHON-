# MORPHOSLOT — Project & Round 2 Reference Guide

**Source Documents:**
- [NEXUS 2026 Round 1 Proposal — MORPHOSLOT (Team Fade) (3).pdf](./NEXUS%202026%20Round%201%20Proposal%20%E2%80%94%20MORPHOSLOT%20%28Team%20Fade%29%20%283%29.pdf)
- [NEXUS-2026-Ideathon-Round-2-Brief.pdf](./NEXUS-2026-Ideathon-Round-2-Brief.pdf)

---

## 1. Project Identity

- **Project Name:** MORPHOSLOT — *Physarum*-Inspired Adaptive Slotting for Space-Constrained Legacy Warehouses
- **Subtitle:** Coupled Network Conductance Adaptation with Deterministic Constrained Slot Assignment
- **Competition:** NEXUS 2026 Ideathon (Organized by The Rotaract Club of University of Moratuwa)
- **Team Name:** Fade
- **Team Members:** Uvaram Mohanaram, Nisindu Rupasinghe, Asintha Kaluarachi, Manidu Samaranayake
- **Focus Area:** Focus Area 05 — Design and Sustainability (Layout and Slotting Optimization)
- **Target Facility Profile:** ~8,000 m² urban distribution warehouse · ~4,000 SKUs · 2–3 shifts · Legacy WMS + spreadsheets · Inconsistent barcodes · Mixed manual and semi-automated handling

---

## 2. Round 2 Brief: Requirements & Deadlines

- **Round 2 Period:** 1st – 14th December 2026
- **Submission Deadline:** 14 December 2026, 11:59 PM (late submissions not accepted; scores reset at start of round)
- **Advancement:** Top 6 teams advance to the Grand Finale
- **Core Goal:** Turn the Round 1 proposal's core mechanism into something reviewers can **run, test, and inspect**. A clickable UI alone (e.g., Figma) is not enough—the optimization/simulation mechanism must run for real.

### Submission Package (Single Google Drive Folder, "Anyone with the link can view")
1. **Technical Report (PDF):** Up to **5 pages** excluding references, containing 6 required sections:
   - `01 Problem and validation`: The one warehouse problem, who is affected, root causes, and evidence gathered since Round 1.
   - `02 Solution and architecture`: One diagram, the core mechanism, why this technology fits, and where a simpler method would do.
   - `03 Nature lens`: Organism/system, principle, mapping to a concrete part of the design, and where the analogy breaks down.
   - `04 Prototype and testing`: What you built, how to run it, test results against a baseline, and honest limitations.
   - `05 Feasibility and impact`: 2–4 KPIs (baseline, target, assumption) and a short five-model snapshot table.
   - `06 Disclosures and references`: All datasets, libraries, APIs, and AI tools used, each member's role, and a privacy note.
2. **Working Prototype:**
   - One prototype link + short README with link and any login details.
   - **Best:** A hosted demo that opens in a browser (no evaluator should be expected to install software or set anything up).
   - Otherwise, share code/project files via Drive or a private repository (and show everything running in the demo video).
3. **Demo Video:**
   - Up to **5 minutes**, screen recording with voice, uploaded as a video file.
   - Must cover: (1) The problem, (2) The solution, (3) The prototype running (real demo, not slides), (4) Test results vs. baseline (normal + stress/exception), (5) Limitations and deployment.
   - Production quality/editing are not scored; the prototype demonstration carries the most weight.

### Testing Requirements (Mandatory Two Scenarios)
Every performance claim must be backed by a reproducible test recording **Input**, **Baseline** (manual/simple heuristic on same data), **Result**, and **Metric** (with limits):
1. **Normal Conditions:** Typical inputs for the ~8,000 m² / ~4,000-SKU warehouse profile.
2. **Stress or Exception:** e.g., 30% more orders, missing stock/barcode records (0%–30% unresolved-row curve), a blocked aisle, or bad sensor data.
- **Labeling Rule:** Clearly label all simulated/synthetic data and assumptions; never present simulated results as real-world savings.

### Evaluation Rubric (100 Marks Total)
| Criterion | Marks | What Top Marks Look Like |
| :--- | :---: | :--- |
| Problem understanding and validation | 10 | Specific problem, clear root causes, credible evidence |
| Technical approach and justification | 15 | Sound architecture, appropriate method, honest about simpler alternatives |
| Working prototype (core mechanism) | 30 | Works as shown in video, handles inputs & outputs, accessible by link; more complete solutions score higher |
| Testing and results vs baseline | 20 | Two scenarios, fair baseline, measured results, limitations stated |
| Nature-inspired design | 10 | Principle understood, concretely mapped to design, limits of analogy stated |
| Feasibility, KPIs and impact | 10 | Realistic cost & integration, measurable KPIs, risks considered |
| Integrity, disclosure and clarity | 5 | All tools & sources declared, no fabricated data, clear writing |

### Ground Rules
- Build from the Round 1 proposal; keep the nature lens genuinely connected to the design.
- **No fabricated data:** Every figure needs a source or clearly labelled assumption.
- Declare and cite all third-party sources, datasets, libraries, and AI tools; team must be able to explain and defend every part.
- Original work only (no copying/reskinning existing products).
- Respect data privacy, safety, and responsible tech use (especially avoiding individual worker monitoring/tracking).
- Not rewarded: expensive tools, AI components added for their own sake, polished editing, team size, or unsupported % claims.

---

## 3. Problem, Stakeholders & Scope Boundaries

### Problem Statement
In a mid-sized (~8,000 m², ~4,000-SKU, 2–3 shift) legacy urban warehouse, storage locations are assigned once under static ABC rules and rarely revisited. When seasonal demand shifts, newly fast-moving SKUs remain stranded in distant back aisles while off-season slow movers occupy prime dock-adjacent bays.

- **Root Causes:**
  1. Partial barcode coverage and manual spreadsheet updates keep legacy ABC tiers stale.
  2. Fixed racking within ~8,000 m² prevents widening aisles or adding peak overflow buffers.
  3. Temperature- and expiry-sensitive items require strict zone isolation.
  4. Multi-shift labor limits make unbudgeted bulk re-slotting disruptive.
- **Affected Stakeholders:**
  - *Pickers & shift supervisors:* Longer walking routes, peak aisle bottlenecks, manual spreadsheet reconciliation.
  - *Operations managers:* Delayed order dispatch, seasonal overtime pressure, spoilage exposure for poorly slotted perishables.
  - *Urban supply-chain partners:* Missed peak delivery windows.

### Scope Boundaries (Anti-Stacking Discipline)
- **What MORPHOSLOT solves:** Storage slotting optimization only, as a nightly batch sidecar on standard legacy WMS CSV exports (`order_lines.csv`, `sku_master.csv`, `slot_master.csv`).
- **What it excludes:** No WMS replacement, no live APIs, no new barcode/RFID/robotics hardware.
- **Held constant across evaluation:** S-shape picker routing is held fixed across all benchmark arms; batch-level FEFO picking remains governed by existing WMS/supervisor rules (MORPHOSLOT governs slot placement within valid thermal/expiry zones).
- **Missing/ambiguous IDs:** Joined deterministically on SKU/slot IDs; unresolved rows go to a **supervisor review queue** rather than being guessed.

---

## 4. Proposed Solution & Architecture

MORPHOSLOT separates **adaptive biological corridor scoring** from **deterministic constrained slot assignment**:

1. **Ingest & Check (`pandas`):** Joins `order_lines.csv`, `sku_master.csv`, and `slot_master.csv` deterministically; bad/missing IDs go to a supervisor review queue; outputs promotion-adjusted SKU demand $f_s^{\text{eff}}(t) = \beta_s \cdot f_s(t)$ and family demand $W_c(t)$.
2. **Physarum Graph (`NetworkX` + `SciPy`):** Solves Kirchhoff pressure-flow on the ~8,000 m² aisle graph, runs 1 discrete Euler conductivity step $D_{ij}(t+1)$, and computes traffic-penalized dock-to-bay accessibility costs $C_l(t+1)$.
3. **Slot Solver (Feasible-Start Greedy-Repair + `PuLP` MILP Verification):** Optimizes $H$-night horizon-consistent relocation cost subject to zone locks $Z_s$ and move budget $M$ (swaps = 2 moves), outputting an aisle-ordered `slotting_moves.csv` checklist for supervisor sign-off.

---

## 5. Nature Lens & Mathematical Formulation

- **Organism & Principle:** *Physarum polycephalum* (acellular slime mould) — coupled protoplasmic tube adaptation (Nakagaki et al., 2000; Tero et al., 2007, 2010). High-flux tubes thicken to raise conductivity while low-flux tubes decay and prune away without central control.
- **Not ACO:** MORPHOSLOT solves a macroscopic pressure-conductance field to optimize *where inventory is stored*, rather than depositing pheromones to route single pickers.

### Core Equations
1. **Graph & Family Demand Field:**
   - Undirected aisle graph $G = (V, E)$ with dispatch dock $d$ ($p_d(t) = 0$), bay access nodes $l \in L_{\text{slots}}$, and aisle edges $e = (i, j)$ of length $L_{ij} > 0$.
   - Fixed, placement-independent family zone blocks $L_c$ (updated at most monthly, never from nightly moves):
     - $W_c(t) = \sum_{s \in c} f_s^{\text{eff}}(t)$
     - $w_l(t) = \sum_{c : l \in L_c} \frac{W_c(t)}{|L_c|}$
     - Bay sinks $S_l(t) = -w_l(t)$, dock source $S_d(t) = \sum w_l(t)$, zero internal supply.
2. **Coupled Kirchhoff Flux & Dimensionless Conductivity Update:**
   - $Q_{ij}(t) = \frac{D_{ij}(t)}{L_{ij}} (p_i(t) - p_j(t))$, $\quad \sum_j Q_{ij}(t) = S_i(t)\ \forall i \in V$, $\quad p_d(t) = 0$
   - $D_{ij}(t + 1) = \text{clip}_{[D_{\min}, D_{\max}]}\!\left(D_{ij}(t) + \Delta t \cdot [f(|Q_{ij}(t)|) - \mu \cdot D_{ij}(t)]\right)$, with $\Delta t = 1$
   - $f(|Q_{ij}|) = \frac{(|Q_{ij}| / Q_0)^\gamma}{1 + (|Q_{ij}| / Q_0)^\gamma}$, where $Q_0 > 0$ is Night-1 baseline mean flux, $\gamma > 0$ is flux sensitivity, and $\mu \in (0, 1)$ is seasonal forgetting rate.
3. **Dimensionless Traffic-Penalized Accessibility Cost:**
   - $R_{ij}(t + 1) = \frac{L_{ij}}{L_0 \cdot D_{ij}(t + 1)} + \kappa \cdot \left(\frac{|Q_{ij}(t)|}{Q_{\text{cap}, ij}}\right)^\eta$ ($\kappa \ge 0$, $\eta > 1$)
   - $C_l(t + 1) = \min_{P : d \to l} \sum_{(i,j) \in P} R_{ij}(t + 1)$
4. **Horizon-Consistent Constrained Assignment & Joint Swap Rule:**
   - Objective: $\min \ H \cdot \sum_s \sum_l x_{sl} \cdot f_s^{\text{eff}}(t) \cdot C_l(t + 1) + \sum_s (\lambda + \varepsilon) \cdot m_s$
   - Constraints:
     1. $\sum_l x_{sl} = 1\ \forall s \in S$
     2. $\sum_s x_{sl} \le \text{cap}_l = 1\ \forall l \in L_{\text{slots}}$
     3. $x_{sl} = 0\ \forall (s, l) \notin Z_s$ (thermal, volume, weight, expiry locks)
     4. $m_s \ge x_{sl} - x_{sl}^{\text{prev}}\ \forall (s, l)$
     5. $\sum_s m_s \le M$ (nightly move budget)
     6. $x_{sl} \in \{0, 1\},\ m_s \in \{0, 1\}$
   - **Single move ($A \to$ empty bay $l$):** Costs 1 move; accepted iff $l \in Z_A$ and $H \cdot f_A^{\text{eff}}(t) \cdot (C_{\text{cur}(A)} - C_l) > \lambda + \varepsilon$.
   - **Pairwise swap ($A \leftrightarrow B$):** Costs 2 moves; accepted iff $Z_A, Z_B$ satisfied and $H \cdot (f_A^{\text{eff}}(t) - f_B^{\text{eff}}(t)) \cdot (C_{\text{cur}(A)} - C_{\text{cur}(B)}) > 2(\lambda + \varepsilon)$.

### Where the Biological Analogy Breaks Down & Engineering Fixes
| Biological Assumption | Warehouse Constraint | Engineering Fix in MORPHOSLOT |
| :--- | :--- | :--- |
| **Tubes Widen Freely:** High flux widens tubes and lowers traversal cost. | Fixed steel aisles cannot widen; heavy traffic increases crowding. | Bound $D_{ij} \in [D_{\min}, D_{\max}]$ and add dimensionless resistance $\kappa \cdot (|Q_{ij}| / Q_{\text{cap},ij})^\eta$ to $R_{ij}$. |
| **Zero-Cost Remodeling:** Tubes reshape continuously at negligible cost. | Relocating pallets consumes forklift hours across 2–3 shifts. | Hard move budget $\le M$ relocations/night (swaps = 2 moves). |
| **Homogeneous Flow:** Protoplasm moves without zoning barriers. | Chilled and expiry-sensitive SKUs cannot sit in ambient bays. | Deterministic filter $x_{sl} = 0$ outside $Z_s$ while allowing cross-family moves. |
| **Oscillation & Lag:** Noisy flow flips tubes; pure flow reacts after sales. | Repeated moves waste labor; promo dates are known ahead. | Horizon hysteresis $(H, \varepsilon)$ prevents thrashing; supervisor multiplier $\beta_s$ pre-warms scheduled promos. |

---

## 6. Evaluation Design, Benchmarks, Kill Criterion & KPIs

### Four-Arm Benchmark & Ablations ($\ge 30$ Paired Random Seeds + Instacart Proxy)
- **Arm A:** Static ABC
- **Arm B:** Demand-Weighted COI ($\text{COI}_s = V_s / f_s^{\text{eff}}(t)$ subject to $Z_s$ — primary baseline)
- **Arm C (Ablations):**
  - `C1`: Fixed $D_{ij} = 1$, traffic penalty kept (isolates *Physarum* adaptation)
  - `C2`: $\mu = 0$ (isolates seasonal forgetting)
  - `C3`: Timeline demand shuffle preserving family totals (verifies temporal adaptation)
  - `C4`: Spearman $\rho$ between $C_l(t+1)$ and static distance (diagnostic only)
- **Arm D:** Full Coupled MORPHOSLOT

### Pre-Committed Kill Criterion
If paired evaluation across $\ge 30$ seeds shows Arm D fails to outperform Arm B (Demand-Weighted COI) or Arm C1 (Fixed-Conductivity) on KPI 1 by at least $\delta_{\min}$ (paired Wilcoxon signed-rank test), publish full null distributions openly and pivot the operational recommendation to **move-budget-aware dynamic COI re-weighting**, retaining the horizon-hysteresis relocation engine and unresolved-data degradation analysis while reporting the *Physarum* network as an ablation result.

### KPIs
1. **Mean Pick Travel Distance / Order (Primary):** Total meters walked per order under fixed S-shape routing across all 3 shifts. Target: Statistically significant reduction in Arm D vs. Arm B and C1 exceeding $\delta_{\min}$ (e.g., 3% median reduction; Wilcoxon + Bonferroni, IQR, worst seed).
2. **Relocation Budget & Thrashing Rate (Primary):** Nightly SKU moves vs. budget $M$ (swaps = 2), plus % of moved SKUs returning to prior bay within 2 cycles. Target: 100% compliance ($\le M$ moves/night); $< 5\%$ reverse-move thrashing.
3. **Perishable Golden-Zone Share (Primary):** Share of high-velocity chilled/expiry-sensitive SKUs slotted in low-$C_l$ bays inside valid thermal zones. Target: Higher front-zone share with zero compatibility violations (verified by `pytest`).
4. **Aisle Traffic Concentration (Diagnostic):** Gini coefficient of expected order-line traversal load across storage aisles per shift (estimated traffic spread, not queueing delay).

---

## 7. Five-Model Snapshot & SDG Links

- **Technical:** Open-source Python sidecar (`NetworkX`, `SciPy`, `PuLP`, `pandas`, `Streamlit` / web UI) running locally on nightly CSV exports via Docker; no WMS API or live scan dependency.
- **Operational:** Emits aisle-ordered `slotting_moves.csv` ($\le M$ moves); shift supervisors retain full override control, and overrides feed into the next nightly cycle.
- **Financial:** Low incremental CAPEX (existing workstation + CSV exports); primary OPEX is bounded relocation labor ($\le M$ moves), evaluated via $\lambda$ sensitivity.
- **Business:** Unlocks higher fulfillment throughput inside an existing ~8,000 m² facility without leasing overflow real estate.
- **Risk & Sustainability:** Horizon hysteresis $(H, \varepsilon)$ and budget $M$ curb thrashing; slot-level aggregate flow avoids tracking individual worker speeds; shorter travel and front-zone perishable slotting support downstream handling-energy and spoilage-reduction benefits.
- **SDGs:** Primary: **SDG 9** (Industry, Innovation, Infrastructure), **SDG 11** (Sustainable Cities & Communities), **SDG 12** (Responsible Consumption & Production); Supporting: **SDG 7** & **SDG 13**.
