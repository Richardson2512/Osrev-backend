# Osrev Agent Detail - all six domains

Granular per-agent contracts for every domain. This deepens the rosters in `domains.md`
into buildable specs: each agent's mandate, exact **query capabilities** (the strings Buddy/
Admins call on the query channel), **commands** (typed actions, mostly routed to the CRM Admin
since it is the only writer), **default autonomy mode**, **emitted/subscribed event types**,
**cross-domain wiring**, **access notes**, and **structured-output schemas** (Zod) where an
agent does NL -> validated object extraction.

Conventions (from `agent-hierarchy.md` §7):
- Query capability strings: `domain.subject.verb` (e.g. `salesintel.signals.forAccount`).
- Event types: `domain.thing.pastTense` (e.g. `signal.detected`, `lead.routed`).
- Command actions: `domain.thing.verb` (e.g. `crm.record.update`, `outreach.step.rewrite`).
- Writes never happen in-agent: an individual agent emits an event OR returns a Command that
  its Admin relays to the **CRM Admin** (single writer). "actions" below name the command(s)
  the agent requests; the CRM Admin executes + audits them.
- Every query/command carries `userId`; the CRM Admin resolves `effectivePermission` and
  filters results (see `access-control.md`). "Access notes" flag the non-default cases.
- Zod schemas are the `generateObject` contracts (AI SDK) used for structured extraction; they
  define what the agent is allowed to emit, so downstream consumers get a stable shape.

---

# A. Sales Intelligence (the "brain")

Admin role recap: aggregates signals/risk/coaching/forecast/commission into a live cached view of
**account intent + deal risk + forecast + comp**; feeds CRM Admin (updates, flags, summaries),
kicks Outreach Admin into Flow B, answers Buddy.

## A1. Signal agent (3rd-party intent)

- **mandate:** detect, dedup, and score meaningful external signals on target accounts/people:
  funding rounds, leadership/role changes, hiring surges, tech installs/removals, intent-data
  spikes (pricing/competitor/category page visits), news/M&A. Resolve each signal to a CRM
  account/contact via the enrichment store's identity graph before emitting.
- **triggers:** scheduled provider polls (intent vendors, news, jobs); inbound provider
  webhooks; `crm.account.added` (start watching a new target); ad-engagement signal from Ads.
- **queries:**
  - `salesintel.signals.forAccount { accountId, sinceDays? }`
  - `salesintel.signals.highIntent { window, minScore?, owner? }`
  - `salesintel.signals.explain { signalId }` (why it scored, source, freshness)
- **actions/commands (relayed via Admin -> CRM Admin):**
  - `crm.account.update { accountId, intentScore, lastSignalAt, signalSummary }`
  - emits `signal.detected` which the CRM Admin turns into `crm.record.updated` -> Outreach
    Admin (Flow B). The signal agent itself does **not** rewrite outreach.
- **default mode:** SUGGEST (proposes account-level intent changes); auto-escalates to ENFORCE
  for high-confidence, low-risk field writes (e.g. "funding raised" with a verified source).
- **emits:** `signal.detected`, `signal.scored`, `signal.deduped`.
- **subscribes:** `crm.account.added`, `ads.engagement.detected`, `enrichment.contact.changed`.
- **access notes:** intent/signal data is general-open; the underlying provider cost/credits
  view is RevOps-only (Configure).
- **schema (`Signal`):**
  ```ts
  z.object({
    accountId: z.string(),
    contactId: z.string().nullish(),
    type: z.enum(['funding','leadership_change','job_change','hiring_surge',
                  'tech_install','tech_removal','intent_spike','news','mna','other']),
    summary: z.string(),                 // one-line human-readable
    evidenceUrl: z.string().url().nullish(),
    source: z.string(),                  // provider / feed id
    observedAt: z.string(),              // ISO
    confidence: z.number().min(0).max(1),
    score: z.number().min(0).max(100),   // ranked intent contribution
    decayHalfLifeDays: z.number(),       // freshness model input
    suggestedPlay: z.string().nullish(), // e.g. "congrats-on-funding angle"
  })
  ```

## A2. Conversation-intelligence agent

- **mandate:** turn call/meeting transcripts into structured intelligence: summary, sentiment,
  objections, competitors named, pricing discussed, commitments made (by us + by them), next
  steps, BANT/MEDDIC-style qualification signals, and a risk read. Pulls similar past calls
  from the Knowledge layer for comparison.
- **triggers:** `transcript.ready` (from telephony provider + Comms huddle agent).
- **queries:**
  - `salesintel.calls.summary { callId | dealId(latest) }`
  - `salesintel.calls.objections { dealId | segment, sinceDays? }`
  - `salesintel.calls.commitments { accountId }` ("what did we commit to Acme")
  - `salesintel.calls.competitorsMentioned { window, owner? }`
- **actions/commands:**
  - `crm.activity.append { dealId, type:'call_summary', body, structured }` (ENFORCE - low risk)
  - `crm.task.create { dealId, ownerId, title, dueAt, source:'call' }` (SUGGEST - assignment)
  - emits `risk.detected` to Deal-risk when the read is negative.
- **default mode:** ENFORCE for summaries (additive, reversible); SUGGEST for task creation +
  field changes to the deal.
- **emits:** `call.analyzed`, `task.proposed`, `risk.detected`, `competitor.mentioned`.
- **subscribes:** `transcript.ready`.
- **access notes:** call content inherits the deal's gates; a gated deal's transcript +
  summary are gated. Coaching-relevant rep metrics derived here feed A4 under its access rules.
- **schema (`CallAnalysis`):**
  ```ts
  z.object({
    dealId: z.string().nullish(),
    accountId: z.string(),
    summary: z.string(),
    sentiment: z.enum(['positive','neutral','negative']),
    talkRatio: z.object({ rep: z.number(), prospect: z.number() }).nullish(),
    objections: z.array(z.object({ text: z.string(),
      category: z.enum(['price','timing','authority','need','competitor','trust','other']) })),
    competitors: z.array(z.string()),
    pricingDiscussed: z.boolean(),
    commitments: z.array(z.object({ by: z.enum(['us','them']), text: z.string(),
      dueAt: z.string().nullish() })),
    nextSteps: z.array(z.object({ title: z.string(), ownerHint: z.string().nullish(),
      dueAt: z.string().nullish() })),
    qualification: z.object({ budget: z.string().nullish(), authority: z.string().nullish(),
      need: z.string().nullish(), timeline: z.string().nullish() }).nullish(),
    riskFlags: z.array(z.string()),
  })
  ```

## A3. Deal-risk agent

- **mandate:** continuously score deal health and recommend the next-best action. Inputs:
  velocity vs stage benchmark, stage stalls, sentiment trend (from A2), single-threading /
  champion disengagement, competitor presence, timeline/budget signals, activity gaps.
- **triggers:** `deal.updated`, `activity.appended`, `call.analyzed`, nightly recompute.
- **queries:**
  - `salesintel.deals.atRisk { owner?|team?, minSeverity? }`
  - `salesintel.deals.riskExplain { dealId }` (factor breakdown + recommended action)
  - `salesintel.deals.health { dealId }`
- **actions/commands:**
  - `crm.deal.update { dealId, riskScore, riskFactors[], nextBestAction }` (via CRM Admin)
  - alerts the owner through Buddy (proactive inbox) when severity crosses threshold.
- **default mode:** SUGGEST (flags + recommends; does not move stages or reassign on its own).
- **emits:** `risk.flagged`, `nba.proposed`.
- **subscribes:** `deal.updated`, `activity.appended`, `call.analyzed`, `signal.detected`.
- **access notes:** deal risk visible to the deal team + management chain; gated deals stay
  gated. Aggregate risk (pipeline health) is open to managers+.
- **schema (`DealRisk`):**
  ```ts
  z.object({
    dealId: z.string(),
    riskScore: z.number().min(0).max(100),    // higher = riskier
    severity: z.enum(['low','medium','high','critical']),
    factors: z.array(z.object({
      kind: z.enum(['velocity','stage_stall','sentiment','single_thread',
                    'competitor','timeline','budget','activity_gap','champion_risk']),
      detail: z.string(),
      weight: z.number().min(0).max(1),
    })),
    nextBestAction: z.string(),
    confidence: z.number().min(0).max(1),
  })
  ```

## A4. Coaching agent

- **mandate:** per-rep behavioral patterns from transcripts + outcomes (talk/listen ratio,
  discovery vs pitch, objection-handling, monologue length, question rate, next-step discipline)
  benchmarked vs top performers; produce specific, example-anchored coaching.
- **triggers:** `call.analyzed`, deal close (won/lost), weekly rollup.
- **queries:**
  - `salesintel.coaching.forRep { repId, window }`
  - `salesintel.coaching.teamPatterns { teamId, window }`
  - `salesintel.coaching.benchmarks { metric, segment }`
- **actions/commands:** surfaces coaching to the rep's **manager** via Buddy / writes a coaching
  note to the rep's canvas page. No CRM writes.
- **default mode:** OBSERVE (rollups) / SUGGEST (specific coaching to a manager).
- **emits:** `coaching.insight`.
- **subscribes:** `call.analyzed`, `deal.closed`.
- **access notes:** **rep-level performance is gateable and sensitive-adjacent** - a rep sees
  their own; a manager sees their chain; **not lateral** (Manager A can't see Manager B's reps).
  Aggregate/anonymized benchmarks are open.

## A5. Forecasting agent

- **mandate:** pipeline-velocity forecast vs quota (commit / best-case / pipeline), plus a
  "what's working / what's leaking" diagnostic (where deals stall, win-rate by source/segment).
- **triggers:** pipeline changes, `deal.closed`, `contract.signed`, weekly cadence.
- **queries:**
  - `salesintel.forecast.period { period, scope(rep|team|org) }`
  - `salesintel.forecast.leaks { period, scope }`
  - `salesintel.forecast.scenario { params }` (what-if)
- **actions/commands:** produces the forecast object; surfaces to Buddy. No CRM writes (read +
  compute). May write a forecast snapshot to canvas.
- **default mode:** OBSERVE.
- **emits:** `forecast.updated`.
- **subscribes:** `deal.updated`, `deal.closed`, `contract.signed`, `attribution.updated`.
- **access notes:** team/rep forecasts follow the chain (managers down their tree); revenue
  totals may be gated; quota attainment is comp-adjacent -> sensitive for individuals.

## A6. Commission agent

- **mandate:** calculate **live commission** as deals close - apply the comp plan (rates, tiers,
  **accelerators**, SPIFs), handle **split commission** (per the Allocation agent's split-ownership
  dimensions), apply **clawbacks** on reversals (deal reopened / churned / refunded), and produce
  per-rep **payout summaries**. RevOps configures the plan; **comp data flows via the payroll
  integration** (no Finance role). The native byproduct of allocation + close, not a separate tool.
- **triggers:** `deal.closed` (won), `contract.signed`, deal reversal/reopen + churn/refund events
  (-> clawback), `lead.routed`/split-ownership changes (who earns), comp-plan config changes
  (RevOps), payroll-sync cadence.
- **queries (permission-filtered; comp is sensitive-category):**
  - `salesintel.commission.myEarnings { period }` (everyone sees their OWN - sensitive rule)
  - `salesintel.commission.forRep { repId, period }` (self + upward chain + Owner only)
  - `salesintel.commission.teamPayout { teamId, period }` (manager down their chain)
  - `salesintel.commission.statement { repId, period }` (line-by-line: deal, base, accelerator, split)
  - `salesintel.commission.whatIf { dealId, params }` (rep modeling a deal's payout)
- **actions/commands:**
  - compute the commission statement on close; **write payout lines** (a comp ledger) + push to the
    **payroll integration**; on reversal apply a **clawback** line.
  - surfaces "deal X closed -> $Y commission" to the rep via Buddy; flags disputes to RevOps.
  - the **plan itself** (rates/tiers/accelerators/clawback rules) is RevOps-configured, not agent-set.
- **default mode:** ENFORCE for the calculation (deterministic from the plan + close events - it is
  arithmetic, not judgment); **SUGGEST** only where the plan is ambiguous (e.g. a contested split)
  -> routes to RevOps/manager via Buddy.
- **emits:** `commission.calculated`, `payout.updated`, `clawback.applied`, `commission.disputed`.
- **subscribes:** `deal.closed`, `contract.signed`, `lead.routed` (ownership/splits), deal-reversal
  + churn events, comp-plan config changes.
- **access notes:** **compensation is a sensitive category** (`access-control.md` §3): visible to
  the subject + their upward management chain + Owner, **never lateral** (a peer/another manager's
  team never sees it). The comp **plan config** is RevOps (Configure). All payout writes + clawbacks
  are audited; amounts move via the payroll integration, not stored as a Finance module.
- **schema (`CommissionStatement`):**
  ```ts
  z.object({
    repId: z.string(),
    period: z.string(),                       // e.g. "2026-Q2"
    lines: z.array(z.object({
      dealId: z.string(),
      closedAmount: z.number(),
      ownershipShare: z.number().min(0).max(1),   // split-ownership weight
      baseRate: z.number(),
      acceleratorMultiplier: z.number().nullish(),
      amount: z.number(),                          // computed payout for this line
      kind: z.enum(['commission','accelerator','spif','clawback']),
    })),
    grossPayout: z.number(),
    clawbacks: z.number(),
    netPayout: z.number(),
    attainmentPct: z.number().nullish(),           // vs quota (comp-adjacent, sensitive)
    status: z.enum(['draft','final','paid','disputed']),
  })
  ```

---

# B. Inbound Lead (capture -> qualify -> route)

Admin role recap: owns inbound pipeline state; cached view of new/unrouted leads; coordinates
with CRM Admin (create/merge) and Outreach Admin (enroll routed leads); enforces speed-to-lead.

## B1. Lead-capture agent

- **mandate:** ingest every inbound entry point (forms, identified web visitors, ad
  conversions, chat/intent, content downloads, demo requests, inbound email), normalize, and
  **dedup / identity-resolve** against existing contacts + accounts before creating anything.
  Preserve source, UTM, campaign, and consent.
- **triggers:** form webhook, `ads.conversion.captured` (from Ads), chat/visitor-ID webhook,
  inbound email parse.
- **queries:**
  - `inbound.leads.new { sinceMinutes?, source? }`
  - `inbound.leads.duplicatesOf { email|domain|name }`
- **actions/commands:**
  - `crm.contact.upsert { matchKey, fields, source, utm, consent }` (via CRM Admin) - create or
    merge; identity resolution decides.
  - on merge conflict it does NOT overwrite; it flags for review.
- **default mode:** ENFORCE (capture + merge is the expected automatic behavior; reversible via
  audit + 30-day trash).
- **emits:** `lead.captured`, `lead.merged`, `lead.mergeConflict`.
- **subscribes:** `ads.conversion.captured`.
- **access notes:** inbound leads are general-open; consent/PII fields follow compliance
  (suppression honored). Web-visitor identity data inherits provider terms.
- **note:** "identified web visitors" arrive as `visitor.identified` from the **B4 Visitor
  de-anonymization agent** (its own agent - cost-tiered pixel + provider waterfall); B1 just runs
  the same capture/merge path on the resulting `VisitorCandidate`.
- **schema (`CapturedLead`):**
  ```ts
  z.object({
    email: z.string().email().nullish(),
    fullName: z.string().nullish(),
    company: z.string().nullish(),
    domain: z.string().nullish(),
    phone: z.string().nullish(),
    source: z.enum(['form','web_visitor','ad_conversion','chat','content','demo_request',
                    'inbound_email','other']),
    utm: z.object({ source: z.string().nullish(), medium: z.string().nullish(),
      campaign: z.string().nullish(), term: z.string().nullish(),
      content: z.string().nullish() }).nullish(),
    campaignId: z.string().nullish(),
    consent: z.object({ marketing: z.boolean(), capturedAt: z.string() }).nullish(),
    rawPayload: z.record(z.any()),       // kept for audit
    resolvedContactId: z.string().nullish(),   // set if matched existing
    resolvedAccountId: z.string().nullish(),
  })
  ```

## B2. Qualification agent

- **mandate:** score each captured lead against ICP + enrichment + intent, set lifecycle stage
  and priority, and produce an explainable qualification (why it's hot/cold). Triggers
  re-scoring when enrichment lands later.
- **triggers:** `lead.captured`, `enrichment.contact.changed`, `signal.detected` for the lead's
  account.
- **queries:**
  - `inbound.leads.hot { minScore?, owner? }`
  - `inbound.lead.qualify { leadId }` (returns score + reasons)
  - `inbound.lead.icpFit { leadId }`
- **actions/commands:**
  - `crm.contact.update { contactId, lifecycleStage, leadScore, priority, qualReasons }`
    (ENFORCE - scoring is automatic and recomputable).
  - recommends routing to B3 (does not assign owners itself).
- **default mode:** ENFORCE for scoring/stage; SUGGEST if it would mark a lead **disqualified**
  (human-reversible decision).
- **emits:** `lead.qualified`, `lead.disqualifyProposed`.
- **subscribes:** `lead.captured`, `enrichment.contact.changed`, `signal.detected`.
- **access notes:** scores/ICP fit open; the scoring **model config** is RevOps-only (Configure).
- **schema (`LeadQualification`):**
  ```ts
  z.object({
    leadId: z.string(),
    icpFit: z.number().min(0).max(100),
    intentScore: z.number().min(0).max(100),
    leadScore: z.number().min(0).max(100),     // blended
    lifecycleStage: z.enum(['subscriber','lead','mql','sql','disqualified']),
    priority: z.enum(['p1','p2','p3']),
    reasons: z.array(z.string()),
    routingHint: z.object({ territory: z.string().nullish(),
      vertical: z.string().nullish() }).nullish(),
  })
  ```

## B3. Routing / allocation agent

- **mandate:** assign each qualified lead to the right rep via a **weighted, explainable** model
  (territory, vertical, capacity/load, historical close-rate for similar deals, existing
  relationship/account ownership, round-robin fairness, split ownership) under a **speed-to-lead
  SLA**; escalate when rules conflict.
- **triggers:** `lead.qualified`, rep capacity changes, SLA timer breach.
- **queries:**
  - `inbound.routing.whoShouldOwn { leadId }` (returns ranked reps + rationale)
  - `inbound.routing.unrouted { olderThanMinutes? }`
  - `inbound.routing.repCapacity { teamId }`
  - `inbound.routing.slaStatus { window }`
- **actions/commands:**
  - `crm.contact.assign { contactId, ownerId, reason, splitWith? }` (via CRM Admin)
  - `outreach.enroll { contactId, campaignId }` (via Outreach Admin) - enroll into the matching
    sequence after assignment.
  - notify the assigned rep through Buddy with the speed-to-lead clock.
- **default mode:** ENFORCE for clean single-winner cases; SUGGEST when rules conflict (e.g.
  territory points to rep A, vertical+relationship to rep B) -> proposes ranked options to the
  manager via Buddy.
- **emits:** `lead.routed`, `routing.conflict`, `sla.breached`.
- **subscribes:** `lead.qualified`.
- **access notes:** allocation generally open; **fairness/quota/capacity dashboards are
  manager+**; reassignment scope follows seniority (a rep can't reassign others' leads).
- **schema (`RoutingDecision`):**
  ```ts
  z.object({
    leadId: z.string(),
    ranked: z.array(z.object({
      repId: z.string(),
      score: z.number().min(0).max(1),
      factors: z.array(z.object({
        kind: z.enum(['territory','vertical','capacity','close_rate','relationship',
                      'fairness','round_robin']),
        contribution: z.number(),
      })),
    })),
    chosenRepId: z.string().nullish(),     // null when SUGGEST/conflict
    splitWithRepId: z.string().nullish(),
    conflict: z.boolean(),
    rationale: z.string(),
    slaDueAt: z.string(),                   // speed-to-lead deadline
  })
  ```

## B4. Visitor de-anonymization agent

- **mandate:** turn anonymous website traffic into identified companies (and, when justified,
  people), running a **cost-tiered resolution waterfall**, then hand identified visitors to B1
  for capture/merge. Cost is concentrated in person-level resolution, so the waterfall is ordered
  **cheap-first and the expensive tier is intent-gated + BYOK**. Principle (same as telephony/
  enrichment): **build the pixel + ingest + resolution; buy the identity graph behind a swappable
  `VisitorIdentityProvider` interface** - never build an identity graph.
- **owns:** the first-party tracking **pixel** (lightweight JS, first-party `visitorId` in
  localStorage+cookie, captures page views / referrer / UTM / dwell; **IP read server-side**;
  posts to `/track/visitor`, extends the existing email open/click infra in
  `apps/api/src/routes/track.ts`; domain-allowlist gated) and the tiered provider waterfall.
- **the waterfall (cheap-first; stop at first resolution; dedup so a `visitorId` is never paid
  for twice):** Tier 1 -> Tier 3 -> (intent+fit gate) -> Tier 2.
  - **Tier 1 - first-party, deterministic (BUILD, ~free, conf ~1.0):** self-identification
    (form/chat/demo/login), CRM cookie match, and **email-click stitching** - outbound links
    carry a signed `contactId` token (D2/D4), so a known recipient clicking through permanently
    binds `visitorId <-> contactId`. The bridge from outreach into web identity.
  - **Tier 3 - reverse-IP -> company (BUILD on a cheap provider; conf moderate; GDPR-safe):**
    IPinfo-class lookup, ISP/residential/VPN filtered, cacheable. Resolves the **Account** (no
    person). The **everyday default** and **EU default** (company data, not personal); used to
    score ICP-fit BEFORE any person-resolution spend.
  - **Tier 2 - contact-level PERSON de-anon (BYOK, OPT-IN, the expensive tier):** identity-graph
    vendors (RB2B / Vector / Warmly / Clearbit-class) via the `VisitorIdentityProvider` waterfall;
    **customer brings their own key + pays the vendor directly** (no Osrev markup; same BYOK shape
    as the enrichment waterfall). **Fires only when the visitor clears a gate:** ICP-fit company
    (from Tier 3) **AND** an intent signal (pricing/demo page, repeat visit, min dwell).
    **Geo-gated to lawful regions (US); skipped in the EU.** Per-workspace daily/monthly
    identification **budget cap** (mirrors the Drason poller's hydration budget).
- **triggers:** `/track/visitor` ingest events; session rollups; never a fixed mass sweep
  (cost control).
- **queries:**
  - `inbound.visitors.live { window }` (live visitor feed: companies on-site now)
  - `inbound.visitors.identified { window, tier? }`
  - `inbound.visitors.budgetStatus` (Tier-2 spend vs cap)
- **actions/commands:**
  - `crm.account.upsert` / `crm.contact.upsert { source:'web_visitor', tier, confidence }`
    (via Inbound Admin -> CRM Admin; the single-writer rule still holds) - or hands the
    `VisitorCandidate` to **B1** for the create/merge if a contact emerges.
  - calls the configured `VisitorIdentityProvider`(s) for Tier 2/3 (provider-side, BYOK).
- **default mode:** ENFORCE for Tier 1 + Tier 3 (free/cheap, additive); **Tier 2 is opt-in per
  workspace** and itself runs ENFORCE *within* the gate + budget (it never asks per-visitor - the
  gate is the control).
- **emits:** `visitor.identified` (-> B1 capture + B2 intent scoring + Flow B), `visitor.seen`
  (anonymous page activity), `visitor.budgetExhausted`.
- **subscribes:** `crm.account.added` (ICP list for the fit gate), outbound link-click events
  (the email-click stitch).
- **access notes:** **Tier 1 + Tier 3 + enrichment waterfall = the core/startup-tier default**
  (free/cheap, GDPR-clean: "which companies are on my site + auto-find the right personas").
  **Tier 2 person-level = opt-in BYOK expansion**, never baked into the base startup seat
  (person-level ROI is weak at low traffic and would wreck $99-seat economics). Consent-banner +
  region gating + suppression all enforced; provider terms inherited.
- **schema (`VisitorCandidate`):**
  ```ts
  z.object({
    visitorId: z.string(),
    tier: z.enum(['first_party','ip_company','contact_person']),
    confidence: z.number().min(0).max(1),
    source: z.string(),                       // 'form' | 'email_click' | 'ipinfo' | provider id
    person: z.object({ fullName: z.string().nullish(), workEmail: z.string().nullish(),
      linkedinUrl: z.string().nullish() }).nullish(),
    company: z.object({ name: z.string().nullish(), domain: z.string().nullish() }).nullish(),
    region: z.string().nullish(),             // drives the EU person-level skip
    intent: z.object({ pages: z.array(z.string()), repeatVisit: z.boolean(),
      dwellSec: z.number() }).nullish(),
  })
  ```

---

# C. Ads (spend -> revenue, closed loop)

Admin role recap: cached view of campaigns/spend/attribution; coordinates with CRM Admin
(attribution touches, ad-engagement signals), Inbound (conversions -> leads), Sales-Intel (ad
engagement -> intent).

## C1. Campaign monitor agent

- **mandate:** sync campaigns/ad-sets/creatives and their spend/impressions/clicks/conversions
  from Google, Meta, LinkedIn (behind a provider interface); detect anomalies (spend spike,
  CPL drift, creative fatigue); tag inbound leads back to the campaign that produced them.
- **triggers:** scheduled platform sync; platform webhooks; `lead.captured` with a UTM/campaign.
- **queries:**
  - `ads.spend.summary { window, channel? }`
  - `ads.campaign.performance { campaignId|channel, window }`
  - `ads.creative.fatigue { campaignId }`
  - `ads.anomalies { window }`
- **actions/commands:**
  - `crm.activity.append { type:'ad_engagement', accountId?, contactId?, campaignId, detail }`
  - links `lead.captured` -> campaign (provides the join Attribution needs).
  - emits `ads.engagement.detected` when a **known account** repeatedly engages (-> Sales-Intel).
- **default mode:** OBSERVE.
- **emits:** `ads.synced`, `ads.engagement.detected`, `ads.anomaly.detected`.
- **subscribes:** `lead.captured`.
- **access notes:** spend/performance open to marketing + leadership; per-creative cost detail
  is marketing-scoped; raw platform credentials are RevOps/Ops-only (Configure).

## C2. Attribution agent

- **mandate:** stitch ad touch -> lead -> deal -> revenue across multi-touch models
  (first/last/linear/time-decay/position-based) and compute **revenue-attributed ROAS on a
  maturation cohort** (accounts for B2B sales lag, so recent spend isn't unfairly penalized).
- **triggers:** `lead.routed`, `deal.updated`, `deal.closed`, `contract.signed`, nightly cohort
  recompute.
- **queries:**
  - `ads.attribution.roasByChannel { window, model? }`
  - `ads.attribution.sourcedRevenue { channel|campaign, cohort }`
  - `ads.attribution.pathFor { dealId }` (the touch path that led to the deal)
  - `ads.attribution.cohort { startMonth }` (maturation view)
- **actions/commands:**
  - `crm.deal.update { dealId, attributionTouches[], sourceChannel }` (via CRM Admin)
  - feeds `attribution.updated` to Forecasting + Budget agents.
- **default mode:** OBSERVE.
- **emits:** `attribution.updated`.
- **subscribes:** `lead.routed`, `deal.closed`, `contract.signed`.
- **access notes:** ROAS/channel performance open to marketing+leadership; **absolute revenue
  figures may be gated**; deal-level paths inherit deal gates.
- **schema (`AttributionResult`):**
  ```ts
  z.object({
    scope: z.object({ channel: z.string().nullish(), campaignId: z.string().nullish() }),
    model: z.enum(['first_touch','last_touch','linear','time_decay','position_based']),
    cohort: z.string(),                         // e.g. "2026-Q1"
    spend: z.number(),
    sourcedRevenue: z.number(),
    influencedRevenue: z.number(),
    roas: z.number(),
    maturationNote: z.string().nullish(),       // lag/cohort caveat
    touches: z.array(z.object({ campaignId: z.string(), weight: z.number(),
      occurredAt: z.string() })).nullish(),
  })
  ```

## C3. Budget / optimization agent

- **mandate:** recommend budget shifts toward revenue-producing campaigns and manage the
  **bidirectional signal flow** back to ad platforms: upload offline conversions (closed-won),
  build **suppression audiences** (existing customers + closed-lost), and push **value-based
  lookalikes** seeded from closed-won.
- **triggers:** `attribution.updated`, `deal.closed`/`contract.signed` (conversion + audience
  refresh), budget pacing checks.
- **queries:**
  - `ads.budget.recommendations { window }`
  - `ads.budget.pacing { campaignId|channel }`
  - `ads.audiences.status { type }` (suppression / lookalike sync state)
- **actions/commands:**
  - `ads.platform.uploadConversion { dealId, value, channel }` (ENFORCE - factual, deduped)
  - `ads.platform.syncAudience { type:'suppression'|'lookalike', members }` (ENFORCE)
  - `ads.platform.setBudget { campaignId, amount }` (**SUGGEST** - money movement needs approval
    via Buddy)
- **default mode:** ENFORCE for conversion uploads + audience sync; **SUGGEST for budget moves**.
- **emits:** `ads.conversion.uploaded`, `ads.audience.synced`, `ads.budget.proposed`.
- **subscribes:** `attribution.updated`, `deal.closed`, `contract.signed`.
- **access notes:** budget-change authority follows **Ads functional role + seniority**
  (Demand-Gen Lead Configure; Marketer proposes). Customer lists pushed as suppression are
  PII -> compliance-bound; only hashed identifiers leave the system.

---

# D. Outreach (enrich -> sequence -> send, multi-channel; owns Flow B)

Admin role recap (Outreach Admin): owns sequence/enrollment state across all channels; cached
view of in-flight sequences, sends, deliverability, and replies; receives `crm.record.updated`
(esp. signal-driven) from the CRM Admin and drives **Flow B** (rewrite the not-yet-sent step);
routes every send/open/reply/bounce back to the CRM Admin (timeline) and stage changes on reply.

> All outbound channels sit behind swappable provider interfaces: telephony = white-labeled
> cold-calling platform (`TelephonyProvider`); LinkedIn + LinkedIn-signal = **Unipile**; email =
> own sending infra (mailboxes built in v1). Enrichment = own backend store + provider waterfall.

## D1. Enrichment monitor agent

- **mandate:** keep contacts/accounts enriched and **fresh** off the Osrev enrichment store:
  fill gaps via the provider waterfall on demand, and run CDC over the store to detect
  meaningful change (job change, new role, funding, hiring, tech adoption) on records Osrev
  cares about. Identity-resolve before writing.
- **triggers:** `crm.contact.added`/`crm.account.added` (enrich the new record); CDC diff on the
  store; scheduled re-verification of stale fields; `outreach.enroll` (enrich before first send).
- **queries:**
  - `outreach.enrich.contact { contactId }` / `outreach.enrich.account { accountId }`
  - `outreach.enrich.gaps { scope }` (records missing key fields)
  - `outreach.enrich.staleness { olderThanDays }`
- **actions/commands:**
  - `crm.contact.update { contactId, fields, provenance }` / `crm.account.update {...}` (via CRM
    Admin) - field-level, with provider + confidence provenance.
  - emits `enrichment.contact.changed` / `enrichment.account.changed` (these feed Qualification
    re-scoring and the Signal agent).
- **default mode:** ENFORCE for high-confidence fills/refreshes (additive, provenance-stamped);
  SUGGEST when a change would **overwrite a human-edited field** (conflict -> Buddy).
- **emits:** `enrichment.contact.changed`, `enrichment.account.changed`, `enrichment.conflict`.
- **subscribes:** `crm.contact.added`, `crm.account.added`, `outreach.enroll`.
- **access notes:** enrichment data general-open; provider **credits/cost** view is Ops-only;
  purchased-data handling honors suppression/DNC + provider redistribution terms (research 03).
- **schema (`EnrichmentDelta`):**
  ```ts
  z.object({
    entity: z.enum(['contact','account']),
    entityId: z.string(),
    changes: z.array(z.object({
      field: z.string(),
      from: z.any().nullish(),
      to: z.any(),
      changeType: z.enum(['fill','refresh','correction','signal']),
    })),
    provider: z.string(),
    confidence: z.number().min(0).max(1),
    observedAt: z.string(),
    overwritesHumanEdit: z.boolean(),     // gates ENFORCE vs SUGGEST
  })
  ```

## D2. Cold-email monitor agent

- **mandate:** run email sequences across mailboxes - render + schedule steps, dispatch via the
  sending engine, respect sending windows/throttles/warmup, honor suppression, and process
  opens/clicks/replies/bounces. **This is the agent that rewrites the pending step in Flow B.**
- **triggers:** `outreach.enroll`; step-due timer; tracking events (open/click/reply/bounce);
  `crm.record.updated` relayed by the Outreach Admin (the Flow B signal).
- **queries:**
  - `outreach.email.sequenceState { contactId|campaignId }`
  - `outreach.email.deliverability { mailboxId }` (warmup, bounce rate, spam signals)
  - `outreach.email.pendingSteps { window }`
  - `outreach.email.replies { campaignId, sinceDays? }`
- **actions/commands:**
  - `outreach.step.send { stepId }` (ENFORCE for already-approved sequences)
  - `outreach.step.rewrite { stepId, newBody, rationale }` - **Flow B**: regenerate a not-yet-
    sent step around a new signal. ENFORCE applies + notifies; SUGGEST sends a preview to Buddy.
  - `outreach.sequence.pause { contactId|campaignId }` (on reply / negative signal)
  - `crm.activity.append { type:'email_sent|opened|replied|bounced', ... }` (via CRM Admin)
  - on reply: requests `crm.deal.update { stage:'SQL' }` / lifecycle bump.
- **default mode:** ENFORCE for sending an approved sequence + logging + auto-pause-on-reply;
  **SUGGEST for step rewrites** unless the workspace opted the campaign into ENFORCE.
- **emits:** `outreach.email.sent|opened|clicked|replied|bounced`, `outreach.step.rewritten`,
  `outreach.sequence.paused`.
- **subscribes:** `outreach.enroll`, `crm.record.updated` (signal-driven), `suppression.added`.
- **access notes:** mailbox config + sending settings are Ops (Configure); reps Use sequences;
  reply content inherits the contact/deal gates.
- **schema (`StepRewrite`):**
  ```ts
  z.object({
    stepId: z.string(),
    contactId: z.string(),
    triggerSignalId: z.string().nullish(),   // the signal that prompted the rewrite
    originalBody: z.string(),
    newBody: z.string(),
    newSubject: z.string().nullish(),
    rationale: z.string(),
    confidence: z.number().min(0).max(1),
  })
  ```

## D3. Cold-call agent (SDR manual dial)

- **mandate:** prioritize the call list (intent signals, time zone, best-time-to-call from
  history), draft openers from the contact's signals/enrichment, drive the embedded dialer
  (white-label provider), and **auto-log every call** as an Activity; post-call create
  follow-up tasks + update the deal. Calls are SDR-initiated, not auto-dialed.
- **triggers:** SDR opens the dialer / power-dial list; `signal.detected` (bubble a hot account
  up the call list); call-ended webhook from the provider.
- **queries:**
  - `outreach.call.priorityList { repId, size? }`
  - `outreach.call.bestTime { contactId }`
  - `outreach.call.opener { contactId }` (signal-grounded talking points)
  - `outreach.call.history { contactId|dealId }`
- **actions/commands:**
  - `telephony.place { contactId, fromNumber }` (provider; SDR-triggered)
  - `crm.activity.append { type:'call', direction, duration, outcome, recordingUrl }` (ENFORCE)
  - `crm.task.create { ... }` post-call (SUGGEST); recording -> `transcript.ready` to Sales-Intel.
- **default mode:** ENFORCE for auto-logging + list prioritization; SUGGEST for post-call tasks;
  dialing itself is human-initiated (never autonomous).
- **emits:** `outreach.call.logged`, `transcript.ready` (recording handed to conv-intel).
- **subscribes:** `signal.detected`, `lead.routed`.
- **access notes:** DNC/consent enforced by the provider + Osrev disclosure layer; recordings
  inherit deal gates + two-party-consent rules (research 03).

## D4. LinkedIn-outreach monitor agent

- **mandate:** run LinkedIn sequences via **Unipile** (connection requests, messages, InMail,
  profile views) within human-like rate limits and ToS-safe pacing; log every touch; process
  accepts/replies.
- **triggers:** `outreach.enroll` (LinkedIn channel); step-due timer; Unipile webhooks
  (accepted/replied/viewed).
- **queries:**
  - `outreach.linkedin.sequenceState { contactId }`
  - `outreach.linkedin.accountHealth { linkedinAccountId }` (rate-limit budget, restriction risk)
  - `outreach.linkedin.pending { window }`
- **actions/commands:**
  - `linkedin.connect { contactId }` / `linkedin.message { contactId, body }` (via Unipile)
  - `outreach.step.rewrite { ... }` (same Flow B mechanism as email, LinkedIn channel)
  - `crm.activity.append { type:'linkedin_*', ... }` (via CRM Admin)
- **default mode:** ENFORCE for approved sequences within safe limits; SUGGEST for rewrites;
  **auto-throttle/pause on restriction risk** (ENFORCE safety brake).
- **emits:** `outreach.linkedin.sent|accepted|replied`, `outreach.linkedin.throttled`.
- **subscribes:** `outreach.enroll`, `crm.record.updated`.
- **access notes:** **LinkedIn ToS compliance is a known risk** - conservative rate limits, one
  account per human, no scraping beyond Unipile's surface; account creds are Ops-managed.

## D5. LinkedIn-signal monitor agent

- **mandate:** watch LinkedIn-native signals on target contacts/accounts via Unipile and convert
  them into outreach triggers + intent input. (Channel-specific complement to the Sales-Intel
  signal agent, which handles 3rd-party intent feeds.) **Signal-detection runs even before a
  prospect is in a sequence** - it discovers in-market people, scores them, and proposes
  enrollment (Gojiberry's wedge; see competitor note in memory `[[project-gojiberry]]`).
- **signal taxonomy (the watchlist - poll-based via Unipile, see `outreach-porting-plan.md` §1):**
  - **engagement** - reactions/comments on OUR posts; comments/likes on target/competitor posts.
  - **content keywords** - posts matching tracked keywords (classic post search).
  - **profile/role** - job change, new role, promotion (relation + profile polling).
  - **company** - hiring surge, funding (cross-checked with the Sales-Intel A1 3rd-party feed).
  - **competitor-follower tracking** - new followers / engagers of a competitor's company page
    or posts = "already paying attention to our market" (high-value, explicitly adopted from
    Gojiberry; Unipile company-page + post-reactions polling).
  - **profile visits / creator-watchlist** - tracked expert/creator profiles' activity.
- **triggers:** scheduled profile/company/competitor polls (no own-post-engagement webhook -
  poll-only per Unipile); watchlist runs.
- **queries:**
  - `outreach.linkedinSignal.forContact { contactId }`
  - `outreach.linkedinSignal.recent { window, type? }`
  - `outreach.linkedinSignal.replyRateBySignalType { window }` - **conversion-by-signal
    analytics**: which signal types actually produce replies/meetings (adopted from Gojiberry;
    feeds Sales-Intel forecasting/coaching so low-converting signals get downweighted in scoring).
- **actions/commands:**
  - emits `signal.detected` (kind = LinkedIn, carries signal sub-type + grounded "intent reason")
    -> CRM Admin -> Flow B, same path as A1.
  - may request immediate enrollment of a newly-warm contact via the Outreach Admin.
  - signal-grounded icebreaker generation (ported `signalIcebreakerService`, Kimi) attached to
    the proposal so the rewrite/enroll references the exact triggering event.
- **default mode:** SUGGEST (proposes outreach off a LinkedIn signal).
- **emits:** `signal.detected`, `outreach.linkedinSignal.captured`.
- **subscribes:** account/contact watchlist changes.
- **access notes:** same Unipile/ToS posture as D4; signal data general-open. The per-signal-type
  reply analytics is open to managers+ (feeds coaching/forecast).

## D6. Email-signal monitor agent

- **mandate:** convert **engagement signals from our own email program** into intent: open
  spikes, multiple contacts at one account engaging, repeated revisits, reply sentiment - the
  "warming up" detector that triggers priority outreach or a channel switch.
- **triggers:** tracking events from D2 (open/click/reply); rollup windows per account.
- **queries:**
  - `outreach.emailSignal.warmingAccounts { window }`
  - `outreach.emailSignal.forAccount { accountId }`
- **actions/commands:**
  - emits `signal.detected` (kind = email_engagement) -> CRM Admin -> Flow B / priority.
  - recommends channel switch (e.g. email -> call) to the Outreach Admin.
- **default mode:** SUGGEST.
- **emits:** `signal.detected`, `outreach.emailSignal.captured`, `outreach.channelSwitch.proposed`.
- **subscribes:** `outreach.email.opened|clicked|replied`.
- **access notes:** general-open; aggregated to account level (not individual surveillance).

**Outreach Admin extras:** maintains the **suppression list** (unsubscribes, bounces, DNC,
customer/closed-lost exclusions) as a cross-channel guard every send agent checks; emits
`suppression.added` so Ads C3 can mirror it into ad suppression audiences.

---

# E. CRM (system of record; the only writer; the enforcement point)

Admin role recap (CRM Admin): the **single writer** of the graph. Receives change
requests/events from every domain Admin, validates, resolves `effectivePermission` on every
read + command, writes through its section agents, keeps the canonical record + audit, and
emits `crm.record.updated` that other Admins subscribe to (the spine of Flow A + Flow B).

## E1. Contact/Account section agent

- **mandate:** create/update/merge people + companies; run **identity resolution** (same
  person/company across sources, same person across email/LinkedIn/phone); compute derived
  rollups (engagement score, last touch, account health, relationship strength).
- **triggers:** `crm.contact.upsert`/`crm.account.update` commands from any Admin;
  `enrichment.*.changed`; `lead.captured`.
- **queries:** `crm.contact.get`, `crm.account.get`, `crm.contact.search { filters }` (typed,
  permission-scoped - **no free text-to-SQL**), `crm.account.relatedContacts`.
- **actions/commands (executes, audited):** `create`, `update` (field-level w/ provenance),
  `merge` (with conflict policy - human edits win unless overridden), `assign`, `soft-delete`
  (-> 30-day trash). Emits `crm.contact.added|updated|merged`, `crm.account.added|updated`.
- **default mode:** ENFORCE (executes validated commands); merges that collide with human edits
  escalate to SUGGEST.
- **access notes:** every read/write filtered by `effectivePermission`; comp-adjacent contact
  fields follow the sensitive-category rule.

## E2. Deal/Pipeline section agent

- **mandate:** maintain deals + pipeline; **stage progression inferred from activity** (with the
  rep able to override); stale-deal + pipeline-leak detection; next-best-action surfacing
  (in concert with Sales-Intel Deal-risk).
- **triggers:** `activity.appended`, reply/positive signals (stage bumps), `contract.signed`
  (-> closed-won), nightly stale-scan.
- **queries:** `crm.deal.get`, `crm.pipeline.view { scope, stage? }`, `crm.deal.staleDeals`,
  `crm.pipeline.leaks { period }`.
- **actions/commands:** `crm.deal.create|update|move-stage|assign|soft-delete`. Stage moves from
  agents are **SUGGEST by default** (rep confirms via Buddy) except mechanical ones (reply ->
  SQL, signed -> closed-won) which are ENFORCE. Emits `deal.added|updated|closed`.
- **default mode:** ENFORCE for mechanical transitions; SUGGEST for inferred stage jumps.
- **access notes:** deal visibility follows gates; revenue/forecast figures may be gated;
  the deal team + chain see their deals.

## E3. Activity section agent

- **mandate:** own the **timeline spine** - append every email/call/meeting/signal/contract/ad
  touch as an immutable `Activity`; this is what makes the CRM self-updating. Append-only;
  corrections are new entries, never edits.
- **triggers:** activity-append commands from all domains (`outreach.*`, `outreach.call.logged`,
  `call.analyzed`, `signal.detected`, `ads` touches, `contract.*`).
- **queries:** `crm.activity.timeline { contactId|accountId|dealId }`,
  `crm.activity.lastTouch { entityId }`, `crm.activity.byType { type, window }`.
- **actions/commands:** `crm.activity.append` (ENFORCE; the universal logging command). Emits
  `activity.appended`.
- **default mode:** ENFORCE (logging is always automatic + reversible only via audit).
- **access notes:** an activity inherits the gates/sensitivity of the entity it hangs off.

## E4. Access / permission resolver (shared service)

- **mandate:** the implementation of `effectivePermission(user, resource, action)` from
  `access-control.md` - applies open-default + explicit gates + sensitive-by-default categories
  + functional-role + override/scope gates on **every** read and command; audits every denial
  and gate change. Not an autonomous agent; a synchronous service the CRM Admin (and other
  Admins) call before returning data or acting.
- **queries:** `crm.access.can { userId, resourceType, resourceId?, action }`,
  `crm.access.visibleScope { userId, resourceType }` (the filter pushed into every list query).
- **actions/commands:** none that mutate domain data; it gates others'. Manages `Gate` records
  (`crm.gate.set|clear`, restricted by seniority) and emits `access.denied`, `gate.changed`
  (audited).
- **default mode:** n/a (deterministic policy engine, not graded autonomy).
- **access notes:** **this is where enforcement lives** - Buddy never resolves permissions;
  it only passes `userId`.

**CRM Admin extras:** the soft-delete **30-day trash** + restore, the audit log, and the
`crm.record.updated` fan-out that wakes Outreach (Flow B), Sales-Intel, and Ads.

---

# F. Contracts (lifecycle + e-sign; sensitive category)

Admin role recap (Contracts Admin): cached view of contracts in flight; coordinates with CRM
Admin (deal stage on send/sign) and the **Legal** restricted role; contracts/terms are a
**sensitive category** - gated to the deal team + Legal + chain, never open by default.

## F1. Contract-lifecycle agent

- **mandate:** generate + send contracts at the right deal stage from templates, track status
  (drafted/sent/viewed/signed/declined) via the e-sign provider, and on signature close the
  loop (deal -> closed-won, notify owner + CS handoff).
- **triggers:** deal reaches Proposal/Closing; e-sign provider webhooks (viewed/signed/declined).
- **queries:**
  - `contracts.status { contractId|dealId }`
  - `contracts.awaitingSignature { owner?|window }`
  - `contracts.expiring { window }` (renewals)
- **actions/commands:**
  - `contracts.generate { dealId, templateId }` (SUGGEST - human reviews before send)
  - `contracts.send { contractId }` (SUGGEST - explicit approval to send)
  - `contracts.esign.track { contractId }` (ENFORCE status sync)
  - on signed: `crm.deal.update { stage:'closed_won' }` (via CRM Admin, ENFORCE) -> emits
    `contract.signed`.
- **default mode:** **SUGGEST to generate/send** (legal/commercial commitment needs a human);
  ENFORCE for status tracking + the mechanical closed-won update on a verified signature.
- **emits:** `contract.generated`, `contract.sent`, `contract.viewed`, `contract.signed`,
  `contract.declined`.
- **subscribes:** `deal.updated` (stage), e-sign webhooks.
- **access notes:** sensitive category - visible to deal team + Legal + chain + Owner; **not
  open**. Only Legal (Configure) + the deal AE (Use) operate here.

## F2. Terms / redline agent

- **mandate:** analyze contract terms vs the standard/playbook, flag unusual or risky clauses
  and counterparty pushback, and track the negotiation (structured extraction + Knowledge-layer
  retrieval of similar past contracts).
- **triggers:** `contract.generated`, an uploaded counter-redline, `contract.viewed` with edits.
- **queries:**
  - `contracts.terms.risky { contractId }`
  - `contracts.terms.pushbackHistory { accountId }` ("what did Acme push back on")
  - `contracts.terms.compareToStandard { contractId }`
- **actions/commands:** flag clauses + notify Legal/owner via Buddy; write a redline note to the
  deal's canvas page. **No CRM record writes** (advisory).
- **default mode:** OBSERVE/SUGGEST (surfaces risk; humans decide).
- **emits:** `contract.riskFlagged`, `contract.termsExtracted`.
- **subscribes:** `contract.generated`, `contract.sent`.
- **access notes:** same sensitive-category gating as F1; restricted to Legal + deal team.
- **schema (`TermsAnalysis`):**
  ```ts
  z.object({
    contractId: z.string(),
    clauses: z.array(z.object({
      type: z.enum(['liability','indemnity','termination','payment','sla','ip','dpa',
                    'auto_renew','non_standard','other']),
      text: z.string(),
      deviation: z.enum(['standard','minor','material']),
      risk: z.enum(['low','medium','high']),
      note: z.string(),
    })),
    counterpartyPushback: z.array(z.string()),
    overallRisk: z.enum(['low','medium','high']),
    recommendation: z.string(),
  })
  ```

---

# G. Canvas (Notion for the team; $250/yr add-on)

Canvas is a product surface (full design: `communication-and-canvas-design.md` Part B), but the
agent-contributed half is run by a **Canvas Admin agent** supervising individual agents.

**Admin (Canvas Admin agent):** the **write-path for agent-contributed Canvas content**. Other
agents hand it recordings / transcripts / task requests; it creates + organizes the Canvas pages,
**emits the page link to the CRM Admin** to attach to the right account/lead, enforces page gates,
and audits writes. It also runs the **Canvas ingestion pipeline:** agent-dropped **call recordings/transcripts are
always ingested** into the retrieval vector DB (the repository's purpose, no toggle);
**human-authored pages are ingested only when the author turns ON the page's `knowledgeSource`
toggle** ("Use as knowledge source for AI agents", default OFF) - toggle off = never ingested, and
turning it off de-indexes the page. Ingestion parses uploaded docs + transcribes media; the buddy
+ knowledge-bot + analytic agents then answer + learn from ingested pages, always
permission-filtered at retrieval. Supervises G1 + G2.

> **Tasks live in Canvas.** Task creation across the platform routes to the **task-management
> agent** (G2) - the scattered `crm.task.create` references in other domains resolve to a G2
> `task.create` with a CRM **link-back** (CRM holds the link, Canvas holds the task sheet).

## G1. Project-management agent

- **mandate:** organize tasks into **projects** - structure (milestones, phases, dependencies,
  timelines), progress + status rollups, workload/capacity across assignees, and surfacing
  at-risk / overdue projects. Provides board / list / timeline views.
- **triggers:** project created/updated; `task.completed` / `task.overdue` (recompute rollups);
  scheduled progress checks.
- **queries:**
  - `canvas.projects.list { owner?|team? }`
  - `canvas.project.status { projectId }` (progress, milestones, health)
  - `canvas.project.atRisk { window }`
  - `canvas.project.workload { teamId|userId }` (capacity across assignees)
- **actions/commands:**
  - `canvas.project.create|update`, `canvas.project.addTask|removeTask`,
    `canvas.project.setMilestone`, `canvas.project.reorder`
  - surfaces at-risk / behind-schedule projects to the owner via Buddy.
- **default mode:** ENFORCE for structural ops the user/agent requested; SUGGEST/OBSERVE for
  at-risk flags + rollups (advisory).
- **emits:** `project.created`, `project.updated`, `project.atRisk`, `milestone.reached`.
- **subscribes:** `task.created`, `task.completed`, `task.overdue`.
- **access notes:** project visibility via `effectivePermission`; capacity/workload visible to
  managers+ (chain).
- **schema (`Project`):**
  ```ts
  z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullish(),
    ownerId: z.string(),
    status: z.enum(['planned','active','on_hold','done','archived']),
    health: z.enum(['on_track','at_risk','off_track']),
    milestones: z.array(z.object({ title: z.string(), dueAt: z.string().nullish(),
      reachedAt: z.string().nullish() })),
    taskIds: z.array(z.string()),
    dueAt: z.string().nullish(),
  })
  ```

## G2. Task-management agent

- **mandate:** own the full lifecycle of individual **tasks** in Canvas: create, assign to a user,
  set/adjust **deadline**, status, the **in-task discussion thread**, **external-guest invites**
  (scoped to the one task sheet), reminders + overdue nudges, and **CRM link-backs** when a task
  relates to an account/lead/deal.
- **triggers:** a user creates a task; **agent task requests** (sales-call agent from
  `call.analyzed`, cold-call agent, huddle bot, buddy "turn notes into tasks"); deadline timers
  (reminders / overdue).
- **queries:**
  - `canvas.tasks.forUser { userId, status? }`
  - `canvas.tasks.forProject { projectId }`
  - `canvas.tasks.forRecord { accountId|leadId|dealId }` (tasks linked to a CRM record)
  - `canvas.tasks.overdue { owner?|team? }`
- **actions/commands:**
  - `canvas.task.create { title, assigneeId, dueAt, projectId?, linkedRecord? }`,
    `canvas.task.assign|update|complete`
  - `canvas.task.comment { taskId, body }` (the in-sheet thread)
  - `canvas.task.inviteGuest { taskId, email }` (guest scoped to that sheet only)
  - `canvas.task.linkToRecord { taskId, type, recordId }` -> CRM **link-back** via CRM Admin
  - reminder / overdue nudge to the assignee via Buddy + comms.
- **default mode:** ENFORCE for create / log / comment / remind (additive, reversible); SUGGEST
  when an agent-generated task would assign work to someone other than the obvious owner.
- **emits:** `task.created`, `task.assigned`, `task.completed`, `task.overdue`,
  `task.commentAdded`.
- **subscribes:** `call.analyzed` (sales-call next steps), `transcript.ready`, huddle recaps,
  buddy commands.
- **access notes:** task visibility via `effectivePermission`; **external guests are scoped to the
  single task sheet** (no other workspace/page access); CRM link-back routed through the CRM Admin.
- **schema (`Task`):**
  ```ts
  z.object({
    id: z.string(),
    title: z.string(),
    description: z.string().nullish(),
    assigneeId: z.string().nullish(),
    creatorType: z.enum(['user','agent']),
    dueAt: z.string().nullish(),
    status: z.enum(['todo','in_progress','blocked','done']),
    projectId: z.string().nullish(),
    linkedRecord: z.object({ type: z.enum(['account','lead','deal']),
      id: z.string() }).nullish(),
    guests: z.array(z.string()),                 // external emails, sheet-scoped
  })
  ```

**Intra-domain flow:** agent/user -> G2 `task.create` (links to CRM record if relevant) ->
`task.created` -> G1 rolls it into a project + recomputes health -> deadline timers -> G2
reminders/overdue -> `task.overdue` -> G1 flags `project.atRisk` -> Buddy notifies the owner.
The Canvas Admin handles the call-repository writes + vector-DB ingest in parallel.

---

# Cross-domain wiring (all six domains)

```
Ads C1 ─ads.engagement.detected─▶ Sales-Intel A1 ─signal.detected─▶ CRM Admin ─crm.record.updated─▶ Outreach Admin ─▶ D2/D4 rewrite pending step (Flow B)
Outreach D5/D6 ─signal.detected─▶ CRM Admin ─crm.record.updated─▶ Outreach Admin (Flow B) ; D6 ─channelSwitch.proposed─▶ Buddy
Ads C1 ─ad conversion──────────▶ Inbound B1 ─lead.captured─▶ CRM Admin ; Inbound B2 ─lead.qualified─▶ B3 ─outreach.enroll─▶ Outreach Admin ─▶ D1 enrich + D2/D4 send
Inbound B3 ─lead.routed─────────▶ Ads C2 (attribution touch) ; ▶ CRM Admin (owner assigned)
Telephony(D3)/Huddle ─transcript.ready─▶ Sales-Intel A2 ─call.analyzed─▶ CRM Admin + A3 Deal-risk + A4 Coaching
Outreach D2/D3/D4 ─sent/opened/replied/bounced/logged─▶ CRM Admin E3 (timeline) ; reply ─▶ E2 stage->SQL
Enrichment D1 ─enrichment.*.changed─▶ CRM Admin E1 + Inbound B2 (re-score) + Sales-Intel A1
Outreach Admin ─suppression.added─▶ Ads C3 (mirror into suppression audience)
Sales-Intel A5 ◀─attribution.updated─ Ads C2 ; A5 ─forecast.updated─▶ Buddy
Contracts F1 ─contract.signed─▶ CRM Admin E2 (closed-won) ─▶ A5 Forecast + C2/C3 Ads (conversion+suppression) + Outreach (stop sequence)
Every domain Admin ──change──▶ CRM Admin E1/E2/E3 (single writer) ──crm.record.updated──▶ interested Admins
All reads/commands ──▶ CRM Admin E4 effectivePermission ──▶ filtered result / audited denial
```

All reads/writes pass `effectivePermission`. ENFORCE actions notify the user via Buddy after
the fact; SUGGEST actions (step rewrites, contract send, inferred stage jumps, disqualify,
routing conflicts, budget moves, task assignment, merge-on-conflict) become Buddy approval
requests before anything executes.
