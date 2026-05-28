# Osrev Platform Layers (the six layers, mapped to what we built)

`knowledge-base/03-product-architecture.md` defines the **six layers** that are "the actual
company": the hard, defensible work is these layers, not the features (CRM, dialer, e-sign, chat
are solvable engineering). This doc names each layer, states its hard part, and **maps it to the
concrete Osrev components + docs** we have designed - so the architecture is traceable end to end.
The biggest risk lives in layers 3-5 (**intelligence incoherence**), not in layer-6 polish.

## The map

| # | Layer | What it does | Hard part | Osrev components (docs) |
|---|-------|--------------|-----------|--------------------------|
| 1 | **Event Infrastructure** | captures everything that happens | lossless, typed, idempotent capture at scale | the **event bus** + typed Event taxonomy (`agent-hierarchy.md` §4, §7); tracking ingest (`apps/api/src/routes/track.ts`), webhooks (Unipile/e-sign/ads/telephony), the **visitor pixel** (B4), enrichment CDC |
| 2 | **Operational Graph** | unifies people, accounts, deals, activities, signals, contracts, comms into one schema | one coherent ontology; **identity resolution**; single-writer integrity | the **CRM Admin (E1-E4)** as sole writer + the graph schema (`agents-detail.md` §E, `domains.md` §4); identity resolution in enrichment + E1; soft-delete/trash/audit |
| 3 | **Memory + Retrieval** | makes all that history usable | correct retrieval; **no hallucinated/leaked context**; hybrid not just vector | **`retrieval-layer.md`**: structured typed-Query path + the vector/hybrid knowledge corpus, permission-filtered; Canvas opt-in ingest |
| 4 | **Intelligence** | learns patterns, outcomes, benchmarks, behaviors | learning that is trustworthy + explainable | the **analytic agents**: Sales-Intel (deal-risk A3, coaching A4, forecasting A5, commission A6, conv-intel A2), Inbound qualification scoring (B2), Ads attribution (C2), signal scoring (A1/D5); **platform benchmarks** for cold-start (`onboarding-and-coldstart.md`) |
| 5 | **Reasoning** | synthesizes recommendations, predictions, guidance, actions | knowing **when to speak / what to surface** (information orchestration) | the **Buddy** router + consolidator + actuator (`agent-hierarchy.md` §9); the **autonomy gradient** OBSERVE/SUGGEST/ENFORCE + proposals/approvals; NBA + risk synthesis |
| 6 | **Conversational Interface** | makes intelligence accessible naturally | ambient, high-signal, not a chatbot or a dashboard | the **Buddy** (floater + in-room + inline), the **Communication layer** + **knowledge-bot** (`communication-and-canvas-design.md`), the **Operational Rooms** (`operational-surface.md`), **Canvas** |

## How a single request crosses the layers

"Why is the Acme deal stalling?" ->
**(6)** buddy interprets ->
**(5)** routes: needs graph facts + the last call ->
**(3)** structured Query to CRM Admin (deal/stage/activity) **+** knowledge retrieval (last
transcript), both permission-filtered ->
**(4)** deal-risk (A3) explains the risk factors, grounded in **(2)** the graph and **(1)** the
captured events ->
**(5)** buddy consolidates into a grounded answer + a next-best-action ->
**(6)** rendered in the Deal Room / spoken by the buddy, with citations.

## Why this is the moat (and the build implication)

- **The moat is layers 1-3** (the unified, continuously-captured graph + correct retrieval), not the
  features. AI is **platform-native only** (no external web), which is what makes it un-wrappable and
  compounding.
- **The risk is layers 3-5** (intelligence incoherence). Hence the hard guardrails in
  `retrieval-layer.md` (grounded-or-silent, permission-hard-filter, confidence/freshness) and the
  autonomy gradient in layer 5 (nothing irreversible happens silently unless opted into ENFORCE).
- **Hardest hires** (per 03): distributed systems, data infra, retrieval, ML infra, ontology/data
  modeling, AI orchestration - i.e. layers 1-5. **Not** frontend.
- **Build order follows the dependency:** layers 1-2 first (event bus + graph + CRM Admin), then 3
  (retrieval) since 4-6 all depend on it, then 4-5 (the agents + buddy reasoning), with 6 (surfaces)
  rendered over them. This matches the build plan in `agent-hierarchy.md` §10.

## Doc index (the full architecture set)

- `agent-hierarchy.md` - tiers, channels, autonomy, Buddy internals, build plan (layers 1, 5).
- `domains.md` - the six agent domains + Canvas/Comms roster overview.
- `agents-detail.md` - per-agent contracts for every domain incl. Canvas G1/G2 + Commission A6
  (layers 2, 4).
- `domain-flows.md` - intra-domain agent choreography + the autonomy gate.
- `access-control.md` - the permission model enforced across every layer.
- `retrieval-layer.md` - the Memory + Retrieval layer (layer 3).
- `operational-surface.md` - Operational Rooms / the CRM work surface (layer 6).
- `communication-and-canvas-design.md` - comms layer, knowledge-bot, Canvas (layers 6 + the
  human-curated half of layer 3).
- `onboarding-and-coldstart.md` - getting set up + being useful day one (cross-layer; layer-4
  benchmarks).
- `outreach-porting-plan.md` - porting the Drason outreach stack onto this architecture.
