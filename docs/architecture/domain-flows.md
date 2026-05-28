# Osrev Intra-Domain Flows (how agents inside one domain hand off)

The choreography *within* each domain: how a domain's individual agents trigger one another, where
the **Admin** supervises, where the **autonomy gate** (OBSERVE/SUGGEST/ENFORCE -> Buddy) sits, and
the **boundary** where the domain hands off to the CRM Admin / Buddy / other domains. Builds on
`agent-hierarchy.md` (tiers, channels, modes), `agents-detail.md` (per-agent specs + agent IDs),
and the cross-domain map at the end of `agents-detail.md`. Agent IDs: A1-A5, B1-B4, C1-C3, D1-D6,
E1-E4, F1-F2.

## 0. The intra-domain pattern (read this first)

Within a domain, individual agents coordinate by **event-driven choreography**, not by the Admin
relaying every hop:

- **Event-up / command-down.** Each individual agent `emit`s typed events; downstream agents in
  the same domain `subscribe` to them and react. The **Admin observes the whole in-domain event
  stream** to keep its **live cached view** fresh - it is *not* a per-hop bottleneck.
- **The Admin owns three things, not the pipeline plumbing:** (1) the cached view + query
  consolidation for Buddy, (2) **the autonomy gate** - it intercepts any **SUGGEST** proposal and
  routes it to Buddy for approval *before* the next agent is allowed to act; ENFORCE actions flow
  through and the Admin just notifies Buddy after, (3) **the domain's external edges** - the only
  component that emits to the **CRM Admin** (writes) and to **other domain Admins**.
- **CRM Admin is still the only writer.** Any `crm.*` command an individual agent "does" is a
  request routed through its Admin -> CRM Admin -> E4 permission gate -> section agent.
- **Idempotent, typed events** mean a re-fired event can't double-run a pipeline (the
  `SequenceStepExecution`-style guards from the Drason port apply per domain).

Legend in diagrams: `─event─▶` event-bus edge · `═cmd═▶` command (query channel) · `⟂Buddy` =
SUGGEST gate (pause for user approval) · `⊳CRM` = write request to CRM Admin.

---

## 1. Inbound Lead — capture funnel (B4 → B1 → B2 → B3)

A linear funnel; each stage gates the next. The de-anon agent feeds the front; routing hands off
to Outreach at the back.

```
entry points ─────────────┐
 form / chat / demo / ad   │
 conversion (ads.conversion.captured)
                           ▼
[B4 visitor de-anon] ─visitor.identified─▶ [B1 lead-capture] ─lead.captured─▶ [B2 qualification]
   (Tier1+3 ENFORCE,                         (dedup/identity-resolve,            (Fit+Behavior+Intent
    Tier2 BYOK gated)                          create/merge ⊳CRM)                  score, set stage)
                                                                                    │
                                          lead.qualified ◀───────────────────────┘
                                                │
                                                ▼
                                      [B3 routing/allocation]
                                       clean case → ENFORCE: assign ⊳CRM + outreach.enroll ═▶ Outreach Admin
                                       conflict   → ⟂Buddy (ranked options) → approve → assign
                                       disqualify proposed by B2 → ⟂Buddy before stage flips
```

- **Inbound Admin** watches `visitor.identified / lead.captured / lead.qualified / lead.routed`
  to keep its "new + unrouted leads" cached view; enforces the **speed-to-lead SLA timer** and
  escalates `routing.conflict` / `sla.breached` to Buddy.
- **Autonomy gates:** B4 Tier-2 is opt-in+budget-gated (not per-visitor approval); B2 ENFORCEs
  scoring but a **disqualify** is SUGGEST; B3 ENFORCEs clean assignment but **conflicts** are
  SUGGEST.
- **Boundary out:** `outreach.enroll` -> Outreach Admin (D1/D2/D4); every create/merge/assign
  -> CRM Admin.

---

## 2. Outreach — two interleaved flows + a safety layer

Outreach runs an **enroll→send pipeline** and a **signal→rewrite loop** (Flow B), both policed by
the **mailbox-healing safety layer**.

**2a. Enroll → enrich → sequence → send**
```
outreach.enroll ─▶ [D1 enrichment] ─enrichment.contact.changed─▶ (gaps filled ⊳CRM)
                        │
                        ▼  (contact ready)
        [D2 cold-email] / [D4 LinkedIn] ══ step-due timer ══▶ send
                        │  every send checks: suppression list + mailbox health (phase=HEALTHY/WARM)
                        ▼
        outreach.email.sent|opened|replied  ─▶ ⊳CRM (E3 timeline) ; reply ─▶ E2 stage→SQL + auto-pause
        [D3 cold-call] SDR-triggered ─▶ transcript.ready ─▶ Sales-Intel A2
```

**2b. Signal → in-flight rewrite (Flow B, intra-domain leg)**
```
[D5 LinkedIn-signal] / [D6 email-signal] ─signal.detected─▶ (CRM Admin updates account)
                                                   │ crm.record.updated
                                                   ▼
                                          Outreach Admin ═route═▶ [D2/D4] rewrite the NOT-yet-sent step
                                            ENFORCE → apply + notify Buddy ; SUGGEST → ⟂Buddy preview → approve → apply
```

**2c. Healing safety layer (gates 2a)**
```
bounces/complaints/DNSBL ─▶ [mailbox-health monitor] ─threshold breach─▶ [healing pipeline]
   HEALTHY→WARNING→PAUSED→QUARANTINE→RESTRICTED_SEND→WARM_RECOVERY→HEALTHY (ENFORCE auto-pause, Buddy FYI)
   → D2/D4 sender selection only picks mailboxes in a sendable phase (this is the send gate above)
```

- **Outreach Admin** holds the cached view of in-flight sequences + deliverability; owns the
  **suppression list** (emits `suppression.added` → Ads C3); routes the Flow-B rewrite.
- **Autonomy gates:** approved-sequence sends + logging + auto-pause-on-reply = ENFORCE; **step
  rewrites** = SUGGEST (unless workspace opted in); **auto-pause/quarantine** of a degraded
  mailbox = ENFORCE-then-notify; dialing = always human-initiated.
- **Boundary out:** all touches → CRM Admin (E3); `transcript.ready` → Sales-Intel; `signal.*`
  participates in Flow B; `suppression.added` → Ads.

---

## 3. Ads — measurement chain (C1 → C2 → C3) + two outward taps

```
platform sync/webhooks ─▶ [C1 campaign monitor] ─ads.synced─▶ (writes ad activity ⊳CRM)
        │                                   │
        │ (known account engages)           │ links lead.captured → campaign
        ├─ads.engagement.detected─▶ Sales-Intel A1     ┘
        │
        ▼
[C2 attribution] ─attribution.updated─▶ [C3 budget/optimization]
   (stitch touch→deal→revenue,             conversions/audiences → platforms (ENFORCE)
    revenue-attributed ROAS)               budget moves → ⟂Buddy (money = SUGGEST)
        │
        └─attribution.updated─▶ Sales-Intel A5 (forecast)
```

- **Ads Admin** holds the spend/ROAS/attribution cached view; coordinates with Inbound (ad
  conversion → B1) and Sales-Intel (engagement → A1; attribution → A5).
- **Autonomy gates:** campaign sync + attribution = OBSERVE; **offline-conversion uploads +
  suppression-audience sync** = ENFORCE; **budget changes** = SUGGEST (money movement → Buddy).
- **Boundary out:** ad activity → CRM Admin; `ads.engagement.detected` → Sales-Intel A1;
  `ads.conversion.captured` → Inbound B1; `attribution.updated` → A5 + C3.

---

## 4. Sales Intelligence — fan-in brain (A1/A2 sources → A3/A4/A5 consumers)

Less linear: producer agents feed analytic consumers; the Admin fans results to Buddy + CRM.

```
3rd-party feeds ─▶ [A1 signal] ─signal.detected─▶ CRM Admin → Outreach (Flow B)         ┐
transcript.ready ─▶ [A2 conversation-intel] ─call.analyzed─▶ ⊳CRM (summary, tasks)      │
                          │ risk.detected / competitor.mentioned                        │ all feed
                          ▼                                                             │ the Admin's
deal/activity changes ─▶ [A3 deal-risk] ─risk.flagged + nba.proposed─▶ owner via Buddy   │ cached view
                                                                                        │
deal.closed / activity ─▶ [A4 coaching] ─coaching.insight─▶ manager via Buddy (gated)    │
pipeline/close events ─▶ [A5 forecasting] ─forecast.updated─▶ Buddy                      │
deal.closed / splits ──▶ [A6 commission] ─commission.calculated─▶ rep (own) + payroll    ┘
   reversal/churn ─────▶ [A6] ─clawback.applied (ENFORCE calc; SENSITIVE: self+chain+Owner)
```

- **Sales-Intel Admin** aggregates signal + risk + coaching + forecast + commission into one cached
  view of **account intent + deal risk + forecast + comp**; it is the domain's voice to Buddy and
  the kick into Flow B.
- **Autonomy gates:** call summaries = ENFORCE (additive); **task assignment, risk flags, NBA,
  disqualify-adjacent** = SUGGEST → Buddy; coaching/forecast = OBSERVE/SUGGEST; **commission calc =
  ENFORCE** (deterministic from the plan), SUGGEST only on a contested split. Rep-level performance
  is **gated/sensitive** (chain-only); **commission is sensitive-category** (self + chain + Owner,
  never lateral).
- **Boundary out:** `signal.detected` → CRM Admin → Outreach (Flow B); `call.analyzed` → CRM +
  A3; `forecast.updated`/`coaching.insight`/`nba.proposed` → Buddy; `commission.calculated`/
  `clawback.applied` → the **payroll integration** + the rep via Buddy.

---

## 5. CRM — the write hub (any request → E4 gate → section agent → fan-out)

Not a pipeline; a **mediated write hub**. Every other domain's change request lands here.

```
change request from any Admin ═▶ [CRM Admin]
        │
        ▼
[E4 permission resolver]  effectivePermission(user, resource, action)
   deny → audited denial (back to caller)        allow ↓
        ▼
 route to section agent:
   [E1 contact/account]  create/update/merge/assign   (merge-on-human-edit-conflict → ⟂Buddy)
   [E2 deal/pipeline]    mechanical move (reply→SQL, signed→won) = ENFORCE ; inferred jump = SUGGEST
   [E3 activity]         append timeline (always ENFORCE, append-only)
        │
        ▼
 write committed + audited  ─crm.record.updated─▶ fan-out to interested Admins (Outreach=Flow B, Sales-Intel, Ads)
        + soft-delete → 30-day trash
```

- **CRM Admin** is the **single writer**; E4 runs on **every** read and command (Buddy only
  passes `userId`). Section agents never decide permissions.
- **Autonomy gates:** logging + mechanical transitions = ENFORCE; inferred stage jumps +
  merge-conflicts = SUGGEST.
- **Boundary out:** `crm.record.updated` is the spine of Flow A (keep-correct) and the trigger of
  Flow B (signal → rewrite).

---

## 6. Contracts — lifecycle gate (F1 ↔ F2), sensitive

```
deal reaches Proposal/Closing ─▶ [F1 lifecycle] ─contract.generated─▶ [F2 terms/redline]
        │                                                   │ analyze vs standard
        │  ⟂Buddy: generate + SEND are SUGGEST              ▼
        │  (commercial commitment needs a human)    contract.riskFlagged → Legal/owner via Buddy
        ▼
 e-sign tracking (ENFORCE status sync) ─contract.signed─▶ ⊳CRM (E2 deal → closed-won)
        └─▶ Sales-Intel A5 (forecast) + Ads C2/C3 (conversion) + Outreach (stop sequence)
```

- **Contracts Admin** holds the in-flight-contracts cached view; everything here is a **sensitive
  category** (deal team + Legal + chain only, never open).
- **Autonomy gates:** generate + send = SUGGEST; status tracking + the verified signed→won update
  = ENFORCE; terms analysis = OBSERVE/SUGGEST.
- **Boundary out:** `contract.signed` → CRM Admin (closed-won) → A5 + Ads + Outreach.

---

## 7. Communication (Huddle) — on-demand, no pipeline

Single on-demand agent, invoked not choreographed:
```
user invites Huddle agent ─▶ join + transcribe ─transcript.ready─▶ Sales-Intel A2 (deep analysis)
        └─ create tasks (⟂Buddy / via owning Admin) + write recap to Canvas
```
Never passively monitors; acts only when invited (privacy). Task assignment = SUGGEST unless the
workspace opts into ENFORCE.

---

## 8. Where the gate lives (summary)

| Mode | Who decides | Intra-domain effect |
|------|-------------|---------------------|
| **ENFORCE** | agent acts, Admin notifies Buddy after | next agent proceeds immediately (e.g. B2 scoring, E3 logging, mailbox auto-pause) |
| **SUGGEST** | Admin routes proposal to Buddy; user approves in conversation | **pipeline pauses at that hop** until approval, then Admin commands the agent (e.g. step rewrite, B3 conflict, contract send, disqualify) |
| **OBSERVE** | agent logs + surfaces | no downstream action (e.g. forecast, attribution) |

The flow only blocks where a SUGGEST gate is hit; everywhere else it's continuous event-driven
choreography with the Admin keeping the cached view and owning the domain's external edges.
