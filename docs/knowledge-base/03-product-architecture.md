# 03 - Product Architecture

## The mental model

```
THE AGENT LAYER          (the actual product)
   |        |        |        |
 Email   LinkedIn  Calling  Signals      (data sources + execution channels = pipes)
   |        |        |        |
UNIFIED CRM / OPERATIONAL GRAPH           (the data store = storage)
```

Channels are pipes. The CRM is storage. The agents are the product. The graph is the moat.

## The six layers (the real company)

The features (CRM, dialer, e-sign, chat, canvas) are solvable engineering. The defensible
company is these layers:

1. **Event Infrastructure** - captures everything (outreach, calls, meetings, contracts,
   ads, chats, workspace activity).
2. **Operational Graph** - unifies people, accounts, meetings, signals, contracts,
   activities. Includes identity resolution (same person as LinkedIn profile, CRM contact,
   email, meeting attendee, Slack user, contract signer) and ontology mapping (Salesforce
   "Closed Won" = HubSpot "Customer" = Zoho "Converted"). This is organizational
   knowledge-graph engineering.
3. **Memory + Retrieval** - makes historical intelligence usable.
4. **Intelligence Layer** - learns patterns, outcomes, benchmarks, behaviors (operational
   intelligence accumulation, NOT LLM training).
5. **Reasoning Layer** - synthesizes recommendations, predictions, guidance.
6. **Conversational Interface** - makes intelligence accessible naturally.

Scalability and the features are not the hard part. The learning/retrieval/understanding/
response/migration layers are. Hardest hires: distributed systems, data infra, retrieval,
ML infra, ontology/data-modeling, AI orchestration. Detail in 06.

## The self-updating ("invisible") CRM

Old CRM assumes humans manually maintain truth (reps log notes, AEs update stages, managers
update forecasts, ops cleans data). That model is broken: people hate CRM updates, so data
goes stale, incomplete, politically manipulated.

Here, activity itself becomes the CRM update:
- email sent -> CRM updated automatically
- call completed -> CRM updated; objections + next steps extracted
- LinkedIn reply received -> CRM updated
- discovery call finished -> pain points, budget signals, decision makers, timeline extracted
- contract opened -> opportunity updated
- pricing page visited -> intent score updated

Reps never feel "I am updating CRM"; they feel "I am working." The platform observes,
structures, indexes, reasons, and updates in the background. Because the CRM updates itself,
retrieval becomes conversational: users ask the buddy ("Why are enterprise deals slowing
down?", "Which SDR handles fintech objections best?", "Show me accounts that engaged but
went cold"), and dashboards become secondary supporting surfaces.

## The agents

Each agent owns a data domain, has a monitoring + execution job, and coordinates with other
agents over the shared graph (no independent external API calls).

- **Enrichment agent** - watches contacts/accounts; detects stale/missing data, job changes,
  funding, hiring signals; updates fields; pauses/updates sequences when a contact changes
  role.
- **Outreach agent** - monitors engagement across email/LinkedIn/calling; detects cold
  prospects; recommends channel switching and optimal send times; surfaces what is working
  (subject lines, sequences) and auto-updates active sequences.
- **Signal agent** - monitors accounts for buying signals (pricing page visits, open spikes,
  multiple contacts engaging); triggers priority outreach; surfaces high-intent accounts
  with recommended next actions.
- **CRM agent** - watches every interaction; auto-updates deal stages from activity; detects
  stale deals against historical close timelines; flags pipeline leaks (stage-to-stage drop
  vs historical average).
- **Allocation agent** - see "Allocation" below.
- **Revenue agent** - watches pipeline velocity, stage distribution, historical close rates;
  forecasts month/quarter without anyone pulling a report; calculates live commission as
  deals move.
- **Coaching agent** - watches call transcripts, email/LinkedIn performance per rep;
  identifies top-performer vs struggling-rep patterns; surfaces specific, actionable
  coaching tied to real recordings (not generic advice).

The agents surface findings on one screen ("what's working / what's leaking" revenue
diagnostic), having already decided what to do, awaiting approval or running on set rules.

## Allocation (lead / ABM account assignment)

The hardest broken process in mid-market. Round robin and territory mapping break on
conflicts. Design principles:

- **Multi-dimensional weighted scoring**, not single-rule. Factors with weights, e.g.:
  territory match, vertical expertise, current capacity, historical close rate for the
  profile, deal-size alignment. Produces a scored recommendation with a reason.
- **Explainable** - every decision shows its reasoning in the manager dashboard; one-click
  override; overrides logged to recalibrate weights.
- **Fairness-aware** - resolves the territory-vs-vertical conflict (e.g. North Carolina is
  John's territory but fintech is George's forte) via:
  1. Split ownership + split commission (primary owner runs the deal; territory owner gets
     credit and a commission share, defined automatically by dimension strength).
  2. Capacity balancing over rolling 30-day windows (portfolio balancing, not per-lead).
  3. Manager transparency + override.
- **Dynamic and continuous**, not a one-time event: reassign on leave, SLA breach, sudden
  intent spike (escalate SDR -> AE), or 14-day silence; every closed deal feeds the scoring
  model. This is the compounding intelligence loop rule-based systems cannot replicate.

Surfaces as (1) an allocation rules engine (round robin / weighted / manual / AI-recommended,
capacity thresholds, vertical+territory mapping, SLA timers) and (2) a live allocation
dashboard + territory health view (load, capacity %, pipeline-vs-quota, fairness score,
projected attainment by pipeline quality).

For target segment this replaces: a RevOps hire (0-1 stage), a Monday-morning spreadsheet
(1-10 stage), a 3-4 person RevOps team (mid-market).

## Commissions

Not a standalone product (no separate EverStage/Spiff). A native real-time byproduct of
deal ownership + allocation history: the split is known at allocation; on closed-won the
agent calculates commission instantly, handles accelerators and clawbacks, updates each
rep's live earnings, and generates the finance payout summary. Reps trust it because the
data is the same data the deal happened in.

## The canvas (Notion-style workspace)

Notion is fundamentally a flexible-schema database + block editor + permissions + API. A
focused version is a ~3-4 month build (block editor, pages/subpages, table+kanban views,
@mentions of contacts/deals, agent-indexed content, real-time collaboration, permissions).

Why it matters here: it converts context that normally lives outside the CRM (battle cards,
playbooks, meeting notes, campaign briefs, account research) into connected, agent-readable
data. It is where agents surface findings in long-form (suggested playbook updates, battle
card drafts, sequence templates, campaign briefs with results flowing back). Notion is
static documentation; this canvas is living agent output humans can edit and approve.

The three-layer loop the canvas completes:
```
Revenue Intelligence Layer  (agents, forecasting, attribution, coaching)
        ^
CRM + Execution Layer        (contacts, deals, outreach, calls, contracts)
        ^
Knowledge Layer              (canvas, playbooks, notes, briefs, battle cards)
```
Knowledge informs execution; execution generates intelligence; intelligence updates
knowledge. Notion has only the knowledge layer; HubSpot treats knowledge as an afterthought;
Gong has intelligence disconnected from knowledge and execution. This product has all three
in one data model.

Caution: keep the canvas operationally contextual (account rooms, campaign rooms, deal
collaboration, onboarding docs, strategy huddles, AI reports, revenue meetings). Do NOT
build Discord-level communities, a Slack marketplace, advanced wikis, generic project
management, or social features. That is death by scope expansion.

## The hardest integration: paid ads / PPL / PPC attribution

Most CRMs treat ads as a UTM afterthought. The real need: bidirectional signal flow (feed
CRM outcomes back to Google/Meta as negative/positive audience signals), revenue-attributed
ROAS (closed revenue, not lead count), PPL/affiliate network management with quality-scored
auto-throttling, and cross-channel attribution. No SMB tool does this in one data model.
Validate the granularity Google/Meta APIs actually allow (privacy restrictions tightening).
