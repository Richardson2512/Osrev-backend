# 04 - Pricing and Go-To-Market

## Replacement-stack economics (the correct pricing lens)

Do not price against HubSpot. Price against the combined operational cost of a fragmented
GTM stack. Once you model the actual stack, $199/seat looks very reasonable.

### Conservative 30-person startup stack (10 GTM + 20 ops/collab)

| Tool | Monthly |
|------|---------|
| Clay + Apollo (enrichment) | $249 |
| Smartlead (cold email) | $97 |
| HeyReach (LinkedIn) | $79 |
| Zoho CRM (10 seats) | $500 |
| Slack (30) | $217 |
| Google Workspace (30) | $420 |
| DocuSign (5) | $200 |
| Call intelligence | $500 |
| **Total** | **~$2,262/mo** |

Realistic fast-growing startups actually spend $4k-15k/mo+ once enrichment, outbound, call
intelligence, AI tooling, and RevOps tooling scale. At $199/seat x 10 GTM = $1,990/mo, the
unified platform (CRM, communication, huddles, AI buddy, outreach, calls, transcripts,
attribution, forecasting, workflows, prep, collaboration, contracts) already undercuts the
fragmented stack while removing context switching, integration complexity, and tool fatigue.

### Mid-market (200 seats marketing+sales)

- $99/seat x 200 = $19,800/mo ($237,600/yr). Current fragmented stack ~$25-40k/mo
  (HubSpot, Apollo/ZoomInfo, Gong, Sales Navigator, Outreach/Salesloft, DocuSign, Slack, ad
  tools). So ~30-50% cheaper with better data coherence and no integration overhead.
- The number to sell is TCO reduction, not the sticker price.

### SMB (0-1, 1-10 stage)

- Current fragmented stack ~$500-800/mo. At $99/seat: a 3-person team = $297/mo (cheaper +
  10x visibility); an 8-person team = $792/mo (same cost, consolidated and intelligent).
- Pitch is not "save money" but "same money, now you actually know what's working."

## The value narrative

Each native module replaces a separately-paid tool (EverStage/Spiff -> native commission,
Gong -> native CI, DocuSign/PandaDoc -> native contract+e-sign, Clay/Apollo -> native
enrichment, HeyReach -> native LinkedIn, JustCall -> native dialer, Slack -> native chat,
Sheets -> native allocation engine). So it is a $99/seat product with a $400/seat value
narrative. Messaging is operational consolidation + intelligence amplification; cost savings
are secondary. Never message "cheap all-in-one" - that kills positioning.

## Pricing structure (working model)

- **Free / Internal Collaboration seats** - chat, huddles, docs, AI meeting summaries,
  lightweight buddy. Drives org-wide adoption. Not a cost center; it is the fuel source for
  the intelligence engine (data gravity).
- **Paid Revenue Intelligence seats** - $199-399/seat: CRM, outreach, forecasting, prep,
  enrichment, attribution, advanced buddy, coaching, AI workflows, call intelligence. This
  is the monetization layer.
- **Canvas add-on** - cost is essentially storage only (1GB on S3 ~ $0.023/mo; a heavy
  200-person team ~ 50GB/yr ~ $1.15/mo to serve), so ~98% gross margin. Sell flat, e.g.
  $99/mo for 200 seats, or $299/mo company-wide unlimited (vs Notion's ~$16/seat business
  plan). Team-agnostic: product, CS, engineering, HR, finance all use it, which expands TAM
  to the whole company and deepens lock-in. Either per-seat-for-non-core-teams ($5/seat) or
  flat company license.
- **Add-on economy** at near-100% margin (Atlassian platform-tax model): canvas, advanced
  call recording, contracts+e-sign, advanced analytics, commission tracking, extra AI
  capacity. Each is data already in the platform, sitting on existing infra, replacing a
  third-party tool. More modules adopted = more data lives in the system = higher switching
  cost = higher ARPU without proportional cost increase.

### Conditions under which $199/seat makes strategic sense

Aggressively optimize internal AI usage; selectively process calls (do not deeply process
garbage calls); compress/archive old memory intelligently; focus on high-value GTM teams
(not cheap outbound sweatshops).

## GTM motion: top-down + bottom-up

- **Top-down purchase**: Revenue OS bought by sales / RevOps / marketing / leadership.
  Budget exists, pain is obvious, ROI measurable.
- **Bottom-up expansion**: free communication / workspace / buddy spread org-wide through
  workflow gravity ("just create it in the platform", "join the huddle there", "the buddy
  already has the context"). Stealth horizontal expansion, same motion Slack/Notion/Figma
  exploited. The Notion-style canvas (e.g. $250/yr unlimited seats, no monthly plan) is
  adoption acceleration, not monetization.

### The strategic loop

Revenue team buys -> communication becomes convenient -> workspace adoption spreads ->
meetings/huddles move in -> AI gets more organizational context -> buddy gets smarter ->
platform harder to leave -> cross-functional adoption increases.

## The wedge

Lead with **CRM + outreach unification** (highest daily pain, the aha moment is seeing
LinkedIn reply + email reply + call log + deal stage in one timeline with zero manual sync).
Then layer agents as the upsell:
- Month 1: unified CRM + outreach
- Month 2: signal monitoring ("this lead just got Series A funding")
- Month 3: call intelligence ("3 deals lost this month mentioned 'pricing'")
- Month 4: ad attribution ("your LinkedIn ad generated 40% of closed revenue")

By month 4 the full revenue history lives in the system and switching is impractical.

## Unit economics (illustrative)

10 mid-market accounts at 200 seats = ~$198k MRR / ~$2.37M ARR. 50 accounts = ~$12M ARR
(Series A/B inflection). ACV ~$237k/account supports a real AE-led sales motion.

## Open validation questions

1. Do Google/Meta APIs allow the bidirectional ad signal granularity needed (tightening for
   privacy)?
2. Will SMB buyers consolidate off existing stacks, or are they locked into HubSpot/Zoho by
   sunk-cost data?
3. What single wedge feature lands a team first?
4. How is the cold-start AI problem mitigated at onboarding (see 06/07)?
