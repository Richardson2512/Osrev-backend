# Research 03 - Data Enrichment + Telephony

Two build-vs-buy decisions, both resolved toward "own the data/UX layer, offload the
commodity/compliance layer."

## Part A - Data Enrichment

### Decision
Osrev builds its **own backend enrichment database**, seeded by purchasing a dataset from a
3rd-party data provider, and **integrates with other data providers** in a waterfall. A
**real-time monitor agent** watches the enrichment store for changes and keeps the CRM updated
automatically.

### Why own the database (not just call provider APIs per-lookup)
- **Cost + latency**: per-lookup enrichment APIs are expensive and slow at scale; a local store
  serves instant lookups and continuous monitoring without per-call fees.
- **Continuous freshness**: the value is not one-time enrichment, it is *detecting change*
  (job change, funding, new hire, tech adoption). You can only monitor change if you hold the
  data and diff it over time.
- **Moat**: the local, continuously-updated graph (firmographic + contact + signal) is part of
  the data gravity. Identity resolution lives here.

### Architecture
```
3rd-party dataset purchase ─┐
other provider APIs ────────┤──> Ingestion + normalization ──> Osrev Enrichment Store
(waterfall: Apollo, Clay,    │     (dedup, identity resolution,    (people + companies +
 provider X, ...)            │      schema mapping)                 signals, versioned)
                             │                                          │
                             │                                   Change Data Capture
                             │                                          │
                             └────────────────────────────> Enrichment Agent (monitors diffs)
                                                                        │
                                          ┌── update CRM Person/Account fields
                                          ├── raise Signals (job change, funding, hiring)
                                          └── trigger downstream agents (outreach, allocation)
```

Components:
- **Ingestion + normalization**: load the purchased dataset; periodically refresh; normalize
  every provider into one schema. **Identity resolution** (same person/company across sources;
  same person across email/LinkedIn/phone) happens here and feeds the operational graph.
- **Enrichment Store**: versioned people + companies + firmographics + technographics +
  signals. Versioning is what enables change detection.
- **Waterfall**: on a gap, query providers in cost/coverage order, fill, cache back into the
  store so the same lookup is free next time.
- **Enrichment Agent** (real-time monitor): CDC over the store; on a meaningful change, update
  the linked CRM `Person`/`Account`, write a `Signal`, and notify dependent agents. This is the
  "agent keeps the CRM updated from our database" requirement.

### Compliance
GDPR/CCPA handling of purchased contact data: lawful basis, suppression/DNC lists, deletion
requests, data-residency. Provider contracts must permit storage + redistribution within the
product.

## Part B - Telephony / Cold Calling

### Decision
Use a **3rd-party telephony provider** for the dialer and build Osrev's **UI + logging + agent
layer** around it, to avoid building carrier/compliance infrastructure from scratch.

> **Decided (2026-05-27):** pursue a **white-label partnership with an existing cold-calling
> platform** (run their compliant dialer under the Osrev brand) rather than assembling raw
> Twilio/Telnyx ourselves - faster, inherits their compliance/DNC/number provisioning. We build
> the UI + auto-logging + the cold-call agent on top, behind the `TelephonyProvider` interface.
>
> **LinkedIn outreach + LinkedIn-signal: use Unipile** (unified API for LinkedIn messaging +
> account management), behind a provider interface, per the strategy docs.

### What the provider handles (offloaded)
- Carrier connectivity, number provisioning, **local presence** dialing, SIP/PSTN.
- **Compliance plumbing**: DNC scrubbing, recording-consent prompts, call-recording storage
  hooks, TCPA-supporting features, area-code rules.
- Voicemail drop, call quality, scaling.

Candidate providers (build UI around one): Twilio (most flexible, programmable), Telnyx,
JustCall / Aircall / Kixie (more turnkey dialer + CRM-style features). Selection criteria:
programmable call control + webhooks, recording access, consent/DNC support, pricing, and a
clean API for embedding a dialer.

### What Osrev builds on top
- **Embedded dialer UI** (click-to-call from any Person/Deal, power/parallel dial lists).
- **Auto-logging**: every call becomes an `Activity` on the graph (number, direction, duration,
  outcome, recording link), with zero manual logging.
- **Recording -> Conversation Intelligence**: call recordings flow into the same Whisper +
  analysis pipeline as meetings (see research 02), producing summaries, next steps, signals.
- **Cold-call agent**: prioritizes the call list (intent signals, time zone, best-time-to-call
  from history), drafts openers from the Person's signals/enrichment, and post-call creates
  tasks + updates the deal.
- **Consent layer**: provider prompts + Osrev disclosure + `Consent` records, same posture as
  meeting recording (treat all calls as requiring disclosure; apply strictest state rule).

### Abstraction
Define a `TelephonyProvider` interface (place call, receive events, fetch recording, DNC check)
so the provider is swappable, mirroring the `CaptureProvider` pattern for meetings.

## Cross-cutting principle
For both enrichment and telephony (and meeting capture), Osrev's pattern is: **buy the
commodity/compliance substrate behind a swappable interface; build the UI, the graph
integration, the agent intelligence, and the data gravity ourselves.** That is where the
defensibility is, and it keeps us off the treadmill of carrier/data/meeting-platform
maintenance.

## Sources
- Enrichment provider landscape and waterfall pattern: industry-standard (Clay, Apollo,
  ZoomInfo) as referenced in the Osrev strategy conversations.
- Telephony/compliance: see consent sources in research 02; provider capabilities per Twilio /
  Telnyx / JustCall public docs.
