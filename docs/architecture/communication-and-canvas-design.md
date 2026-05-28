# Osrev Communication Layer + Canvas Layer (design)

How the two human-facing surfaces look and behave: the **Communication layer** (where people
collaborate) and the **Canvas layer** (the Notion-like structured workspace). Both obey
`access-control.md` and feed the Knowledge layer. Status: design (design mode; v0 comms floater
already shipped). Grounds in `knowledge-base/05-ux-design.md` + the v0 (`Channel/Message/
ChannelRead`, `Floaters.tsx`).

> **Theme note (supersede):** 05-ux-design.md says "dark mode first." The locked Osrev build
> decision is the opposite: **white / light theme, dense-but-clean, with the rainbow-glass
> claymorphism buddy floater.** Dark mode becomes an optional toggle later. Designed light below.

> **Scope correction (2026-05-27):** the communication layer is **human-to-human collaboration**
> (Slack/Teams-style) - NOT CRM-bound rooms. Account / Deal / Campaign are **CRM/operational**
> concepts; they live on the CRM surface and may *embed or reference* a conversation, but they do
> NOT define the communication layer. Comms is where people talk; the knowledge-bot is the one
> agent that can be invited into a conversation.

---

# PART A - Communication layer (human collaboration)

## A0. What it is

A place inside the platform where people talk and work together: team chats, group chats, DMs,
channels, announcements, threaded replies, document/image/video sharing, employee profiles, and
audio+video huddles. Plus one agent that can be summoned into a conversation - the **knowledge-
bot**. That is the whole scope. It is **free/complimentary** (GTM: comms + huddles + canvas +
lightweight buddy drive org-wide adoption; revenue is the intelligence seats).

## A1. Surfaces (what exists in the layer)

| Surface | Behavior |
|---|---|
| **Channels** | topic/team channels anyone (per access) can join + post in |
| **Announcement channels** | **admin-only post**, everyone reads (org/team broadcasts) |
| **Group chats (Rooms)** | ad-hoc multi-person conversations |
| **DMs** | 1:1 (and small private groups) |
| **Threads** | replies thread under a message, keeping rooms clean |
| **Sharing** | documents, images, videos, files inline |
| **Employee profiles** | in-platform directory: a person's name, title, team, role, contact, presence - click anyone to view |
| **Huddles** | audio + video calls from any room. **Planned, NOT in V0** (model the agent + schema, build later) |

These extend the v0 `Channel.kind` to the **human-collaboration** set: `CHANNEL`, `ANNOUNCEMENT`
(post-restricted), `GROUP`, `DM`. (The v0's `ACCOUNT`/`DEAL` kinds move to the CRM surface, not
the comms layer.) `Message` keeps threads (`parentMessageId`), attachments, reactions, and
`@mentions`; `authorType` stays `USER | AGENT | SYSTEM` (AGENT = the knowledge-bot when present).

## A2. Layout

Standard, familiar collaboration shape (Linear-clean, white theme):

```
┌───────────────┬────────────────────────────────────────────┬─────────────────────┐
│  LEFT NAV     │  CENTER  (active channel / room / DM)        │  RIGHT (optional)   │
│               │                                              │  thread / profile   │
│  Channels     │  # gtm-team                                  │                     │
│   # general   │  ─────────────────────────────────────────  │  ▸ open thread, or  │
│   # gtm-team  │  Maya: shipping the new sequence today       │  ▸ member profile   │
│   📣 announce │  Dev: 📎 deck.pdf                             │    (title, team,    │
│  Group chats  │  Maya: /knowledge-bot                        │     presence)       │
│   Q3 launch   │  ⟡ Knowledge-bot joined this room            │                     │
│  DMs          │     Ask me anything (I answer within what    │                     │
│   Dev · Sara  │     everyone here is allowed to see)         │                     │
│               │  Sara: what's our refund policy?             │                     │
│  People ▸     │  ⟡ Knowledge-bot: … (grounded answer)        │                     │
│               │  composer: message · / commands · @mention · │                     │
│  [🎤 huddle]   │            📎 share · reply in thread         │                     │
└───────────────┴────────────────────────────────────────────┴─────────────────────┘
```

Left nav: Channels (incl. 📣 announcement), Group chats, DMs, People (directory). Center: the
conversation. Right: contextual thread or a clicked member's profile. A huddle button (later).

## A3. The knowledge-bot (the important piece): in-room Q&A with room-scoped permissions

A shared agent any room member can **summon into a conversation** to answer questions - bounded
by what the people in that room are allowed to see.

**Invocation + presence (explicit, like the huddle agent - never ambient):**
- A user types `/knowledge-bot` in a channel / group / DM. The bot **joins the room** as a visible
  participant and announces itself. Anyone in the room can then ask it questions in the chat; it
  replies in the chat. It can be removed when done.

**What it answers with:** the platform Knowledge layer + operational data, via the same retrieval
backend the buddy uses (Admin agents / Knowledge layer). Grounded in platform data, not the web.

**Room-scoped permission model (the core rule):**
- The bot answers **per the permissions of the users present in the room**. Default safe scope =
  the **intersection** of every member's `effectivePermission` - so it freely answers anything
  that **all** members are allowed to see, and **never leaks gated info to the least-privileged
  member** in the room.
- **It will not reveal gated information** to a room when some members aren't cleared for it.

**Gated-info escalation (the senior-consent flow):**
- When a good answer **requires gated data** that not every member can see, the bot:
  1. detects the answer needs resource `R` that is gated for some present members,
  2. identifies the **highest-title (most senior) person in the room**,
  3. asks *that person* for permission: "Answering this needs <R>, which not everyone here can
     see. Share it with this room?" `[Allow for this room] [Keep private]`,
  4. **Allow** -> the bot discloses `R` **to this room, for this answer** (a one-time, room-scoped
     disclosure), then answers fully. **Keep private** -> the bot withholds `R` and answers only
     the ungated part (or says it can't fully answer here).
- Every disclosure + the senior's consent decision is **audited** (it's an explicit override of
  the default deny, recorded against `effectivePermission`). The senior can only grant access to
  data **they themselves** are cleared for (they cannot escalate beyond their own gate).

**Knowledge-bot vs the buddy (distinct):**
- **Buddy** = your **personal**, omnipresent assistant/orchestrator; answers + acts on *your*
  behalf under *your* permissions; a floater + inline.
- **Knowledge-bot** = a **shared room participant**; answers the *group* under **room-intersection
  permissions + senior-consent** escalation. Same retrieval backend, different scope + permission
  model. (Implementation can reuse the buddy's retrieval stack in a "room mode.")

## A4. The two floaters (v0, kept)

- **Comms floater** - FAB with unread badge; opens the collaboration view (A2). Already built.
- **Buddy floater** - the draggable rainbow-glass claymorphism orb (nameable, gendered), separate
  from comms so it stays open while you chat. Already built. (Distinct from the knowledge-bot.)

## A5. Access + V0 scope

- Channel/room/DM visibility + membership follow `effectivePermission` (gated rooms invisible
  below the gate; announcement channels post-restricted to admins).
- **V0 builds:** channels, announcement channels, group chats, DMs, threads, file/image/video
  sharing, employee profiles, and the knowledge-bot. **Huddles (audio/video) = planned, not V0.**

---

# PART B - Canvas layer (Notion for the team)

> **First, what Canvas is NOT:** Canvas is **not** the retrieval/knowledge layer. Retrieval is a
> separate system - a **vector DB** that stores every Admin-agent input/output (this powers the
> buddy + knowledge-bot + analytic agents). Canvas is a **product the team uses** to write, store,
> and manage work. **Agent-dropped call content (recordings/transcripts) is always ingested** (the
> call repository's purpose). **Human-authored pages are ingested only when the author marks the
> page as a knowledge source** (per-page toggle, B1); without the toggle they are **never** added.
> Either way, retrieval is permission-filtered. Canvas's *identity* is "Notion for the team."

## B0. What it is + how it's sold

Canvas is **Notion for the team**: an **infinite-page canvas** with a proper Notion-style sidebar
where people write, store, and organize information as pages and docs. Sold as a **$250/year
add-on with unlimited seats** (team-agnostic, near-zero marginal cost - the stealth horizontal-
expansion / data-gravity play). It is three things in one:

1. a **docs/wiki workspace** (pages, docs, uploads),
2. a **project-management tool** (tasks with assignees, deadlines, and in-task discussion),
3. an **agent-written repository** (sales-call recordings + transcripts, cold-call transcripts,
   agent-created tasks), with **links written back into the CRM**.

## B1. Pages, sidebar, uploads

- **Infinite nested pages** in a Notion-style **left sidebar tree**; drag to reorder/nest;
  favorites, search.
- **Block editor** (`/` slash menu): text, headings, lists, toggles, callouts, quotes, code,
  tables, dividers.
- **Uploads as first-class content:** **document upload, image upload, video upload** - people add
  these into pages as information (product docs, onboarding docs, training videos, decks,
  screenshots, recordings). Files are stored in object storage; the page embeds/links them.
- **Use it for anything:** product docs, onboarding, training videos, team wikis, notes, SOPs,
  meeting notes, plans.
- **Human-authored pages: ingested only when opted in (per-page toggle).** Each human-authored
  page has a **"Use as knowledge source for AI agents"** toggle (`knowledgeSource` on the Page,
  default **OFF**). Only when ON is the page ingested into the retrieval vector DB (incremental on
  save/update: vector/hybrid embedding + structured extraction; uploaded docs parsed). Toggle
  **off = never added**; turning it off later **removes/de-indexes** the page.
- **Agent-dropped call content (recordings/transcripts): always ingested - no toggle.** That is
  the call repository's whole purpose (agents learn from past calls); the human opt-in toggle does
  not apply to it.
- Either way, retrieval is **permission-filtered** (a page the asker can't see is never surfaced;
  the knowledge-bot's room-intersection rule applies).

## B2. Project management (tasks)

Canvas doubles as a lightweight PM tool:
- **Create a task**, **assign it to a user**, set a **deadline**.
- Each task is a **task sheet** with a built-in **communication thread** to discuss that specific
  task **inside the sheet itself** (no jumping to chat).
- **Invite external people** into a task sheet to collaborate/discuss (scoped guest access - the
  guest sees only that task sheet, nothing else in the workspace).
- Task views (list / board) for a person's or team's tasks.

## B3. Agents write to Canvas (tasks + the call repository)

Agents contribute into Canvas through the **Canvas Admin agent** (B4):
- **Sales-call agent** (the agent that joins external sales calls): for every call it **saves the
  recording + transcription as a Canvas page**, and **creates tasks** from the call (next steps
  with the prospect). The **link to that Canvas page is written into the account** in the CRM (the
  CRM holds the link, Canvas holds the content).
- **Cold-calling agent:** hands cold-call transcripts to the **Canvas Admin agent**, which saves
  them as Canvas pages; the transcript-page **link is attached to that specific lead inside the
  account** in the CRM.
- **Huddle bot:** creates tasks in Canvas from meetings (Part A huddles - planned).
- So Canvas is the **system of record for call recordings/transcripts + tasks**; the **CRM stores
  links** to those pages on the relevant account/lead, not the raw content.
- **These call recordings + transcripts are retrievable - the agents learn from them.** As
  Admin-agent output they are ingested into the **retrieval vector DB** (the knowledge layer), so
  the buddy, knowledge-bot, and analytic agents (deal-risk, coaching, conversation-intel) can
  query past calls and learn from them (objection patterns, what closed, prospect history) - all
  permission-filtered. The Canvas page is where a human reads it; the vector DB is how agents
  recall + learn from it. Same content, two access paths.

## B4. The Canvas Admin agent + its two individual agents

Canvas has its own **Admin agent** (consistent with the agent hierarchy). It is the write-path for
agent-contributed content: other agents (sales-call, cold-call, huddle) hand it recordings /
transcripts / task requests; it **creates + organizes the Canvas pages**, **emits the page link to
the CRM Admin** to attach to the right account/lead, and **ingests the content into the retrieval
vector DB** (so agents learn from it). It enforces page gates and audits writes. Human-authored
pages are edited directly by users; the Canvas Admin agent is for the agent-contributed half.

It supervises two individual agents (full specs in `agents-detail.md` §G):
- **Project-management agent (G1)** - organizes tasks into projects: milestones, dependencies,
  timelines, progress/health rollups, workload/capacity, board/list/timeline views, at-risk flags.
- **Task-management agent (G2)** - the task lifecycle: create / assign / deadline / status, the
  **in-task discussion thread**, **external-guest invites** (sheet-scoped), reminders + overdue
  nudges, and **CRM link-backs**. All platform task creation (sales-call next steps, huddle tasks,
  buddy "turn notes into tasks") routes here; `crm.task.create` resolves to a G2 task + a CRM link.

## B5. Layout - the editor

```
┌──────────────┬──────────────────────────────────────────────────────────────┐
│  SIDEBAR     │  📄 Acme — Discovery Call (Mar 3)        (saved by sales agent) │
│  ⌕ search    │  ──────────────────────────────────────────────────────────  │
│  Favorites   │  🎥 recording.mp4   📝 transcript                              │
│              │  Summary: budget confirmed, timeline Q3 … (agent-written)      │
│  Workspace   │  ✓ Tasks created:  ▢ Send pricing (Maya, due Fri)             │
│   Product    │                    ▢ Loop in VP Eng (Dev, due Mon)            │
│   docs       │  ↳ linked to CRM: Acme account                                 │
│   Onboarding │  ──────────────────────────────────────────────────────────  │
│   Training   │  📌 Task sheet — "Send pricing"                                │
│   Meeting    │     assignee Maya · due Fri · 💬 thread (incl. invited guest)  │
│   notes      │                                                                │
│  + New page  │  type "/" for blocks · 📎 upload doc/image/video · @mention   │
└──────────────┴──────────────────────────────────────────────────────────────┘
```
Notion-feel: `/` slash menu, drag-to-reorder + nest, white theme, clean, fast.

## B6. Permissions

- Page / sub-page visibility follows `effectivePermission` (gated content invisible below the
  gate; comp/contract/sensitive docs deny-by-default).
- **External task-sheet guests** are scoped to exactly that task sheet - no access to any other
  page or workspace data.
- The Canvas Admin agent's writes obey the same gates and are audited.

## B7. GTM / pricing + V0 scope

- **Pricing:** **$250/year add-on, unlimited seats.** Near-zero marginal cost (storage), team-
  agnostic (product, CS, eng, HR adopt it) - the **stealth horizontal expansion** that spreads
  Osrev org-wide and deepens data gravity.
- **V0:** infinite pages + sidebar + block editor + **doc/image/video upload** + **tasks**
  (assignee + deadline + in-task discussion thread + external guest invite) + the **agent
  call-repository write-path** (sales-call recordings/transcripts + CRM link-back via the Canvas
  Admin agent) + permissions. **Later:** databases/views, real-time multiplayer cursors, version
  history, huddle-bot tasks (with huddles).

---

# PART C - How they fit the architecture

- **Comms vs Canvas vs Retrieval (three different things):** the **communication layer** is
  human collaboration (Part A); **Canvas** is the team's Notion - docs, uploads, tasks, and the
  agent call-repository (Part B); the **retrieval/knowledge layer** is a **vector DB storing all
  Admin-agent input/output** for the buddy + knowledge-bot to query. They connect (agent-written
  Canvas content is also agent output, so it's in the vector DB; the CRM holds links to Canvas
  pages) but they are distinct systems.
- **Agents, distinct roles:** the **buddy** (personal, omnipresent, your permissions), the
  **knowledge-bot** (shared in-room Q&A, room-intersection permissions + senior-consent
  escalation), the **huddle agent** (joins a call when invited), and the **Canvas Admin agent**
  (write-path for agent-contributed Canvas content + CRM link-backs).
- **Access everywhere:** channels, rooms, DMs, Canvas pages, and task sheets all gate via
  `effectivePermission`; the knowledge-bot's room-scoped rule + senior-consent override are the
  live expression of that model; external task guests are sheet-scoped. All audited.
- **CRM context stays on the CRM surface.** Account/Deal/Campaign live on the CRM/operational
  layer - the **Operational Rooms** designed in `operational-surface.md` (a Room embeds the
  record's linked comms thread + bound Canvas page); the CRM holds **links** to the relevant
  Canvas pages (call transcripts on the account, cold-call transcripts on the lead).

## Build note (when we leave design mode)

v0 has the comms floater + `Channel/Message/ChannelRead` + buddy floater. Comms path: extend
`Channel.kind` to `CHANNEL/ANNOUNCEMENT/GROUP/DM` + announcement post-restriction; add threads
(`parentMessageId`), attachments, reactions, mentions; build the employee directory/profiles;
build the **knowledge-bot** (room membership snapshot -> intersection of `effectivePermission` ->
answer or trigger the senior-consent escalation, all audited). **Huddles deferred.** Canvas path:
`Page`/`Block` models + sidebar + block editor + **doc/image/video upload** (object storage) +
**tasks** (assignee/deadline/in-task thread/guest invite) + the **Canvas Admin agent** write-path
(sales-call + cold-call recordings/transcripts -> Canvas pages -> CRM link-back) + permissions.
Comms is free; Canvas is the **$250/yr unlimited-seat add-on**. Separately, the **retrieval vector
DB** captures all Admin-agent I/O.
