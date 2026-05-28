# Osrev Operational Surface (Operational Rooms - the CRM surface)

The primary **work surface** for revenue records: not tables-and-forms, but **Operational Rooms** -
a living room per Account / Deal / Campaign / Territory / Forecast that unifies everything the
platform knows about that object on one screen. This is `knowledge-base/05-ux-design.md`'s "killer
concept," re-homed correctly: when the communication layer was corrected to human-only collaboration
(`communication-and-canvas-design.md`), the record-bound "rooms" moved here, to the CRM/operational
surface. Status: design (design mode). White/light theme.

## 1. What it is + why

The CRM is the durable system of record (E1-E4 in `agents-detail.md`); the **Operational Surface is
how humans see and act on it.** Two anti-patterns it avoids (per 05-ux-design): the boring CRM
dashboard (tables/filters/tabs) and the generic AI chat box. Instead the model is
**operational-context-first**: you open the **Stripe Account Room** and instantly see latest
conversations, signals, LinkedIn/email/ad engagement, calls + transcripts, tasks, contract status,
stakeholders, the account's Canvas page, the buddy's risks + next-best-actions - everything, in
context, live.

A Room is a **view over the operational graph**, assembled by Buddy from the domain Admins (each
Admin contributes its slice); writes still go through the **CRM Admin** (single writer). The Room
does not own data - it composes it.

## 2. Rooms vs the communication layer vs Canvas (the boundary)

- **Operational Room** (here) = a **CRM-surface view of a record**. Bound to an Account/Deal/etc.
- **Communication layer** (`communication-and-canvas-design.md` Part A) = **human-to-human** chat
  (channels, groups, DMs). A Room **embeds** the relevant conversation, but the room is not a chat
  channel and chat is not CRM-bound.
- **Canvas** (Part B) = the team's Notion. A Room **embeds** the record's bound Canvas page (e.g.
  the account plan), but Canvas is a separate product.

So a Room is the **composition surface** that pulls a record's graph data + its linked conversation
+ its linked canvas page + agent intelligence into one place. It references the other layers; it
does not absorb them.

## 3. Room types

| Room | Bound to | Unifies |
|---|---|---|
| **Account Room** | Account | stakeholders, all contacts, every signal/engagement, calls+transcripts, outreach in flight, ad engagement, open deals, contracts, tasks, account-plan canvas page, buddy risks/NBAs |
| **Deal Room** | Deal | stage + history, deal-risk + NBA, the buying committee, activity timeline, call intelligence, contract status, forecast contribution, commission preview (gated), tasks |
| **Campaign Room** | Campaign | sequence/ad config, results (sent/opened/replied/ROAS), enrolled leads, attribution, spend, the campaign-brief canvas page |
| **Territory Room** | segment/team | the book of business: accounts, pipeline, allocation/capacity, signals across the territory |
| **Forecast Room** | period/team | commit/best-case/pipeline, what's-working/what's-leaking, deal-by-deal roll-up, attainment (comp-adjacent gated) |
| **Contact (mini-room)** | Contact | a person: profile, engagement history, owner, linked account |

Rooms are **auto-existing**: a Room exists the moment its record does (an account -> its Account
Room), populated continuously by the agents. No manual setup.

## 4. Room anatomy (layout)

Three zones, consistent with 05-ux-design's three-pane model:

```
┌──────────────────────────────────────────────────────────────────────┬───────────────────┐
│  ▣ Stripe — Account Room          owner: Maya · health 78 ▲ · ICP A    │  RIGHT: buddy ctx │
│  ──────────────────────────────────────────────────────────────────  │                   │
│  [Overview] [Activity] [Signals] [People] [Deals] [Outreach]          │  Account health 78│
│  [Calls] [Contracts] [Tasks] [Plan ▸canvas] [Discussion ▸comms]       │  Risks (1)        │
│  ──────────────────────────────────────────────────────────────────  │  • single-thread  │
│  Activity timeline (the spine):                                        │  Next best action │
│   • [signal] Series C funding · 2h    (Sales-Intel A1)                 │  • multithread to │
│   • [email] opened seq step 2 · 5h    (Outreach D2)                    │    the new VP Eng │
│   • [call]  discovery, summary ▸      (Conv-intel A2 → Canvas)         │  Recent signals(3)│
│   • [task]  send pricing (Maya, Fri)  (Canvas G2)                      │  Suggested reply ▷│
│  ──────────────────────────────────────────────────────────────────  │  ⟡ ask buddy …    │
└──────────────────────────────────────────────────────────────────────┴───────────────────┘
```

- **Header:** the record + its key fields + health/score + owner; quick actions (call, email,
  enroll, open deal, generate brief).
- **Center:** tabbed sections (each a domain's slice) over the **activity timeline spine** (E3) -
  every email/call/meeting/signal/ad-touch/task in one chronological feed. Sections that live in
  other layers are **embedded**: "Plan" embeds the Canvas page; "Discussion" embeds the linked
  comms thread; "Calls" lists the Canvas-stored recordings/transcripts.
- **Right (buddy context pane):** contextual intelligence for this record - health, risks, NBAs,
  recent signals, suggested replies. The same buddy as the floater, scoped to the room. Not a
  full-screen chatbot; high-signal, calm.

## 5. How agents fill a Room

Each domain Admin surfaces its slice through Buddy's consolidation (Flow C in `agent-hierarchy.md`):
Sales-Intel -> signals/risk/NBA/forecast/commission-preview; Outreach -> sequences/engagement;
Ads -> campaign engagement/attribution; Inbound -> capture/routing; Contracts -> status; CRM ->
the record + timeline; Canvas -> the bound page + tasks + call transcripts; Communication -> the
linked discussion. The Room is **Buddy fanning out to Admins and composing the answer as a screen**
rather than a sentence - the same orchestration, rendered visually.

## 6. Permissions

The Room and every section obey `effectivePermission`: a gated account's Room is invisible below
the gate; **sensitive sections gate independently** inside an otherwise-visible Room (e.g. the
**Contracts** tab and the **commission preview** in a Deal Room follow sensitive-category rules -
deal team + chain + Owner). Embedded comms threads + canvas pages enforce their own membership +
gates. Nothing in a Room can leak past the data's own gate.

## 7. Navigation + real-time

- **Enter a Room** from: a CRM list (click an account/deal), an `@account`/`@deal` mention in comms
  or canvas, a buddy answer ("open the Stripe room"), a signal/notification, or cmd-K search.
- **Live:** signals, agent updates, and teammates' presence/activity stream in real time (subtle
  pulses, not noise) - "operationally alive" per 05-ux-design.

## 8. Relation to the v0 + build note

v0 has plain Accounts/Deals/Contacts pages + drawers. The Operational Surface is the evolution of
those pages into composed Rooms. Build path (when out of design mode): a Room is a **composition
layer over the existing per-record reads + Buddy's fan-out** - render the timeline spine (E3),
add the tabbed sections as embeds/queries to each Admin, mount the right-pane buddy context, and
embed the linked comms thread + canvas page. No new system of record; it composes existing ones.
Account/Deal Rooms first (carry the most value), then Campaign/Territory/Forecast.
