# Osrev Retrieval / Memory Layer (the knowledge layer)

How the platform remembers and retrieves. This is layer 3 of the six (`platform-layers.md`) and the
**single highest-risk system**: per `knowledge-base/06-hard-problems-intelligence.md`, the product
dies from **intelligence incoherence** (wrong retrieval, hallucinated context, noisy answers) far
sooner than from missing features. So this layer is specified precisely. Status: design (design
mode); approach locked in `project-osrev` memory.

## 1. Two retrieval categories (do not mix them)

Every question splits into one of two retrieval paths. Keeping them separate is what keeps answers
correct and permission-safe.

1. **Structured (the operational graph).** Facts that live as records: contacts, accounts, deals,
   pipeline, ownership, activities, campaigns, spend, commission. Retrieved by **typed, permission-
   scoped queries** on the domain Admins - NL is turned into a **validated `Query` object** via
   structured outputs (AI SDK `generateObject` + Zod), never free **text-to-SQL** (a security +
   permission hazard; explicitly ruled out). The CRM Admin / domain Admins answer; `effectivePermission`
   filters. Deterministic, current, auditable.
2. **Unstructured (the knowledge corpus).** Everything that is text/media: call transcripts +
   recordings, meeting recaps, emails/replies, signals, agent findings, and **opted-in Canvas
   pages** (product docs, playbooks, wikis). Retrieved from a **vector/hybrid store**. Fuzzy,
   semantic, ranked.

The buddy's router decides which path(s) a question needs and may use both ("why is Acme stalling?"
= graph facts + the last call transcript), then consolidates.

## 2. What is in the knowledge corpus (the vector DB)

The corpus is **everything an Admin agent receives or emits, plus opted-in Canvas content**:
- **Call recordings + transcripts** (sales-call + cold-call agents -> Canvas; always ingested).
- **Meeting/huddle recaps** and their transcripts.
- **Emails + replies, LinkedIn messages, call notes** (outreach traffic).
- **Signals** (3rd-party intent, LinkedIn, ad engagement) with their context.
- **Agent findings** (deal-risk notes, coaching insights, conversation-intel extractions).
- **Canvas pages** - **only when the page's `knowledgeSource` toggle is ON** (human-authored pages
  default OFF, opt-in; agent-dropped call pages always on). See `communication-and-canvas-design.md`.

Each item is stored with rich **metadata** (orgId, entity links to the graph - accountId/dealId/
contactId, author, type, timestamp, gates/sensitivity) so retrieval can filter + rank, not just
embed-match.

## 3. Ingestion pipeline (incremental, per-document)

Osrev controls ingest, so documents are processed **incrementally as they arrive** (no cold giant
batch -> avoids the runaway-token-cost trap of agentic-everything extraction). Per item, on
create/update:

```
item (transcript / email / opted-in page / signal …)
   │
   ├─ normalize + chunk (context-aware; section/turn boundaries)
   ├─ embed each chunk -> vector index (pgvector / RAGFlow / LlamaIndex.TS)
   ├─ structured extraction (generateObject + Zod): entities, topics, objections,
   │     competitors, commitments, sentiment, dates -> typed metadata + graph links
   ├─ keyword index (BM25) for exact-term recall
   └─ write metadata: orgId, entityIds, type, author, occurredAt, gates, sensitivity
```

Uploaded docs are parsed (PDF/Doc), media is transcribed (Whisper) before chunking. De-indexing on
delete or `knowledgeSource` toggle-off. Versioned so "as of" queries are possible.

## 4. Hybrid retrieval (NOT just vector RAG)

Per 06, naive vector RAG is insufficient. Retrieval **fuses signals** and re-ranks:
- **Vector** (semantic similarity) + **keyword/BM25** (exact terms, names, SKUs) + **metadata
  filter** (entity, type, date range) + **graph traversal** (pull items linked to the same account/
  deal/contact) + **temporal** (recency / "as of") + **behavioral** (what actually drove outcomes).
- Query-time returns **top-k context-bounded** chunks (never the whole corpus). The rare
  "analyze everything" request runs a context-window-aware agentic pass **over the already-indexed +
  extracted layer**, not over raw documents.

## 5. Permission-filtered retrieval (hard, non-negotiable)

`effectivePermission(user, resource, action)` (`access-control.md`) is applied as a **hard filter
on the candidate set before ranking** - a chunk the asker cannot see is never a candidate, so it
can never leak via a summary. Sensitive categories (comp, contracts) are deny-by-default. The
**knowledge-bot** adds its room-scoped rule on top: the answerable set is the **intersection** of
the present members' permissions, widened only by the senior-consent override
(`communication-and-canvas-design.md` A3). The buddy filters by the single requesting user.
Every retrieval is scoped by `orgId` (multi-tenant) and audited.

## 6. Structured (graph) retrieval - the typed-query path

For the structured category: NL -> **validated `Query` object** (`{ capability, params }`) via
`generateObject` + Zod against each Admin's published capability schema; the Admin executes it,
`effectivePermission`-filtered, and returns `{ data, asOf }`. Benefits over text-to-SQL: the model
can only express queries the schema allows (no injection, no scope-escape), results are typed +
auditable, and permission filtering is structural. (LlamaIndex text-to-SQL over the CRM was
evaluated and rejected for exactly this reason.)

## 7. Who queries the layer

- **Buddy** - routes a user message to {structured Admin queries} and/or {knowledge retrieval},
  consolidates, answers with grounding.
- **Knowledge-bot** - in-room Q&A over the knowledge corpus under room-intersection permissions.
- **Analytic agents** - deal-risk pulls similar past deals, coaching pulls a rep's calls,
  conversation-intel pulls similar prior calls, qualification pulls account history. The corpus is
  how agents **learn from past data**.

## 8. Coherence guardrails (so trust never collapses)

- **Grounded-or-silent:** answers cite their sources (which transcript/record/page); if retrieval
  confidence is low, the agent says so or asks rather than hallucinating.
- **Confidence + freshness** surfaced on derived claims; "as of" timestamps on graph facts.
- **High-signal, not notification hell** - the hard problem is *when to speak / what to surface*
  (information orchestration), not raw capability. Calm, surgical.
- **No external web** - platform-native retrieval only (the moat + the un-wrappability).

## 9. Stack + build note

- **Vector/hybrid store:** pgvector (rides the existing Postgres; simplest first) or RAGFlow /
  LlamaIndex.TS patterns as scale grows. **Keyword:** Postgres FTS/BM25. **Structured extraction:**
  AI SDK `generateObject` + Zod (the Instructor pattern, in TS). **Embeddings + transcription:**
  pluggable behind an interface (Whisper for audio).
- **Build path:** start with per-item ingestion (transcripts + opted-in canvas + emails) into
  pgvector + FTS, the typed-`Query` path for structured reads, and the hard permission filter;
  layer in graph-traversal + temporal/behavioral re-ranking as the corpus grows. This is build-plan
  territory just after the agent runtime, since buddy + knowledge-bot + analytic agents all depend
  on it.
