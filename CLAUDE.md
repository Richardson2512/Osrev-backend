# Osrev

> **Naming:** the product is **Osrev** ("Osrev - the revenue OS for startups"). "Revenue OS" is
> the category/positioning, not the product name. The folder is still `revenue-os` (a path only;
> all package names are already `osrev`/`@osrev/api`). The detailed, current architecture lives in
> `docs/architecture/` (start at `platform-layers.md`); this file is the top-level brief.

## What this project is

Osrev is a unified, AI-native revenue operating system for startups (the wedge), expanding to
SMB and mid-market (up to ~500 employees). It is NOT an all-in-one suite and NOT an
enterprise Salesforce competitor. It is a single product: an AI agent layer that sits on
top of one unified revenue data model and monitors, executes, and optimizes everything a
marketing and sales team does.

The channels (email, LinkedIn, dialer, signals) are pipes. The CRM is storage. The agents
are the product.

One-paragraph pitch:
> "We give your marketing and sales team AI agents that do the monitoring, updating,
> assigning, and optimizing work your team currently does manually across 6 different
> tools. Your reps focus on selling. Your marketers focus on campaigns. The agents handle
> everything in between, and store it all in one place so you always know exactly what's
> working, what's leaking, and what to do next."

Positioning line: **"Revenue OS with built-in collaboration and AI intelligence."**
Never: "all-in-one workspace", "AI Slack replacement", "save money".

## Core thesis

- The competition is not HubSpot, Gong, or Apollo. The competition is the human
  coordination overhead of duct-taping 6+ fragmented tools together, plus replacement-stack
  economics (the combined cost of a fragmented GTM stack).
- The moat is the **unified operational graph**: one schema where every event (ad click,
  email open, call transcript, contract signature, chat message, deal stage change) lives
  together and can be reasoned over by the same agents. Not features. Not "we have AI".
- AI is **platform-native only**: agents reason over data inside the platform, no external
  web search. This is what makes it un-wrappable and compounding.
- The CRM is **visible, manually editable, AND self-updating** (NOT an "invisible CRM" -
  corrected/locked decision): it is a real layer users can browse and edit by hand, while agents
  also auto-capture/interpret/write to the graph so manual entry is optional, not required. Reps
  never *have* to fill forms; they always *can* inspect and edit records. CRM Admin is the single
  writer (`docs/architecture/agents-detail.md` §E).
- The interface is **communication-centric and ambient**, not a dashboard and not a
  chatbot. Operational Rooms (account / deal / campaign) are the primary surface.

## The layers (the actual company)

The hard, defensible work is NOT the features (CRM, dialer, e-sign, chat are solvable
engineering). It is these layers:

1. Event Infrastructure - captures everything
2. Operational Graph - unifies people, accounts, meetings, signals, contracts, activities
3. Memory + Retrieval - makes historical intelligence usable (hybrid: vector + graph +
   keyword + metadata + behavioral + temporal ranking; NOT just vector RAG)
4. Intelligence Layer - learns patterns, outcomes, benchmarks, behaviors
5. Reasoning Layer - synthesizes recommendations, predictions, guidance
6. Conversational Interface - makes intelligence accessible naturally

Hardest hires: distributed systems, data infra, retrieval, ML infra, ontology / data
modeling, AI orchestration engineers. NOT frontend.

Biggest risk is not feature parity. It is **intelligence incoherence** (wrong retrieval,
bad recommendations, hallucinated context, noisy alerts, weak memory). Once trust collapses
in operational AI, the product dies. Intelligence quality depends far more on data
architecture than prompt engineering.

## The agents

Each agent owns a data domain and has a monitoring + execution job. They coordinate over
the shared graph (no independent external API calls):

- **Enrichment agent** - watches contacts/accounts, detects stale data, job changes,
  funding, hiring signals; updates fields automatically.
- **Outreach agent** - manages sequences across email/LinkedIn/calling; detects cold
  prospects; recommends channel switches and optimal timing.
- **Signal agent** - monitors accounts for buying signals (pricing page visits, open
  spikes, multiple contacts engaging); triggers priority outreach.
- **CRM agent** - watches every interaction, auto-updates deal stages, flags stale deals
  and pipeline leaks.
- **Allocation agent** - multi-dimensional weighted lead/account assignment (territory,
  vertical expertise, capacity, close-rate, relationship history); explainable; supports
  split ownership + split commission; dynamic reallocation; continuous (not one-time).
- **Revenue agent** - pipeline velocity, forecasting, live commission calculation.
- **Coaching agent** - call transcript + performance pattern analysis, specific actionable
  coaching tied to real recordings.

## Module surface (data sources + execution channels, not separate products)

CRM, outreach, dialer, LinkedIn outreach, signal-based outreach, conversation intelligence
(Gong-like), commissions (EverStage-like, native byproduct of allocation), contracts +
e-sign, attribution (ad / PPL / PPC, the hardest integration), ABM coordination + account
rooms, internal workspace / canvas (Notion-like), AI orchestration layer.

Each replaces a tool the customer pays for separately. The pitch is a $99/seat product with
a $400/seat value narrative.

## Pricing model (working assumptions)

- Core platform: seat-based. Working figures range $99/seat (SMB framing) to $199/seat
  (replacement-stack framing). 200-seat mid-market = ~$19.8k/mo vs ~$25-40k/mo current
  fragmented stack.
- **Free / complimentary layers**: communication, huddles, canvas, lightweight buddy.
  These drive org-wide adoption and feed the graph (data gravity), not revenue.
- **Paid Revenue Intelligence seats**: $199-399/seat (CRM, outreach, forecasting,
  enrichment, attribution, advanced buddy, coaching, AI workflows, call intelligence).
- **Canvas add-on**: near-zero marginal cost (storage only, ~98% gross margin). Sold flat
  (e.g. $99/mo for 200 seats, or $299/mo company-wide unlimited). Team-agnostic, so product,
  CS, engineering, HR, finance all adopt it. This is the stealth horizontal expansion.
- Add-on economy (canvas, advanced call recording, contracts, analytics, commission,
  extra AI capacity) at near-100% margin = Atlassian-style platform tax.

## GTM motion

Top-down purchase (Revenue OS bought by sales/RevOps/marketing/leadership) + bottom-up
expansion (free communication/workspace/buddy spreads org-wide through workflow gravity).
Wedge = CRM + outreach unification (highest daily pain). Then layer agents as the upsell:
month 1 unified CRM+outreach, month 2 signals, month 3 call intelligence, month 4 attribution.
By month 4 the entire revenue history lives in the platform and switching is psychologically
impossible. Real competition is inertia and Zoho, not Salesforce.

## Known risks (must design around)

From the failure-mode analysis (Copper, Freshworks, Zoho, Salesforce acqui-building,
Monday.com, Outreach/Salesloft): depth-vs-breadth trap, engineering bandwidth collapse,
positioning confusion, slow multi-stakeholder sales cycles, LinkedIn ToS compliance risk,
**cold-start AI problem** (no data day one - solve via import intelligence + platform
benchmarks once 50+ customers create a network effect), data migration friction (the hard
part is semantic migration / identity resolution / ontology mapping, not raw ETL; use
Airbyte/Unipile/Merge.dev for pipes, build the operational graph engine yourself),
support complexity, regulatory exposure.

Successful broad platforms (HubSpot, Atlassian, Shopify) all went uncomfortably narrow
first. Start narrow, earn the right to expand.

## Repository layout

```
revenue-os/
  CLAUDE.md                          <- this file: the working project brief
  docs/
    knowledge-base/                  <- synthesized base knowledge (read these first)
      00-overview.md
      01-vision-positioning.md
      02-market-competition.md
      03-product-architecture.md
      04-pricing-gtm.md
      05-ux-design.md
      06-hard-problems-intelligence.md
      07-risks-failure-modes.md
    source-conversations/            <- provenance of the knowledge base
      README.md
```

## Project flow (how work proceeds here)

1. **Knowledge phase (current).** The `docs/knowledge-base/` folder is the canonical
   thinking. Treat it as the source of truth for strategy, positioning, and architecture.
   When a decision is made or refined, update the relevant knowledge-base file (do not let
   strategy drift live only in chat).
2. **Product definition.** Turn strategy into specs: data model / graph schema, agent
   topology and inter-agent protocol, operational-room UX hierarchy, the wedge product
   scope. Specs live under `docs/` (add a `specs/` folder when started).
3. **Architecture + prototyping.** Define the six layers concretely, then prototype the
   wedge (CRM + outreach unification with a self-updating graph). Code lives at repo root
   in language-appropriate folders when build starts.
4. **Validation.** Pressure-test the open questions: ad-platform API granularity, SMB
   willingness to consolidate off existing stacks, the single wedge feature, cold-start
   mitigation.

## Working conventions

- Do not write em dashes anywhere. Use ": " or "-" instead. (Standing preference.)
- Keep the wedge revenue-centric. Resist scope creep into generic collaboration / project
  management / social features ("death by scope expansion").
- Every strategic claim here traces back to the source conversations in
  `docs/source-conversations/`. Update knowledge-base files as thinking evolves; keep this
  CLAUDE.md as the concise top-level brief.
