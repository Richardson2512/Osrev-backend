# Osrev Domains (agent rosters per domain)

> **Architecture index:** `platform-layers.md` maps the six platform layers to every doc - start
> there for the full picture (Operational Rooms = `operational-surface.md`; Memory/Retrieval =
> `retrieval-layer.md`; onboarding/cold-start = `onboarding-and-coldstart.md`).

Fleshes out each domain's Admin + individual agents, what they do, how they talk, and how
they wire into the cross-domain flows. Builds on `agent-hierarchy.md` (tiers, agent contract,
event bus, autonomy modes) and `access-control.md` (permissions). Per-agent format:

- **mandate** · **triggers** · **queries** (read capabilities Buddy/Admins call) ·
  **actions/commands** · **default mode** (observe/suggest/enforce) · **emits / subscribes**

Retrieval reminder: structured reads = typed, permission-scoped queries on the agent (NL ->
validated Query via structured outputs); unstructured reads = the Knowledge layer
(RAGFlow / LlamaIndex.TS / pgvector). No free text-to-SQL.

> **Deep specs:** the granular per-agent contracts for **all six domains** (exact
> query-capability strings, typed commands, event names, autonomy defaults, cross-domain
> wiring, and Zod structured-output schemas) live in `agents-detail.md`. This file stays the
> roster overview; build against `agents-detail.md`.
>
> **Intra-domain flows:** how the individual agents *inside* each domain hand off to one another
> (event-driven choreography, where the Admin supervises, where the SUGGEST→Buddy gate pauses the
> pipeline, and the domain's external edges) are in `domain-flows.md`.

---

## 1. Sales Intelligence  (the "brain"; drives the signal -> rewrite loop)

**Admin (Sales-Intel Admin):** aggregates signals, risk, coaching, and forecasts; keeps a live
cached view of account intent + deal risk + forecast; feeds the **CRM Admin** (signal updates,
risk flags, call summaries) and notifies the **Outreach Admin** (kicking off Flow B); answers
Buddy.

**Individual agents:**
- **Signal agent (3rd-party intent)** - mandate: detect meaningful external signals (funding,
  hiring, job changes, tech installs, intent/pricing-page visits) for target accounts, dedup +
  score. triggers: scheduled provider polls + inbound webhooks. queries: "signals for account
  X", "high-intent accounts this week". actions: emit `signal.detected` -> CRM Admin updates the
  account, which cascades to Outreach. mode: SUGGEST (auto-escalate in ENFORCE). emits:
  `signal.detected`, `signal.scored`. subscribes: account changes.
- **Conversation-intelligence agent** - mandate: turn call/meeting transcripts into structured
  intelligence (objections, next steps, sentiment, competitors, pricing, commitments, risk) via
  structured extraction. triggers: `transcript.ready` (telephony + huddle). queries: "summarize
  last call with X", "objections in lost deals", "what did we commit to Acme". actions: write
  call summary + fields to CRM (via CRM Admin), create next-step tasks, raise risk. mode:
  ENFORCE for summaries (low-risk); SUGGEST for task assignment. emits: `call.analyzed`,
  `risk.detected`, `task.proposed`. uses: Knowledge layer to pull similar calls.
- **Deal-risk agent** - mandate: score deal health (velocity vs benchmark, stage stalls,
  sentiment drop, competitor/timeline signals, champion disengagement); recommend next-best
  action. triggers: deal/activity changes, `call.analyzed`. queries: "which deals are at risk",
  "why is Acme at risk". actions: flag risk on the deal (via CRM Admin), recommend action, alert
  owner via Buddy. mode: SUGGEST.
- **Coaching agent** - mandate: per-rep patterns from transcripts + outcomes (talk/listen,
  discovery vs pitch, objection handling) benchmarked vs top performers. queries: "how is rep X
  doing", "coaching for X". actions: surface coaching to the rep's manager via Buddy / canvas.
  mode: OBSERVE/SUGGEST. access: rep-level performance is gateable; managers see their chain.
- **Forecasting agent** - mandate: pipeline-velocity forecast vs quota + what's-working /
  what's-leaking diagnostic. queries: "forecast this month", "what's leaking". actions: produce
  forecast, surface to Buddy. mode: OBSERVE.
- **Commission agent** - mandate: live commission as deals close (rates/tiers/accelerators/SPIFs,
  split commission per allocation, clawbacks on reversal, payout summaries); RevOps configures the
  plan, comp flows via payroll integration. queries: "my earnings", "team payout" (gated), "what-if".
  mode: ENFORCE calc. **Access: compensation is a SENSITIVE category** - self + upward chain + Owner,
  never lateral. (Full spec: agents-detail.md A6.)

**Cross-domain:** signal -> CRM Admin -> Outreach Admin -> outreach agent rewrites the pending
step (Flow B). Conversation-intel -> CRM (summaries/tasks) + Deal-risk. Forecast/coaching -> via
Buddy. Commission <- deal.closed/splits, -> payroll integration. **Access:** forecasts/pipeline
generally open; rep performance + comp-adjacent gated; commission sensitive (self+chain+Owner).

---

## 2. Inbound Lead  (capture -> qualify -> route)

**Admin (Inbound Admin):** owns inbound pipeline state; cached view of new/unrouted leads;
coordinates with **CRM Admin** (create/merge lead) and **Outreach Admin** (enroll routed leads).

**Individual agents:**
- **Lead-capture agent** - mandate: ingest inbound (forms, identified web visitors, ad
  conversions, chat); dedup/identity-resolve against existing contacts/accounts. triggers:
  webhook/form/ad-conversion events. queries: "new inbound leads today". actions: create/merge
  contact (via CRM Admin) with source/UTM/campaign. mode: ENFORCE. emits: `lead.captured`.
- **Qualification agent** - mandate: score inbound vs ICP + enrichment + intent; set lifecycle
  stage + priority. triggers: `lead.captured`, enrichment updates. queries: "hot inbound leads",
  "is this lead qualified". actions: score + set stage (via CRM Admin), recommend routing. mode:
  ENFORCE scoring.
- **Routing / allocation agent** - mandate: assign the lead to the right rep via the weighted,
  explainable model (territory, vertical, capacity, close-rate, relationship history; fairness;
  split ownership) with a speed-to-lead SLA. queries: "who should own this", "unrouted leads",
  "rep capacity". actions: assign owner (via CRM Admin), enroll into the right campaign (via
  Outreach Admin), notify rep via Buddy. mode: ENFORCE for clean cases; SUGGEST on conflicts
  (the territory-vs-vertical case). emits: `lead.routed`.
- **Visitor de-anonymization agent** - mandate: turn anonymous web traffic into identified
  companies/people via a **cost-tiered waterfall** (Tier 1 first-party + Tier 3 reverse-IP =
  built; Tier 2 person-level = BYOK, opt-in, intent-gated), then hand `visitor.identified` to
  Lead-capture. Owns the tracking pixel. queries: "live visitors", "identified visitors",
  "Tier-2 budget". emits: `visitor.identified`, `visitor.seen`. Full spec: `agents-detail.md` B4.

**Cross-domain:** capture -> CRM record -> qualify -> route -> Outreach enroll. **Access:**
inbound + allocation generally open; fairness/quota visible to managers+.

---

## 3. Ads  (spend -> revenue, closed loop)

**Admin (Ads Admin):** cached view of campaigns/spend/attribution; coordinates with **CRM
Admin** (attribution touches, ad-engagement signals), **Inbound** (ad conversions -> leads), and
**Sales-Intel** (ad engagement -> intent signal).

**Individual agents:**
- **Campaign monitor agent** - mandate: pull campaigns/ad-sets/creatives/spend/impressions/
  clicks/conversions from Google/Meta/LinkedIn. triggers: scheduled sync + webhooks. queries:
  "ad spend this month", "campaign performance". actions: write ad activity (via CRM Admin), tag
  leads to campaigns. mode: OBSERVE.
- **Attribution agent** - mandate: stitch ad touch -> lead -> deal -> revenue; multi-touch
  models; revenue-attributed ROAS on a maturation cohort (B2B lag). queries: "ROAS by channel",
  "what closed from LinkedIn ads". actions: compute attribution, feed forecasting/CRM. mode:
  OBSERVE.
- **Budget / optimization agent** - mandate: recommend budget shifts toward revenue-producing
  campaigns; manage **bidirectional signal flow** (offline conversion uploads, suppression
  audiences of customers/closed-lost, value-based lookalikes from closed-won). queries: "where
  to shift budget". actions: push conversions/audiences/suppression back to platforms; recommend
  budget changes. mode: ENFORCE for conversion uploads + suppression; SUGGEST for budget moves.

**Cross-domain:** ad conversion -> Inbound capture; repeated ad engagement by an account ->
Sales-Intel signal -> Outreach trigger; attribution -> forecasting + CRM revenue. **Access:**
spend/ROAS open to marketing+leadership; revenue figures may be gated.

---

## 4. CRM  (the system of record; the only writer; the enforcement point)

**Admin (CRM Admin):** receives change requests/events from every domain Admin, validates, and
writes through its section agents; **the single writer** of the graph; resolves
`effectivePermission` on every read/command; maintains the canonical record + audit; emits
`crm.record.updated` that other Admins subscribe to (e.g. a signal update -> Outreach Admin ->
Flow B).

**Individual ("section") agents:**
- **Contact/Account section agent** - create/update/merge people + companies; identity
  resolution; derived rollups (engagement score, last touch, health).
- **Deal/Pipeline section agent** - stage progression from activity; stale-deal + pipeline-leak
  detection; next-best-action.
- **Activity section agent** - append the timeline spine (every email/call/meeting/signal); the
  self-updating record.
- **Access/permission resolver** - shared service the CRM Admin calls: applies open-default +
  explicit gates + sensitive-by-default categories + functional-role/override gates on every
  read and command; audits denials.

**queries** (all permission-filtered): contact/account/deal details, pipeline, ownership,
timeline. **actions/commands:** create/update/merge/move-stage/assign/soft-delete - only here,
all audited. **mode:** ENFORCE (executes validated commands from other Admins); sensitive
changes follow approval. **Access enforcement lives here.**

---

## 5. Contracts  (lifecycle + e-sign; sensitive)

**Admin (Contracts Admin):** cached view of contracts in flight; coordinates with **CRM Admin**
(deal stage on send/sign) and Legal/Finance (sensitive access).

**Individual agents:**
- **Contract-lifecycle agent** - mandate: generate/send contracts at the right deal stage from
  templates; track status (sent/viewed/signed) via e-sign. triggers: deal reaches Proposal/
  Closing. queries: "contract status for Acme", "contracts awaiting signature". actions: trigger
  e-sign; on sign, update deal -> closed-won (via CRM Admin). mode: SUGGEST to send (human
  approves), ENFORCE status tracking.
- **Terms / redline agent** - mandate: analyze terms vs standard; flag unusual/risky clauses and
  pushed-back terms; track negotiation (structured extraction + Knowledge for similar
  contracts). queries: "what did Acme push back", "risky clauses". actions: flag, notify Legal/
  owner. mode: OBSERVE/SUGGEST.

**Cross-domain:** signed -> CRM closed-won -> Sales-Intel (forecast) + Ads (attribution
conversion) + Outreach (stop sequence / hand to CS). **Access:** contracts/terms are a
**sensitive category** - gated to deal team + Legal/Finance + chain, not open by default.

---

## 6. Communication (huddle) + Canvas  (special + shared)

> **Full UX design** of both surfaces (Operational Rooms, three-pane layout, the two floaters,
> the Inbox / SUGGEST-gate UX, huddles, and the Notion-like Canvas page/block model + agent
> writes) is in `communication-and-canvas-design.md`.

**Communication layer - no ambient monitoring.** Channels/messages (built in v1) are not
watched by an agent; channel/room visibility follows the access model (membership by scope +
gates). The only agent here is invoked on demand:
- **Huddle agent** - mandate: when invited into a meeting/huddle, transcribe, extract decisions
  + action items, assign tasks, and produce a recap. triggers: a user invites it to a huddle.
  queries: "summarize the huddle", "tasks from the meeting". actions: create tasks (via the
  owning Admin/CRM), write a recap to canvas, emit `transcript.ready` to Sales-Intel for deeper
  analysis. mode: SUGGEST task assignment (ENFORCE if the workspace opts in). **Privacy:** acts
  only when invited; never passively monitors conversations.

**Canvas (Notion for the team; $250/yr add-on) - now has its own Admin + agents.** Full roster in
`agents-detail.md` §G; design in `communication-and-canvas-design.md` Part B.
- **Canvas Admin agent:** write-path for agent-contributed content - other agents hand it
  recordings/transcripts/task requests; it creates the pages, emits the page **link to the CRM
  Admin** (CRM holds links, Canvas holds content), and **ingests content into the retrieval vector
  DB** so agents learn from it. Supervises:
- **Project-management agent (G1):** tasks -> projects (milestones, dependencies, timelines,
  progress/health rollups, workload, at-risk flags).
- **Task-management agent (G2):** task lifecycle - assign + deadline + status, in-task discussion
  thread, external-guest invites (sheet-scoped), reminders/overdue, CRM link-backs. All platform
  task creation routes here.
- **Access:** pages + task sheets obey `effectivePermission`; external task guests are sheet-scoped.
- **Buddy:** can surface or update canvas content via the Canvas Admin.

---

## Cross-domain event map (who informs whom)

```
Ads ─ad engagement─▶ Sales-Intel(signal) ─signal.detected─▶ CRM Admin ─crm.record.updated─▶ Outreach Admin ─▶ outreach agent (rewrite pending step)
Ads ─ad conversion─▶ Inbound(capture) ─lead.captured─▶ CRM Admin ; Inbound(route) ─▶ Outreach Admin (enroll)
Telephony/Huddle ─transcript.ready─▶ Sales-Intel(conv-intel) ─call.analyzed─▶ CRM Admin + Deal-risk
Outreach (sent/opened/replied/bounced) ─▶ Outreach Admin ─▶ CRM Admin (timeline) ; reply ─▶ stage to SQL
Contracts ─signed─▶ CRM Admin (closed-won) ─▶ Sales-Intel(forecast) + Ads(attribution) + Outreach(stop)
Every domain Admin ──change──▶ CRM Admin (single writer) ──crm.record.updated──▶ interested Admins
All Admins ◀──queries / commands / approvals──▶ Buddy ◀──conversation──▶ User
```

Everything above is read/written under `effectivePermission(user, resource, action)`; ENFORCE
actions notify the user via Buddy, SUGGEST actions are approved by the user via Buddy.
