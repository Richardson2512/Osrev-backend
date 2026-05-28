# Osrev - Product Requirements Document

**Tagline:** Osrev - The revenue OS for startups.
**Status:** v0.1 (research-stage PRD; nothing built yet).
**Author:** CPO.
**Reads with:** `docs/knowledge-base/*` (strategy) and `docs/research/01-04` (deep work this
PRD is built on).

> Reading note: this is a direction-setting PRD, not a final scope lock. Section 6 (the agent
> roster) is the CPO's proposed answer to Stage 2 of the agent-design process; treat it as a
> strong default to refine, not a fait accompli.

---

## 1. Vision and positioning

Osrev is an AI-native **Revenue OS for startups**: a layer of autonomous agents that run the
day-to-day work of a revenue team (enrich, reach out, call, capture conversations, update the
CRM, allocate, forecast, attribute) on top of **one unified operational graph**, fronted by a
**conversational buddy** that is the primary way humans interact with the system.

- **What it is:** one product = agents + graph + buddy. The buddy is the home; the agents do
  the work; the graph is the memory and the moat.
- **What it is not:** an all-in-one suite of disconnected modules; an enterprise Salesforce
  competitor; a web-search AI wrapper.
- **Positioning line:** "Osrev: the revenue OS for startups" / "Run your entire revenue engine
  from one intelligent system." Never "all-in-one workspace," "AI Slack replacement," or "save
  money."
- **Lead segment:** startups (0-1 and 1-10 stage). SMB and mid-market are expansion TAM, not
  the opening pitch.

## 2. The problem

A startup revenue team runs a duct-taped ~$500-800/mo stack (Zoho/Apollo/JustCall/HeyReach/
Instantly/Slack/Sheets/ads) with Zapier glue. Data lives in 8 places, the lead's full journey
is invisible, there are zero recommendations, zero signal monitoring, zero real attribution,
and a founder/ops person burns 10+ hours/month on coordination. It is not a sales process; it
is a coordination job. The competition is **inertia + Zoho + the fragmented stack**, not
Salesforce.

## 3. Strategy and moat

1. **Unified operational graph** - one schema for every revenue event (ad click, email, call,
   meeting transcript, contract, signal, chat). Hard to rebuild once integrated. The core asset.
2. **Platform-native AI** - agents reason over internal data only (no external web search),
   which compounds and cannot be wrapped. (Enrichment uses our own purchased + integrated data
   store, which is "internal" to the platform.)
3. **Self-updating, fully-visible CRM** - the CRM is a first-class layer users open to browse,
   search, inspect, and manually create or edit records. Agents continuously write activities
   and derive stage/score/next-step so manual entry is *optional, never required*; manual edits
   are first-class, audited, and teach the agents. The CRM is not hidden behind the buddy.
4. **Agent autonomy with a human-in-the-loop gradient** - every agent operates in
   **Observe -> Suggest -> Enforce** modes (borrowed from the Drason blueprint), so trust is
   earned before autonomy is granted.
5. **Everything is an audited event** - every agent action writes an audit row (cost, latency,
   reasoning, reversible) so the system is explainable and correctable. Intelligence
   incoherence (not feature parity) is the existential risk; auditability + correction defend
   against it.
6. **Network effect** - once 50+ customers exist, anonymized benchmarks make every customer's
   AI smarter, entirely within the platform.

## 4. Product principles

- **Comms first.** The communication layer + buddy is the home surface and the starting point.
  No huddles/screen-share in the wedge.
- **Conversation-first, but the CRM is always there.** The primary workflow is asking the
  buddy, but the CRM is a full, visible layer users can open any time to view data and make
  manual changes. Dashboards are secondary to conversation, not absent.
- **Buy the commodity, build the moat.** Offload carrier (telephony), meeting-capture infra,
  and base data behind swappable interfaces; build the UI, the graph, the agents, the data
  gravity.
- **Calm, high-signal, surgical.** No notification hell, no AI clutter, no gamification.
- **Configurable but easy.** HubSpot-easy, Salesforce-capable; no-code config + buddy-built
  automations; smart defaults day one.
- **Reversible + explainable.** Every auto-action can be undone and explains itself.

## 5. System architecture

Three planes (from the feature inventory): **Surfaces**, **Substrate**, **Agents**.

```
SURFACES   Communication + Buddy | CRM (records, lists, pipelines, manual edit) | Operational
           Rooms | Unified Inbox | Canvas
              ▲ humans interact here; agent output surfaces conversationally
AGENTS     autonomous Observe/Suggest/Enforce loops over the graph (Section 6)
              ▲ read/write the graph; coordinated by the buddy/supervisor
SUBSTRATE  Operational Graph (CRM) | Memory + Retrieval | Learning loop | Integrations |
           Enrichment Store | Capture/Telephony providers | Auth/Multitenancy | Audit
```

The six intelligence layers (the real company): Event Infrastructure -> Operational Graph ->
Memory+Retrieval -> Learning -> Reasoning -> Conversational Interface. See Section 9.

**Proposed stack (not yet started):** TypeScript end to end; Express + Prisma + Postgres for
the API/graph; BullMQ + Redis for agent workers (each agent runs as an independent worker
process); React frontend; **Kimi (k2)** as the buddy/agent reasoning model with a
provider-abstraction; object storage (S3/R2) for media; pgvector (or dedicated vector store)
for embeddings. Mirrors the Drason stack so its proven patterns transfer.

## 6. The agent roster (Stage 2 proposal)

Derived from the feature inventory. Each agent owns a data domain, runs autonomously in
Observe/Suggest/Enforce, and is callable by the buddy. The **Buddy** is the orchestrator; the
**Supervisor** routes events between agents.

| # | Agent | Owns | Core job |
|---|-------|------|----------|
| 0 | **Buddy (orchestrator)** | the conversation | Plans, calls agents/tools, assembles, answers conversationally; proactively surfaces high-signal items |
| 0b | **Supervisor** | event routing | Routes graph events to the right agent; enforces mode + budget |
| 1 | **Enrichment agent** | Enrichment Store + Person/Account fields | Monitors the purchased+integrated data store via CDC; updates CRM; raises change signals |
| 2 | **Outreach agent (email)** | sequences, mailboxes, deliverability | Runs multi-step email; routes to best mailbox; protects deliverability; classifies replies |
| 3 | **LinkedIn agent** | LinkedIn accounts, connection/message sequences | Connection + messaging within capacity limits |
| 4 | **Signal agent** | signals (LinkedIn + intent + ad) | Detects buying signals; scores; triggers outreach/ABM via Supervisor |
| 5 | **Telephony agent** | calls, dialer, call activities | Prioritizes call list, drafts openers, auto-logs, routes recordings to CI |
| 6 | **Conversation-intelligence agent** | meetings, recordings, transcripts | Auto-joins, records A/V, Whisper transcription, analysis, CRM write, tasks, recap email |
| 7 | **CRM agent** | the graph integrity | Derives stage/score/next-step from activities; detects stale deals + pipeline leaks; explains updates |
| 8 | **Allocation agent** | ownership, territory, capacity | Weighted explainable lead/account assignment; split ownership/commission; dynamic reallocation |
| 9 | **Forecasting agent** | pipeline, quota | Velocity-based forecast; what's-working/what's-leaking diagnostic |
| 10 | **Attribution agent** | touches -> revenue | Multi-touch attribution, revenue-attributed ROAS |
| 11 | **Ads-optimization agent** | ad platforms | Conversion uploads, audiences/suppression, budget reallocation recs |
| 12 | **Coaching agent** | rep performance | Top-vs-struggling patterns; coaching tied to real recordings |
| 13 | **Commission agent** | comp | Live commission from allocation + close; accelerators/clawbacks; payout summaries |
| 14 | **Contract agent** | contracts, e-sign | Stage-triggered contract workflows; term/redline flags |

MVP agents (Phase 1, see Section 12): Buddy, Supervisor, Enrichment, Outreach (email),
LinkedIn, Signal, CRM. Conversation-intelligence + Telephony in Phase 2. Allocation/Forecasting/
Attribution/Ads/Coaching/Commission/Contract in Phase 3+.

For each agent, Stage 3 (capabilities) and Stage 4 (intelligence layer) will be specified in a
per-agent spec under `docs/specs/agents/<agent>.md`. Template in Section 10.

## 7. Module specifications

### 7.1 Communication + Buddy (Surface, Phase 1)
- Operational messaging: channels/threads bound to Account/Deal/Campaign/Team.
- The buddy: conversational, omnipresent (in rooms, records, inbox), proactive but high-signal.
- Conversational retrieval + action: "show me", "why", "predict", "draft", "do X".
- Buddy renders multi-agent results as one answer with sources/reasoning + one-click actions.
- Unified inbox across email/LinkedIn replies.

### 7.2 CRM / Unified Graph (Surface + Substrate, Phase 1; the core)
Per research 01. One `Person` (lifecycle-stage, no separate Lead object, no manual convert),
`Account`, `Deal`, `Activity` (the spine), typed labeled `Association` edges, configurable
`Pipeline`/`Stage`, `Task`, `Signal`, custom objects/fields. Self-updating from activities and
agent-derived fields, **but a fully visible, manually editable layer**: users browse records,
lists, and pipelines (table / board / list views), and can create or edit any field by hand;
manual edits are first-class and audited. Agent-assisted (non-blocking) stage gates;
conversational config and retrieval; record UI is an Operational Room. Simple
role+team+ownership permissions for v1.

### 7.3 Data Enrichment (Substrate + Agent, Phase 1)
Per research 03A. Own backend Enrichment Store seeded by a purchased 3rd-party dataset +
waterfall integrations; identity resolution; CDC monitor agent updates CRM and raises change
signals. GDPR/CCPA + suppression handling.

### 7.4 Outbound: Email (Agent, Phase 1)
Sequences + A/B variants + conditional personalization; Gmail/M365/SMTP mailboxes; per-ESP
performance routing; deliverability protection (reputation, DNSBL, bounce/DSN parsing, feedback
loops, auto-pause + healing); warmup; open/click/reply tracking; reply classification. (Drason
is the build blueprint for the hard deliverability parts.)

### 7.5 Outbound: LinkedIn + Signals (Agent, Phase 1)
Connection + message sequences within per-account capacity limits; LinkedIn signal monitoring
(post engagement -> qualified lead); general intent signals; signal-driven icebreakers;
Observe/Suggest/Enforce on signal actions.

### 7.6 Telephony / Cold Calling (Agent + Surface, Phase 2)
Per research 03B. 3rd-party provider behind a `TelephonyProvider` interface; embedded dialer
UI; auto-logged call activities; recordings flow into conversation intelligence; cold-call
agent prioritizes + drafts openers + post-call tasks; consent layer.

### 7.7 Conversation Intelligence (Agent, Phase 2)
Per research 02. Calendar-triggered auto-join (Recall.ai-style `CaptureProvider`), record audio
+ video, store media, WhisperX transcription (diarized, word-timestamped), Kimi analysis
(summary/objections/risk/sentiment/next-steps), CRM write (call Activity + Deal updates +
signals), auto-created assigned Tasks, recap email to attendees, indexed for retrieval. Strict
two-party-consent disclosure + recording indicator + Consent records.

### 7.8 Pipeline & Deal Management (Surface + Agent, Phase 2)
Configurable pipelines/stages; automatic stage progression from activity; stale-deal +
pipeline-leak detection; next-best-action.

### 7.9 Allocation, Forecasting, Commission (Agents, Phase 3)
Per research 01 + strategy docs. Weighted explainable allocation with split ownership/commission
and dynamic reallocation; velocity forecast + what's-working/what's-leaking; live commission as
a byproduct of allocation + close.

### 7.10 Ads / Marketing / Attribution (Agents, Phase 3)
Per research 04. Connect Google/Meta/LinkedIn ads; revenue-attributed ROAS + multi-touch
attribution; bidirectional signal flow (offline conversions, suppression, lookalikes); ad
engagement triggers outbound; budget optimization; PPL/affiliate quality scoring.

### 7.11 Contracts & Knowledge/Canvas (Phase 3+)
Contract management + e-sign with stage-triggered workflows; Notion-style canvas (pages, tables,
kanban) that is agent-readable + writable (agents draft playbooks/briefs/recaps into it).

## 8. Data model (graph) overview

Nodes: Organization, User/Team, Account, Person, Deal, Activity, Recording, Task, Signal,
Campaign, Pipeline/Stage, Contract, Commission, CustomObject. Edges: typed Associations
(Person-Account roles, Deal-Person stakeholder roles, Account-Account hierarchy), ownership,
attribution (touch->credit->revenue). Every node carries audit/StateTransition history. Derived
rollups (engagement score, deal velocity, health, last touch, next step) are computed by agents.

## 9. Intelligence layer (per research + strategy doc 6)

- **Memory:** short-term (conversation), medium-term (workflow), long-term (org graph).
- **Retrieval:** hybrid (vector + graph + keyword + metadata filter + behavioral + temporal
  ranking), permission/role/account-aware. Not vanilla RAG.
- **Learning loop:** outcome-aware accumulation (which behaviors/sequences/objections correlate
  with revenue); deterministic rule-engines now, LLM judgment later; benchmarks at scale.
- **Reasoning:** Kimi-based agent reasoning; structured outputs; per-call audit.
- **Response orchestration:** the hardest UX problem; decide when to speak/summarize/stay
  silent/alert. High-signal prioritization, not raw output.

## 10. Per-agent spec template (for Stages 3-4)

Each agent gets `docs/specs/agents/<agent>.md` with:
1. **Mandate** - one sentence.
2. **Owns** - data domain (graph objects).
3. **Triggers** - events/schedules that wake it.
4. **Capabilities** - the discrete actions it can take (Stage 3).
5. **Modes** - what Observe/Suggest/Enforce mean for this agent.
6. **Intelligence** - model, prompts, retrieval inputs, learning signals, deterministic vs LLM
   (Stage 4).
7. **Outputs** - graph writes, tasks, messages, audit.
8. **Guardrails** - rate limits, consent, cost caps, human-approval gates.
9. **Metrics** - quality + value KPIs.

## 11. Integrations and build-vs-buy

| Capability | Decision | Interface |
|------------|----------|-----------|
| Enrichment data | Buy dataset + integrate providers; own the store | Enrichment Store + providers |
| Telephony | Buy provider (Twilio/Telnyx/JustCall) | `TelephonyProvider` |
| Meeting capture | Buy infra (Recall.ai); native recording later | `CaptureProvider` |
| Transcription | Build on open-source WhisperX | internal |
| Email sending | Build (own mailboxes, ESP routing, deliverability) | internal |
| LinkedIn | Build outreach + signal (within ToS limits) | internal |
| Calendar | Integrate O365 + Google | internal |
| Ads | Integrate Google/Meta/LinkedIn APIs | internal |
| Buddy/agent model | Kimi k2, provider-abstracted | LLM provider iface |

## 12. Phased roadmap

- **Phase 0 (now):** research + PRD + per-agent specs. No code.
- **Phase 1 - MVP wedge ("the anti-Zoho"):** Comms + Buddy, self-updating CRM, Enrichment
  (store + monitor agent), Cold outreach (email + LinkedIn + signal). Proves: unified timeline,
  no manual CRM entry, conversational retrieval, agents doing real work. Target = startups.
- **Phase 2 - the voice/meeting layer:** Telephony (dialer) + Conversation Intelligence
  (auto-join, record, transcribe, CRM + tasks + recap). This is a strong standalone wow.
- **Phase 3 - the revenue brain:** Allocation + Commission, Forecasting, Ads + Attribution,
  Coaching, Pipeline intelligence.
- **Phase 4 - expansion:** Contracts/e-sign, Canvas/knowledge, huddles/AI meetings, SMB/
  mid-market upmarket motion, network-effect benchmarks.

## 13. Pricing and packaging (working model)

Lead with land-and-expand for startups (cheap to start, value-priced as it consolidates the
stack). Free/complimentary comms + canvas + lightweight buddy to drive adoption (data gravity).
Paid Revenue Intelligence seats for the agent capabilities. Tension to resolve later: a 5-person
startup feels price differently than a 30-person one; decide entry-tier anchor (cheap-to-land
vs consolidation-value). Detailed tiers TBD after Phase 1 scope locks.

## 14. Success metrics

- **Activation:** time-to-first-value (first agent action / first buddy answer with live data).
- **The wedge metric:** % of CRM updates made by agents vs humans (target: ~100% auto).
- **Engagement:** daily buddy interactions per seat; rooms/accounts touched.
- **Outcome:** reply/meeting/close rates vs the customer's pre-Osrev baseline; pipeline created.
- **Trust:** agent-action acceptance rate (suggestions approved), override rate trending down.
- **Retention/expansion:** seat + module expansion; logo retention; data-gravity depth.

## 15. Risks (and mitigations)

- **Intelligence incoherence** (biggest): bad retrieval/hallucination collapses trust. Mitigate
  with audited, reversible, explainable actions + the Observe/Suggest/Enforce gradient +
  deterministic-first logic.
- **Cold start:** no data day one. Mitigate with import intelligence (migrate Zoho/Apollo on
  day one) + the owned enrichment store + benchmarks at scale.
- **Scope/breadth trap:** stay narrow (startups, comms+CRM+outbound wedge) before expanding.
- **LinkedIn ToS fragility:** pace conservatively; treat as one channel, not the whole value.
- **Ad-platform API limits:** design to supported conversions/audience APIs.
- **Recording compliance:** strict all-party-consent default + disclosure + consent audit.
- **Build burden:** offload commodity/compliance layers behind swappable interfaces.

## 16. Open questions

1. Single wedge feature that lands a startup in week one (CRM+outbound is the bet; validate).
2. Entry-tier pricing anchor (land-cheap vs consolidation-value).
3. Enrichment dataset provider + license terms (storage + redistribution rights).
4. Telephony provider choice (programmability vs turnkey).
5. Meeting-capture: Recall.ai-only vs native recording for Zoom/Teams to cut cost at scale.
6. How aggressive is Enforce mode at launch vs Suggest-only until trust is earned.
7. Data residency + consent posture for non-US customers (GDPR).

---

### Next steps in the agent-design process
1. Validate/trim the **agent roster** (Section 6) - Stage 2 checkpoint.
2. For each Phase-1 agent, write the **per-agent spec** (Section 10 template) - Stages 3 + 4.
3. Lock the **graph schema** (Section 8) - the substrate everything depends on.
4. Then, and only then, decide whether to begin Phase 1 build.
