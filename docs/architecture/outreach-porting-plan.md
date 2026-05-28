# Osrev Outreach: Drason Porting Plan (LinkedIn + Unipile + signal + sequencer)

How we build Osrev's Outreach domain by **porting and adapting** the proven Drason staging
code (`Richardson2512/Drason-backend`) onto Osrev's locked 3-tier architecture
(`agent-hierarchy.md`, `agents-detail.md`). Status: **plan only - no code yet** (design mode).
Decision (2026-05-27): port the genuinely reusable outreach modules and rewire them to Osrev's
hierarchy + CRM-Admin-single-writer; **leave behind** Drason's billing/provisioning/warmup/
importers and its own 5-agent topology. **Email-signal is on hold** (build the rest first).

---

## 0. Key finding: Drason already matches our architecture

Two things make this a port, not a rewrite:

1. **Drason's signal supervisor already implements OBSERVE / SUGGEST / ENFORCE** (the exact
   autonomy gradient in `agent-hierarchy.md` §5), with a stackable rule-scope hierarchy
   (POST > ACCOUNT > WORKSPACE, most-specific wins) and an `agent_run` audit envelope around
   every decision. This is our autonomy model, already built.
2. **Drason's dispatcher is a complete multi-channel sequencer**: per-step delay timeline,
   condition predicates + branching, sender rotation with per-account daily/weekly caps,
   working-hours windows, idempotency guard, and a bounded DEFER path. This is our Outreach
   individual-agent execution layer, already built.

The **one structural change** on the way in: Drason writes directly to its own tables; in Osrev
every record write must route **through the CRM Admin** (the single writer). So "port" =
copy the logic, swap direct `prisma.lead/campaignLead/...` writes for CRM-Admin commands +
emitted events, and re-slot the workers as Osrev **individual agents** under their Admin.

---

## 1. Unipile LinkedIn API reference (so we don't re-research)

Single REST API, per-account, `X-API-KEY` header, HMAC-signed webhooks. Base URL is
cluster-specific (`https://api{N}.unipile.com:13111/api/v1`). Drason's `client.ts` already
wraps it with retry + concurrency semaphore + webhook verification + stub mode.

| Capability | Unipile surface | Osrev use |
|---|---|---|
| Send DM / reply | `POST /chats`, `POST /chats/{id}/messages` | LinkedIn-outreach agent (D4) |
| InMail | `POST /users/{id}/inmail` | LinkedIn-outreach agent |
| Connection request | `POST /users/{id}/invite` (+note) | LinkedIn-outreach agent |
| Withdraw / list invitations | invitations API | account hygiene |
| **Accept detection** | poll relations (no webhook; up to 8h lag) | acceptance watcher |
| Retrieve profile / search | `users` + `POST /linkedin/search` | enrichment + watchlist |
| List relations / followers | `users` relations | connection graph |
| **List own posts** | `GET /users/{id}/posts` | **signal poller (D5)** |
| **Post reactions / comments** | `GET /posts/{id}/reactions|comments` | **signal poller (D5)** |
| Keyword post search | `POST /linkedin/search` (classic, posts) | topic watchlist |
| View profile / follow / react | chats helpers | sequence action steps |
| Webhooks | new message, account status, new reaction/read | inbound + status |

**Signal constraint (critical):** Unipile has **no webhook for likes/comments/reactions on your
own posts** -> signal detection is **poll-based**. Drason polls ~4x/day per account with ±20min
jitter (LinkedIn bot-detection avoidance), diffs reaction/comment counts per post, hydrates the
engager profile (budgeted), writes `EngagementEvent`, and dispatches to the supervisor. Topic
watchlists (keyword search) and accept-detection are also poll-based. **LinkedIn-signal lives
entirely inside Unipile** - no separate provider needed (confirms the user's note).

Sources: [Unipile LinkedIn API](https://www.unipile.com/communication-api/messaging-api/linkedin-api/),
[Real-time webhooks](https://www.unipile.com/developer-real-time/),
[Detecting accepted invitations](https://developer.unipile.com/docs/detecting-accepted-invitations).

---

## 2. File-by-file port map (Drason-backend -> Osrev)

Legend: **PORT** = copy near-verbatim (architecture-neutral) · **ADAPT** = copy then rewire
writes through CRM Admin + re-slot as an Osrev agent · **SKIP** = Drason-specific, not wanted ·
**HOLD** = deferred (email-signal / later phase).

### 2a. Unipile client layer -> `apps/api/src/providers/unipile/` (all PORT)
Architecture-neutral; copy as-is, only adjust import paths + logger.
- `services/unipile/client.ts` -> retry/semaphore/webhook-verify primitive. **PORT**
- `services/unipile/accounts.ts` (connect/hosted-auth/list) **PORT**
- `services/unipile/users.ts` (profiles, relations, invitations list) **PORT**
- `services/unipile/posts.ts` (posts/reactions/comments/search - signal source) **PORT**
- `services/unipile/invitations.ts` (CR / DM / InMail send) **PORT**
- `services/unipile/chats.ts` (threads, view/follow/react helpers) **PORT**
- `services/unipile/rateLimitTracker.ts` (per-account 429 surface) **PORT**
- `services/unipile/index.ts` (barrel) **PORT**

### 2b. LinkedIn services -> `apps/api/src/domains/outreach/linkedin/` (ADAPT)
- `linkedin/sendService.ts` (CR/DM/InMail send + counter writes) **ADAPT** - send via Unipile
  stays; the activity/record writes route through CRM Admin.
- `linkedin/accountLimitService.ts` (daily/weekly caps, capacity) **PORT** (config-level)
- `linkedin/accountService.ts` (connect lifecycle, status) **ADAPT**
- `linkedin/engagementRollupService.ts` (signal rollups + auto-tag) **ADAPT**
- `linkedin/topicsWatchlistService.ts` (keyword watchlists) **ADAPT**
- `linkedin/profilePromotionService.ts` (signal -> Lead -> route to campaign/cold-call)
  **ADAPT** - this is the cross-domain bridge; in Osrev it emits `signal.detected` /
  `lead.captured` to the CRM Admin and requests `outreach.enroll`, instead of writing leads
  directly. Central to Flow B.
- `linkedin/uniboxService.ts` (unified LinkedIn inbox) **ADAPT** (feeds reply handling)
- `linkedin/notificationDispatcher.ts` **ADAPT** -> Osrev Buddy proactive inbox + comms.
- `linkedin/customerRegistryService.ts`, `preLaunchValidator.ts` **PORT** (safety/validation)
- `linkedin/hubspotSyncService.ts`, `polarAddon*.ts` **SKIP** (Drason CRM/billing specifics).

### 2c. Sequencer engine -> `apps/api/src/domains/outreach/sequencer/` (PORT/ADAPT)
The step engine is excellent and channel-agnostic; port the core, adapt the persistence.
- `sequencer/stepTypeRegistry.ts` (step taxonomy: linkedin_connection_request, linkedin_message,
  linkedin_inmail, linkedin_view_profile, linkedin_follow, linkedin_like_post, find_email,
  find_linkedin_url, email steps) **PORT**
- `sequencer/preconditionEvaluator.ts` **PORT**
- `sequencer/stepResolver.ts` (condition outcome / branch policy) **PORT**
- `sequencer/leadProgression.ts` (pointer math, guarded writes) **ADAPT** (writes via CRM Admin)
- `sequencer/stepExecutionAudit.ts` (SCHEDULED/SENT/FAILED/SKIPPED/BRANCHED rows) **ADAPT**
- `sequencer/stepNormalizer.ts` **PORT**

### 2d. Workers -> Osrev **individual agents** (ADAPT - re-slot under their Admin)
Each Drason worker becomes an Osrev individual agent implementing the §8 agent contract
(`handleQuery`/`handleCommand`/`emit`/`subscriptions`), supervised by its domain Admin.
- `workers/linkedinDispatcherWorker.ts` -> **LinkedIn-outreach agent (D4)** executor; the
  sender-rotation/caps/working-hours/branch/idempotency logic ports directly. **ADAPT**
- `workers/linkedinSignalPollerWorker.ts` -> **LinkedIn-signal agent (D5)** (own-post
  engagement poller). **ADAPT**
- `workers/linkedinWatchlistRunnerWorker.ts` -> topic-watchlist runner under D5. **ADAPT**
- `workers/linkedinAcceptanceWatcherWorker.ts` -> CR-accept detector (poll relations). **ADAPT**
- `workers/linkedinCapacityResetWorker.ts` -> daily/weekly cap reset cron. **PORT**
- `workers/linkedinEngagementRollupWorker.ts` -> rollup under D5. **ADAPT**
- `workers/linkedinReplyTagWorker.ts` -> reply classify/tag -> Sales-Intel + CRM. **ADAPT**
- `workers/agentSupervisorWorker.ts` -> drives the signal supervisor (see 2e). **ADAPT**
- warmup*/zapmail*/ses*/postmaster*/dedicatedIp*/espPerformance* workers **SKIP** (email
  deliverability infra; revisit only if/when we run our own email sending at Drason's depth).

### 2e. Agent topology -> mapped onto Osrev's 3 tiers (ADAPT, the biggest rewrite)
Drason's 5-agent topology does not survive as-is; its *logic* is redistributed:
- `agents/supervisor.ts` (OBSERVE/SUGGEST/ENFORCE rule resolution) -> the decision logic moves
  into the **Sales-Intel/Outreach Admin** coordination + Buddy approval path. The
  rule-scope-hierarchy + mode resolution is **ported**; the "write lead directly" tail is
  **adapted** to emit events to the CRM Admin. **ADAPT**
- `agents/icpMatcher.ts` (deterministic ICP rule engine) -> **Inbound Qualification (B2)** /
  Sales-Intel scoring helper. **PORT**
- `agents/enrichmentAgent.ts` -> **Outreach Enrichment agent (D1)** logic. **ADAPT**
- `agents/replyClassifier.ts` -> **Sales-Intel** reply intelligence. **PORT/ADAPT**
- `agents/agentRegistry.ts` (`runAgent` envelope + agent_run audit) -> **fold into Osrev's
  agent runtime** (the registry/base-Agent/event-bus from build-plan Phase 1). This is a strong
  reference for our own runtime. **ADAPT**
- `signalIcebreakerService.ts` (signal-grounded opener generation) -> Outreach copy agent
  (uses Kimi). **ADAPT**

---

## 3. Schema models to bring (into the CRM-Admin-owned graph)

Port these Prisma models, namespaced under Osrev's graph and written only by the CRM Admin /
its section agents. Mapped to existing Osrev models where they overlap.

**New (LinkedIn + signal):** `LinkedInAccount`, `CampaignLinkedInSender`, `LinkedInProfile`,
`LinkedInConnectionEdge`, `LinkedInPost`, `EngagementEvent`, `SignalMonitoringRule`,
`SignalWatchlist`, `SignalWatchlistMatch`, `IcpProfile`.

**Merge into Osrev's existing models:** Drason `Lead` ≈ Osrev `Contact`; Drason `Campaign` /
`SequenceStep` / `CampaignLead` ≈ Osrev `Campaign` / `SequenceStep` / `CampaignEnrollment`
(extend Osrev's with channel + LinkedIn step types + branch/condition fields rather than
duplicating); `SequenceStepExecution` is **new** (the per-step audit row Osrev lacks).

**Skip:** billing (`Polar*`, addon purchases), email-provisioning (`Ses*`, `Zapmail*`,
warmup), import connectors (`Smartlead*`, `Instantly*`, `Apollo*` importers) unless/until needed.

---

## 4. How it wires into Osrev (the adapted flow)

```
Unipile poll (D5 signal agent) ─EngagementEvent─▶ supervisor logic (mode resolve)
  OBSERVE → log + Buddy FYI
  SUGGEST → Buddy approval request → user approves → CRM Admin (lead.captured) + outreach.enroll
  ENFORCE → emit signal.detected ─▶ CRM Admin ─crm.record.updated─▶ Outreach Admin
            ─▶ D4/D2 rewrite-or-enroll (Flow B), all writes via CRM Admin
Dispatcher (D4 LinkedIn / D2 email) ─sent/replied─▶ CRM Admin E3 (timeline) ; reply ─▶ E2 stage
```

Everything passes `effectivePermission` (CRM Admin E4). ENFORCE notifies via Buddy after the
fact; SUGGEST routes through Buddy approval first - exactly Drason's modes, now expressed through
Osrev's Buddy instead of Drason's review queue.

---

## 5. Build sequencing (when we leave design mode)

1. **Unipile client layer** (2a) - architecture-neutral, port first, gate on env keys (stub mode).
2. **Schema** (3) - add LinkedIn/signal models + extend Campaign/SequenceStep for channels.
3. **Sequencer core** (2c) - step registry + resolver + precondition (mostly verbatim).
4. **Agent runtime** (build-plan Phase 1) - registry + event bus + base Agent, informed by
   Drason's `agentRegistry`/`runAgent` envelope.
5. **D4 LinkedIn-outreach agent** (dispatcher, 2d) - first end-to-end channel.
6. **D5 LinkedIn-signal agent** (poller + watchlist + acceptance, 2d) + supervisor mode logic
   (2e) wired to Buddy approvals -> closes Flow B on LinkedIn.
7. **D1 Enrichment agent** + ICP matcher (2e) -> qualification + routing.
8. **HOLD: email-signal (D6)** and email-deliverability infra - deferred per decision.

---

## 6. Explicitly out of scope (SKIP)

Drason billing (Polar), HubSpot sync, lead-list importers we don't need
(Smartlead/Instantly campaign ingest), and Drason's 5-agent topology as a standalone system. We
keep the *logic*, not these subsystems.

> **Revised 2026-05-27:** three subsystems originally marked SKIP are now **IN SCOPE** and
> specified in Part II below - **(a) Zapmail (+ reseller) mailbox import**, **(b) data-enrichment
> tool integrations (the provider waterfall)**, and **(c) the mailbox healing pipeline**. Email
> *warmup* (ramp/tracking) stays optional/later, but the healing pipeline's bounce/complaint
> *signal feeders* (bounce processing + monitoring thresholds) come with it.

---

# PART II - Additional subsystems to port (added 2026-05-27)

User explicitly wants these in Osrev. All three are well-isolated in Drason and map cleanly onto
the Outreach domain. Same legend: PORT (near-verbatim) · ADAPT (rewire writes via CRM Admin /
re-slot as Osrev agent) · HOLD (deferred).

## 7. Data-enrichment tool integrations (the provider waterfall)

This is the **waterfall layer** of Osrev's enrichment strategy (research 03: own DB + provider
waterfall on gaps). Drason's implementation is clean BYOK and directly portable.

- `services/enrichment/providerInterface.ts` -> the `ProviderImpl` contract:
  `code`, `label`, `isConfigured(creds)`, `enrich(profile, creds) -> EnrichmentAttempt`.
  `ProviderCode = APOLLO | CLAY | SURFE | LUSHA | HUNTER | ZOOMINFO`. `ProfileInput`
  (linkedin_url / full_name / company_name / email_hint), `EnrichedFields` (email, phone,
  linkedin_url, company_*, title, location), `EnrichmentResult = HIT | EMPTY | ERROR |
  RATE_LIMITED | SKIPPED_HAS_FIELD`. **PORT**
- `services/enrichment/waterfallService.ts` -> `runWaterfall(orgId, leadId, profile,
  requiredFields)`: reads org's `EnrichmentProvider` rows by `order_index` (never re-sorts -
  user-approved order), tries each, **first-non-null wins per field**, early-exits once
  `requiredFields` are filled, writes an `EnrichmentAttempt` audit row per attempt. Plus
  `setEnrichmentProviderCredentials` (AES-256-GCM encrypt at rest) and
  `wipeAllEnrichmentProviderCredentials` (PII erasure). **ADAPT** - keep the engine; writes to the
  contact/lead record route through the **CRM Admin**, and it's invoked by the **D1 Enrichment
  agent** (which already exists as the `find_email` / `find_linkedin_url` step path).
- `services/enrichment/providers/{apollo,clay,surfe}.ts` + `generic.ts` (stub factory for
  Lusha/Hunter/ZoomInfo). **PORT**
- **Models:** `EnrichmentProvider { orgId, provider, credentials_encrypted, config, enabled,
  order_index }`, `EnrichmentAttempt { orgId, leadId, provider, result, fields_filled,
  error_message }`. **PORT**
- **Key design to keep:** **strict BYOK** - the customer enters their own Apollo/Clay/Surfe keys
  (Settings -> Enrichment), the platform reads nothing from env, and no per-call cost tracking
  (the vendor dashboard is the source of truth). This fits Osrev's "own DB + waterfall on gaps"
  exactly: the waterfall fills what our store is missing, then caches back.
- **Note:** this environment also exposes **Apollo + Clay as MCP tools** - useful for prototyping
  a provider impl against the real API surface before wiring the BYOK production path.

## 8. Zapmail (+ reseller) mailbox import

Bulk-import pre-warmed Google/Microsoft mailboxes from resellers into Osrev's `Mailbox` model
(v0 already exists). A clean provider abstraction with a registry.

- `services/mailboxImportProviders/types.ts` -> `MailboxImportProvider` interface
  (`validateApiKey(key)`, `listMailboxes(key) -> RemoteMailboxCredential[]`) +
  `RemoteMailboxCredential` (remoteId, email, provider `google|microsoft`, domain, **appPassword**
  (plaintext, null when not provisioned yet), totpSecret, recoveryEmail, remoteStatus, isWarmedUp)
  + `BulkImportResult`. **PORT**
- `services/mailboxImportProviders/registry.ts` -> key -> impl dispatch (`zapmail`,
  `premium_inboxes`, `mission_inbox`, `scaled_mail`). **PORT**
- `services/mailboxImportProviders/zapmail.ts` -> thin adapter over `zapmailService`. **PORT**
- `services/zapmailService.ts` -> the Zapmail API client: `validateZapmailKey` (GET /v2/users),
  `listAllMailboxes` (GET /v2/mailboxes/list, paginated), `addGoogleClientIdToDomains`,
  `triggerCustomOAuth`, `getExportStatus`. **PORT**
- `services/mailboxImportService.ts` -> bulk-import orchestration (select remoteIds -> create/
  update Mailbox rows). **ADAPT** - persistence targets Osrev's `Mailbox` model.
- `workers/zapmailReconciliationWorker.ts` -> keeps imported mailboxes in sync with the reseller.
  **ADAPT**
- Other reseller impls (`premiumInboxes.ts`, `missionInbox.ts`, `scaledMail.ts`) **PORT** (some
  are stub-only; the registry already gates on `isImplemented`).
- **Architectural rule to keep:** providers return **plaintext** credential bundles; the
  **controller/service layer encrypts + persists** (one encryption choke point) - a buggy
  provider can never leak plaintext to the DB. **Access:** mailbox connect/config is **Outreach
  Ops (Configure)** in `access-control.md`.

## 9. Mailbox healing pipeline (diagnosis + graduated recovery)

Drason's deliverability-protection subsystem - a **diagnosis** side that detects mailbox/domain
degradation and a **healing** side that runs a graduated recovery state machine. Mostly
architecture-neutral logic; in Osrev it becomes Outreach-domain agents under the **ENFORCE**
autonomy mode (auto-pause/quarantine then notify via Buddy = exactly an ENFORCE action).

**Diagnosis (detects, feeds the pipeline):**
- `services/monitoringService.ts` + `MONITORING_THRESHOLDS` (in `types/index.ts`): tiered
  WARNING/PAUSE on bounce count + rate (3 bounces/60 sends -> WARNING; 5/100 or **3% -> PAUSE**),
  domain ratios (30% unhealthy -> warn, 50% -> pause), hard-vs-soft risk scores, spam-complaint
  thresholds (Gmail/Yahoo Feb-2024 bulk-sender rules), exponential cooldown (1h..16h). **PORT**
- `services/bounceProcessingService.ts` + `bounceClassifier.ts` + `bounceParserService.ts` +
  `dsnParser.ts` (turn DSNs/bounces into classified events that drive thresholds). **ADAPT**
- `services/dnsblService.ts` + `workers/mailboxIpBlacklistWorker.ts` (IP/domain blacklist
  checks; `ip_blacklist_results/score`). **PORT**
- feeders: `sendQueueService`, `webhookEventBus`, `warmupTrackingWorker` raise the clean-send /
  bounce signals the healing service consumes. **ADAPT** (warmup itself = HOLD).

**Healing (the 5-phase recovery state machine, `services/healingService.ts`):**
- Phases: `HEALTHY -> WARNING -> PAUSED -> QUARANTINE -> RESTRICTED_SEND -> WARM_RECOVERY ->
  HEALTHY`. **PORT** the state machine.
- `GRADUATION_CRITERIA` per transition: escalating cooldowns (24h / 72h / 7d), quarantine->
  restricted requires DNS/blacklist re-check pass + root-cause resolved, restricted->warm needs
  15/25 clean sends + 3d/7d time floor, warm->healthy needs 50 sends + 7d/14d + bounce <2% +
  complaint <0.1%. **PORT**
- `resilience_score` (0-100) -> healing-speed multipliers; `relapse_count` -> escalating
  penalties; `consecutive_pauses` with 30-day decay; **manual-intervention gate** on 3rd+ relapse
  (blocks auto-graduation until an operator clears it). **PORT**
- `HealingOrigin`: **REHAB** (inherited damage from imported brownfield mailboxes - ties into §8)
  vs **RECOVERY** (caused during operation); rehab needs 2x clean sends + 1.5x time. **PORT**
- `TrendState` (stable/degrading/accelerating/oscillating/recovering) + `DataQuality` gating (no
  state change on insufficient data) + per-phase volume limits + domain/org aggregate limits +
  auto-restart of waiting campaigns on recovery. **PORT**
- Operational alert emails (paused/quarantine/recovered) with 15-min coalescing. **ADAPT** ->
  route through Osrev's Buddy proactive inbox + comms (these ARE the ENFORCE notifications).
- **Models / fields** on Osrev `Mailbox` (+ a `Domain` model): `recovery_phase`, `healing_origin`,
  `phase_entered_at`, `clean_sends_since_phase`, `phase_clean_sends`, `phase_bounces`,
  `resilience_score`, `relapse_count`, `consecutive_pauses(+_decayed_at)`, `paused_*`,
  `smtp_status`, `imap_status`, `ip_blacklist_results/score`, `warmup_reputation`. **PORT**
- **Osrev framing:** a **Mailbox-health monitor agent** (diagnosis) + the **healing pipeline**
  as Outreach individual agents. Pausing a sender is **ENFORCE** (acts, then Buddy tells the
  user); graduation back to healthy is automatic except the manual-intervention gate. Mailbox
  state is operational Outreach data; where healing touches CRM records (e.g. stopping a
  sequence), it goes through the CRM Admin.

## 10. Revised build sequencing (with Part II)

Slot these into §5: the **enrichment waterfall** (§7) lands with the D1 Enrichment agent (step
7). **Zapmail import** (§8) lands with the schema + mailbox layer, early (it feeds email
sending). The **healing pipeline** (§9) lands *after* email sending is real and producing bounce/
complaint signals - it has nothing to heal until sends + bounce processing exist - so: email
sending -> bounce processing + monitoring thresholds -> healing state machine. Email *warmup*
stays HOLD alongside email-signal (D6).
