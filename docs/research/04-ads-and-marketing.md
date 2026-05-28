# Research 04 - Ads + Marketing

The strategy docs name paid ads / PPL / PPC as the hardest integration and the place most CRMs
are shallow (a UTM tag and nothing more). This doc expands what Osrev does with ad data and how
ad data drives the rest of marketing (cold email, LinkedIn, sequencing). This is a major source
of differentiation because it closes the loop from spend to revenue inside one graph.

## 1. The core idea: close the loop, both directions

Most tools track ads one direction (ad -> lead) and stop. Osrev does both:
- **Forward (attribution):** ad impression/click -> lead -> deal -> closed revenue, fully
  stitched on the unified graph.
- **Backward (signal flow):** outcomes (closed-won, closed-lost, churned, ICP-fit) pushed back
  to ad platforms to optimize who gets targeted next.

## 2. Connect the platforms

Google Ads, Meta (Facebook/Instagram), LinkedIn Ads first; later TikTok, programmatic. Pull:
campaigns, ad sets/groups, creatives, spend, impressions, clicks, conversions, audiences. Map
every ad touch to a `Person`/`Account` on the graph via click IDs (gclid/fbclid/li_fat_id),
UTMs, and form fills, with identity resolution closing gaps.

## 3. Revenue-attributed ROAS (the headline)

Not "this campaign got 50 leads" but **"this campaign generated $140k in closed revenue 90 days
later, at a cost per closed-won of $1,240."** Requires:
- The ad-touch `Activity` on the graph tied to the `Person` -> `Deal` -> revenue.
- **Multi-touch attribution models** (first-touch, last-touch, linear, time-decay,
  W-shaped, and a data-driven model the intelligence layer learns). Configurable per workspace.
- Cohorting by time-lag (B2B deals close over months), so ROAS is reported on a maturation
  curve, not same-day.

## 4. Bidirectional signal flow (the part nobody does well)

Push CRM outcomes back to the ad platforms as optimization signals:
- **Offline conversion upload**: when a deal closes-won, send the conversion (with value) to
  Google (Offline Conversion Import / Enhanced Conversions) and Meta (Conversions API) so their
  bidding optimizes toward profiles that actually become revenue, not just form-fills.
- **Suppression audiences**: exclude existing customers, closed-lost, and churned accounts from
  prospecting spend (stop paying to re-acquire people you already have or rejected).
- **Lookalike / value-based audiences**: seed lookalikes from closed-won and high-ICP-fit
  accounts; weight by deal value.
- **Negative signals**: feed "went cold at demo" / "low-ICP" cohorts back to dampen similar
  targeting.

This is the "bidirectional signal flow" from the strategy docs, made concrete. Caveat to
validate (already flagged): Google/Meta API granularity is tightening for privacy; design to
the conversions/audience APIs that remain supported.

## 5. Ad data as a trigger for outbound (the cross-channel orchestration)

The high-leverage move: **ad engagement becomes an intent signal that triggers outbound.**
Examples the orchestration layer runs:
- A known/identified visitor clicks a pricing-page ad -> enroll in a tailored cold-email
  sequence whose angle matches the ad's message + start a LinkedIn touch.
- An account shows repeated ad engagement from multiple people (buying-committee signal) ->
  raise account intent score -> trigger ABM play (AE + tailored sequence + retargeting).
- Webinar/lead-magnet ad conversion -> auto-route to the right campaign by persona + score
  (the routing layer from research 01).
- Ad-clicker who did not convert -> nurture sequence; ad-clicker who booked -> meeting agent
  takes over.

Messaging consistency: the campaign brief (in the canvas) defines the angle; the outreach agent
matches cold-email/LinkedIn copy to the same angle the prospect saw in the ad. One coherent
story across paid + outbound.

## 6. Budget + planning intelligence

- **Budget optimization agent**: shift spend toward campaigns/audiences producing pipeline and
  revenue (not clicks); throttle or pause low-quality sources; recommend reallocations with
  reasoning ("LinkedIn cost-per-closed-won $1,240 vs email $380; shift 30% of LinkedIn budget").
- **PPL / affiliate / partner tracking**: track external lead-gen partners, quality-score their
  leads by downstream conversion, auto-throttle or expand by cost-per-qualified-lead.
- **Marketing planning**: use ad + CRM data to refine ICP (which audiences actually convert),
  suggest next campaigns/offers, identify channels under/over-invested, and forecast pipeline
  contribution by channel. The buddy answers "what should we run next quarter?" with
  evidence from the graph.

## 7. Agents involved
- **Attribution agent** - stitches touches to revenue, computes multi-touch ROAS.
- **Ads optimization agent** - manages conversion uploads, audiences, suppression, budget
  recommendations.
- **Orchestration** is shared with the outreach + signal agents (ad signal -> sequence).

## 8. CRM objects produced
- Ad `Activity` (impression/click/conversion) on Person/Account.
- `Campaign` (paid) linked to deals and revenue.
- `Signal` (ad-engagement intent).
- `Attribution` records (touch -> credit -> revenue) per model.

## Note
Ads is a high-value but later-phase capability (it needs the graph, attribution, and outbound
already working). It is a strong expansion wedge after the core (comms + buddy + CRM + outbound
+ conversation intelligence) lands.
