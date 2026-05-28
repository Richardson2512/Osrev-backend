# Osrev v1 - CRM + Enrichment + Monitor Agent

The first build of Osrev (the revenue OS for startups). This slice ships:

- **The CRM** (a visible, manually editable layer): Contacts, Accounts, Deals, Activity
  timeline, configurable pipeline stages, lifecycle stages, soft-delete + 30-day trash.
- **Enrichment ingestion**: import contacts from **CSV, Clay, data providers, or our internal
  database**. Inbound rows land in an enrichment store first.
- **The Enrichment Monitor Agent**: a dedicated process that watches the data store and keeps
  the CRM in sync - creates/updates contacts from new data, and moves contacts to **trash**
  when their source row is deleted. It also runs the **30-day trash purge**.
- **The cold-outreach connection**: enroll contacts into campaigns; outreach events
  (sent/opened/replied) flow back into the contact timeline and can advance lifecycle stage.

The CRM is **self-updating but fully visible and editable**: agents write activity and derive
fields, but users can open any record and edit by hand. Every manual edit is audited and shows
on the timeline; a manual override is a signal the learning layer will later use.

## Architecture

```
frontend (React + Vite)            backend (Express + Prisma + Postgres)
  Contacts / Accounts / Deals  -->  REST /api/*  -->  Postgres (the CRM graph)
  Trash / Import                          ^
                                          |
                              backend src/worker.ts  (Enrichment Monitor Agent)
                              - ingests EnrichmentRecords -> Contacts
                              - source deletions -> trash
                              - 30-day trash -> permanent delete
```

Stack: TypeScript, Express, Prisma, Postgres, React, Vite. v1 uses interval polling for the
agent (no Redis); it is structured to move to a queue later. Auth is stubbed to one dev org.

## Prerequisites

- Node 18+
- A running **Postgres** (the only infra dependency). e.g. `createdb osrev` or Docker:
  `docker run -d --name osrev-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`

## Setup

```bash
# from repo root
npm install

# configure DB
cp backend/.env.example backend/.env       # edit DATABASE_URL if needed

# create schema + client
cd backend
npx prisma migrate dev --name init
npm run seed                                # optional: a couple of sample rows
cd ../..
```

## Run (three terminals)

```bash
npm run api      # API on http://localhost:4000
npm run agent    # Enrichment Monitor Agent (watch its logs)
npm run web      # UI on http://localhost:5173
```

Open http://localhost:5173.

## Try the full loop

1. Click **Import data**, keep the sample CSV, **Import**. Watch the **agent** terminal log the
   batch and create contacts; the Contacts list fills in (the sidebar shows "Agent: processing").
2. Open a contact: edit fields inline (audited), enroll it in a campaign, add a note. The
   timeline shows enrichment (amber), outreach (green), and manual events.
3. Simulate an outreach reply:
   `curl -XPOST localhost:4000/api/outreach/events -H 'content-type: application/json' -d '{"event":"email_replied","email":"maria@northwind.com","campaignId":"seed-campaign"}'`
   The contact advances to SQL and the timeline updates.
4. **Move a contact to trash** (record drawer) -> it leaves the list and appears in **Trash**
   with days remaining. **Restore** it, or **Delete forever**.
5. Simulate a **source deletion**: Import modal -> "Delete at source" with a contact's email.
   The agent moves the linked contact to trash automatically.

## Notes / next

- The outbound *engine* (sequences, deliverability, LinkedIn) is not built here; this ships the
  **connection seam** (campaigns, enrollment, `/outreach/events`). The engine plugs in later.
- Trash retention, agent poll interval, and sweep interval are env-configurable.
- See `docs/prd/OSREV-PRD.md` for the full product plan and `docs/research/*` for the
  CRM / conversation-intelligence / enrichment research this build follows.
