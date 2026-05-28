# Osrev Agent Hierarchy (architecture blueprint)

The internal "org chart" of agents, how they talk, and how Buddy uses them. This is the
blueprint we build the platform against. Status: design locked (2026-05-27); not yet built
as a layer (current code has a v0 buddy + a single monitor worker; see "Build plan").

## 1. Principles

- **Three tiers.** Buddy (top) → domain **Admin agents** (middle) → **individual agents**
  (bottom). Buddy talks only to Admins; Admins supervise their individual agents and
  coordinate with each other; individual agents do the real-time work.
- **Buddy never touches data.** It interprets the request, asks the relevant Admin(s),
  consolidates + structures their answers, and replies conversationally. It can also **act**
  (issue commands / relay approvals), not just read.
- **The CRM is the system of record**, written only through the CRM Admin. Everyone else
  requests changes through it.
- **Admins keep a live cached view** of their domain (kept fresh by their individual agents'
  events) so Buddy gets instant answers; the CRM remains the durable source of truth.
- **Autonomy is graded** per agent/action: OBSERVE / SUGGEST / ENFORCE. Suggestions are
  approved by the user *through Buddy*, never by hand-editing.
- **Permission-aware.** Buddy passes the requesting user; Admins resolve
  `effectivePermission(user, resource, action)` and filter every query/command. The human
  access model (open-by-default, explicit gates, sensitive-by-default categories, two axes:
  seniority + functional role, tiered overrides) is specified in `access-control.md`.

## 2. The tiers

### Tier 1 - Buddy (orchestrator + actuator)
Connected to every domain Admin. On a user message it: (a) plans which Admins can answer or
act, (b) fans out queries/commands, (c) consolidates + structures the results, (d) replies
conversationally. Also receives proactive notifications and approval requests from Admins and
surfaces them to the user. No direct data/DB/RAG access.

### Tier 2 - domain Admin agents (supervisors)
One per domain. Responsibilities:
- Supervise the domain's individual agents.
- Maintain a **live cached view** of the domain (subscribe to its agents' events).
- Coordinate cross-domain over the **event bus** (e.g., Outreach Admin ↔ CRM Admin).
- Translate domain changes into CRM-update commands to the **CRM Admin**.
- Answer Buddy's queries and accept Buddy's commands; route them to the right individual agent.

### Tier 3 - individual agents (workers)
Each owns one sub-function, monitors/works in real time, reports up to its Admin, and (in
ENFORCE) executes actions; (in SUGGEST) proposes them.

## 3. Domains and agents

| Domain | Admin | Individual agents |
|--------|-------|-------------------|
| **Outreach** | Outreach Admin | Enrichment monitor, Cold-email monitor, Cold-call (SDR manual) monitor, LinkedIn-outreach monitor, LinkedIn-signal monitor, Email-signal monitor |
| **Inbound Lead** | Inbound Admin | lead-capture monitor, qualification monitor, routing/allocation monitor, **visitor de-anonymization agent** (cost-tiered pixel + identity waterfall) |
| **Ads** | Ads Admin | campaign monitor, attribution monitor, budget monitor |
| **Sales Intelligence** | Sales-Intel Admin | conversation-intelligence agent, deal-risk agent, coaching agent, forecasting agent, **commission agent** (live comp, sensitive), **3rd-party signal agent** (intent data) |
| **CRM** | CRM Admin | internal "section" agents that **write** records (contacts, accounts, deals, activities). Only writer of the system of record. |
| **Contracts** | Contracts Admin | contract-lifecycle / e-sign monitor |
| **Canvas** | Canvas Admin | **project-management agent**, **task-management agent** (+ the Admin's call-repository write-path: recordings/transcripts -> pages -> CRM link-back + vector-DB ingest). Notion-for-the-team, $250/yr add-on. |
| **Communication** | (special, no Admin-monitoring) | **Huddle agent** invoked on demand to join a meeting, transcribe, and extract/assign tasks. No ambient monitoring of conversations (privacy/trust). |

**Shared resources (not domains):**
- **3rd-party signal feeds** - external intent/signal data the signal agent watches.

> Open placement note: the **3rd-party signal agent** is listed under Sales Intelligence but
> its job is cross-domain (it feeds the CRM Admin, which then drives Outreach). Could become
> its own small "Signals" domain later; behavior is identical either way.

## 4. Communication channels

Two channels between agents:

1. **Query channel (request → response).** Synchronous reads. Used Buddy→Admin ("give me X")
   and Admin→individual. Returns structured data.
2. **Event bus (publish/subscribe).** Asynchronous "something happened." Used to push state
   up the chain and for admin↔admin coordination. Events are **typed and idempotent** so loops
   (e.g., the signal→rewrite loop) cannot run away. "X informs Y" = X publishes an event that
   Y subscribes to.

Commands (Buddy→Admin→individual to *do* something) ride the query channel as request/response
so the caller gets an execution result.

## 5. Autonomy modes (OBSERVE / SUGGEST / ENFORCE)

Every action-capable agent runs in one of three modes (configurable per agent/workspace):

- **OBSERVE** - detect + log + surface as info to Buddy. No change proposed.
- **SUGGEST** - detect + **propose** a change. The proposal flows up to Buddy as an
  **approval request**. Buddy tells the user what it wants to do and why; the user approves or
  declines *in conversation*; on approval Buddy sends a **command** down to the Admin, which
  has the individual agent execute. The user never hand-edits.
- **ENFORCE** - execute automatically, emit an event up the chain, Buddy is notified, and Buddy
  proactively tells the user "this happened" (FYI, no approval).

## 6. Core flows

### Flow A - keep the CRM correct (push up)
individual agent detects an event → reports to its domain Admin → domain Admin informs the
**CRM Admin** (event) → CRM Admin tells its internal section agent → record updated. Continuous.

### Flow B - signal → in-flight message rewrite (the feedback loop)
3rd-party signal → **signal agent** → **CRM Admin** updates the account → CRM Admin informs the
**Outreach Admin** → Outreach Admin tells the relevant **individual outreach agent**, which
regenerates the **not-yet-sent** step (e.g., step 1 sent, step 2 pending → step 2 content is
rewritten around the new signal). Then:
- **ENFORCE mode:** the rewrite is applied automatically → change reported up (Outreach Admin →
  CRM Admin, record stays current) → Buddy notified → Buddy tells the user it happened.
- **SUGGEST/OBSERVE mode:** the agent produces the proposed rewrite → up to Buddy as an
  approval request → Buddy shows the user the new version → user approves → Buddy commands the
  Outreach Admin → agent applies it → reported up to CRM Admin.

### Flow C - Buddy answers a query (pull)
user → Buddy → routes to the relevant Admin(s) → Admins return their cached/queried domain data
→ Buddy consolidates + structures → one conversational answer.

### Flow D - Buddy acts (command / approval)
user tells Buddy to do something ("pause Acme's sequence") OR approves a pending proposal →
Buddy issues a command to the owning Admin → Admin → individual agent executes → result flows
back → Buddy confirms to the user. CRM is updated via the CRM Admin as a side effect.

## 7. Object taxonomy (for the contract)

- **Event** `{ id, type, domain, source, payload, occurredAt }` - e.g.
  `outreach.email.replied`, `signal.detected`, `crm.record.updated`, `contract.signed`,
  `enrichment.contact.changed`. Idempotent, append-only, audited.
- **Query** `{ capability, params }` → **QueryResult** `{ data, asOf }`.
- **Command** `{ action, params, actor }` → **CommandResult** `{ ok, effect, error? }` -
  e.g. `outreach.sequence.pause`, `outreach.step.rewrite`, `crm.record.update`.
- **Proposal** `{ id, agent, action, rationale, preview, mode }` - emitted in SUGGEST mode;
  Buddy turns it into a user-facing approval. **Approval** `{ proposalId, decision, by }` →
  Buddy dispatches the corresponding Command.

## 8. Agent contract (uniform shape)

Every agent (individual or Admin) exposes:
- `id`, `domain`, `tier` (admin|individual), `mode` (observe|suggest|enforce; n/a for read-only)
- `capabilities` it can answer (for the query channel)
- `handleQuery(query) -> QueryResult`
- `handleCommand(command) -> CommandResult`
- `subscriptions` (event types it consumes) + the events it `emit`s
Admins additionally maintain a cached domain view and a routing table of their individual agents.

## 9. Buddy internals

- **Router/planner** (LLM, Kimi): map the user's message to {Admins, capabilities} for a read,
  or to {Admin, command} for an act, or recognize an approval.
- **Fan-out**: query/command the chosen Admins in parallel.
- **Consolidator** (LLM): merge multi-Admin structured results into one grounded, structured,
  conversational reply (with the option to cite which domain each fact came from).
- **Proactive inbox**: receives ENFORCE notifications and SUGGEST approval requests from Admins
  and surfaces them to the user (via the comms floater / notifications), then dispatches
  approved commands.

## 10. Build plan (how we get there from today)

Today: a v0 `/buddy/ask` (intent-match + direct DB reads) and one monitor worker. Target = the
hierarchy above. Phased:

1. **Agent runtime**: an `agents/` module - a registry, the event bus (in-process emitter for
   v1), and the query/command dispatch. Base `Agent` class implementing the §8 contract.
2. **Promote existing logic into agents**: the enrichment monitor worker becomes the
   *Enrichment individual agent*; the outreach dispatcher logic becomes the cold-email /
   LinkedIn / signal individual agents; their writes route through the *CRM Admin*.
3. **Admin agents**: Outreach Admin + CRM Admin first (they carry Flows A & B), each with a
   live cached view + event subscriptions + command routing.
4. **Buddy as orchestrator**: replace the v0 direct-query buddy with the router + fan-out +
   consolidator that talks to Admins only. Wire Kimi here.
5. **Autonomy + approvals**: implement OBSERVE/SUGGEST/ENFORCE, the Proposal→Approval path
   through Buddy, and the proactive inbox.
6. **Remaining domains**: Inbound, Ads, Sales-Intel (incl. signal agent + the Flow-B rewrite),
   Contracts, and the on-demand Comms huddle agent. Canvas wired as a shared tool for Admins.
7. **Promote to real workers/queues** (BullMQ) and/or MCP interfaces as agents become
   independent processes; swap the in-process bus for a durable one.

## 11. Why this shape

- Mirrors the strategy docs' "each process is an agent; Buddy asks them and consolidates."
- Centralizing writes in the CRM Admin keeps one auditable source of truth.
- The event bus + typed events make the cross-domain reactions (signal → rewrite) explicit and
  safe; the autonomy gradient keeps trust (nothing irreversible happens silently unless the
  workspace opted into ENFORCE).
- Buddy stays thin and replaceable: a planner + consolidator + actuator over a clean agent API.
