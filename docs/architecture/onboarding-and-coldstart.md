# Osrev Onboarding + Cold-Start

Two linked problems: **getting a new org set up** (onboarding) and **being useful on day one before
the org has generated any of its own data** (the cold-start AI problem - a top risk in
`knowledge-base/07-risks-failure-modes.md`). They are one doc because onboarding is where cold-start
is solved. Status: design (design mode).

## 1. Onboarding flow

The goal: from sign-up to a **populated, intelligent workspace** fast, with the free layers
(comms + buddy + canvas) driving org-wide adoption while the revenue stack is configured.

1. **Create org + Owner.** Owner account, org workspace, white-theme shell, buddy introduces itself
   (nameable). Comms + Canvas (free layer) usable immediately - the bottom-up adoption wedge.
2. **Invite team + set access.** Add users; assign **seniority** (Employee -> C-suite + Owner) and
   **per-domain functional roles** (`access-control.md`). This is also when real auth/multi-user is
   live. Comms channels + announcement channels seed.
3. **Connect data sources** (each behind its provider interface, mostly BYOK):
   - **CRM import:** HubSpot / Salesforce / Pipedrive / CSV -> the operational graph (the v0
     `ImportBatch` path, deepened by import intelligence below).
   - **Mailboxes:** Zapmail / reseller bulk-import + own (`mailboxImportProviders`); warmup/healing
     start.
   - **LinkedIn:** connect accounts via Unipile.
   - **Telephony:** the white-label dialer.
   - **Enrichment:** customer's BYOK keys (Apollo/Clay/Surfe) for the waterfall.
   - **Ad platforms:** Google/Meta/LinkedIn for Ads.
   - **Website pixel:** install for visitor de-anonymization (B4) + first-party signals.
4. **Import intelligence** (the hard part - §2): the connected data is **semantically migrated** into
   the graph, deduped, identity-resolved.
5. **ICP + playbooks.** Define the **ICP** (a Canvas ICP-definition page that the Inbound
   Qualification agent B2 reads, so scoring is tuned from the start) + sequences/templates +
   territories/allocation rules.
6. **First value.** Account/Deal Rooms (`operational-surface.md`) are populated from the imported +
   enriched graph; signals start firing; the buddy proactively surfaces the first high-signal items.

## 2. Import intelligence (semantic migration, not ETL)

The hard part of migration is **not raw ETL** - it is **semantic migration**: identity resolution,
ontology mapping, and de-duplication so a messy export becomes a clean operational graph.
- **Identity resolution:** same person/company across sources (and across email/LinkedIn/phone) is
  merged into one graph node (reuses the enrichment store's identity graph + the CRM E1 resolver).
- **Ontology mapping:** the source CRM's custom objects/fields/stages are mapped onto Osrev's graph
  schema (with the user confirming ambiguous mappings - a guided step, not silent).
- **De-dup + conflict policy:** human-entered values win unless overridden; conflicts flagged, not
  clobbered.
- Pipes can use Airbyte/Unipile/Merge.dev for transport; **Osrev owns the graph engine + the
  semantic mapping** (that is the defensible part, per 07).

## 3. Cold-start mitigation (useful on day one)

The risk: AI agents with **no historical data** day one give weak recommendations, trust collapses,
the product dies. Four mitigations, layered:

1. **Import intelligence seeds the graph.** The org's existing stack (CRM + mailboxes + LinkedIn)
   becomes day-one history the agents reason over - they are rarely starting from truly zero.
2. **Platform benchmarks (the network effect).** Once Osrev has a base of customers (~50+),
   **anonymized, aggregated cross-customer benchmarks** seed the intelligence layer so agents know
   "what good looks like" before the org has its own history: typical reply rates by channel/
   segment, deal velocity + win rates by stage/segment, healthy bounce thresholds, best-time-to-
   contact. New orgs get useful guidance immediately; benchmarks are **anonymized + aggregated only**
   (never another customer's raw data - that would violate the permission model + trust).
3. **Public + enrichment data** seeds account/contact intelligence (firmographics, signals) from the
   first day, independent of the org's own activity.
4. **Confidence-graded + graceful.** Agents express **confidence** and lean on benchmarks early,
   then **shift to the org's own learned patterns** as its data accrues (the corpus in
   `retrieval-layer.md` grows). The buddy is explicit about this ("based on platform benchmarks; I
   will refine as your data builds") rather than pretending certainty - protecting trust.

## 4. The adoption arc (how it compounds)

Free layers (comms + huddles + canvas + lightweight buddy) spread org-wide from day one (bottom-up),
while the revenue stack is configured top-down. By design, within a few months the org's entire
revenue history lives in the graph + corpus, the org-specific patterns overtake the benchmarks, and
switching cost becomes prohibitive (the data-gravity moat). Cold-start is therefore a **bridge**: it
makes month one useful; the platform's own data takes over by month three to four.

## 5. Build note

Onboarding + import intelligence build on the v0 `ImportBatch` + the enrichment store + access
control + the ICP Canvas template (-> B2). Cold-start benchmarks require the multi-tenant base to
exist first, so: ship import-intelligence + enrichment-seeded cold-start early (works at customer #1);
add **platform benchmarks once the customer base supports anonymized aggregation** (a later,
network-effect feature). Until then, agents run benchmark-light + confidence-graded.
