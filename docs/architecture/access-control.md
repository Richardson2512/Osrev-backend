# Osrev Access Control (human roles + data visibility)

How human users are organized and what they can see/do. Pairs with
`agent-hierarchy.md` (the agents enforce this when they retrieve/return data). Status:
design locked (2026-05-27); not yet built (auth is currently stubbed to one dev org/user -
this is the trigger to build real auth + multi-user, alongside agent Phase 1).

## 1. Posture: open by default, gated by exception

Osrev is **transparency-first**. General operational information (accounts, contacts, deals,
pipeline, activity, campaigns, who is doing what) is **visible org-wide by default**. Access
control is **exception-based**: things are hidden only when (a) a higher-up **explicitly gates**
them, or (b) they fall into an **inherently sensitive category** that is gated by default.

This is deliberately the inverse of a locked-down hierarchy: people see the work by default;
restriction is the exception, not the rule.

## 2. Two axes

Every user has both:

- **Seniority level**: `EMPLOYEE → MANAGER → DIRECTOR → VP → C_SUITE` (+ an **Org Owner**).
  Plus a **`managerId`** (reporting tree) and optional **team**. Seniority governs *how far up
  and across* gated/sensitive info you can see, and *how much* you can gate/override for others.
- **Functional role - defined *per domain***. Roles live **inside each domain** (the same
  domains as our Admin agents: Outreach, Inbound Lead, Ads, Sales Intelligence, CRM, Contracts).
  A user holds one or more **(domain, role)** memberships; the role sets what they can do *in
  that domain* (`View` / `Use` / `Edit` / `Configure`), and that domain's **Admin agent enforces
  it**. There is **no Finance role** (comp comes via a payroll integration); **Legal is a
  restricted role** (Contracts + NDAs only, nothing else). Full per-domain roster in §2a.

The two are orthogonal: a senior person in one function does not automatically get another
function's sensitive data (a senior Marketer still doesn't see comp). And **Admin/Owner** is an
org-level superuser above the domains (users, roles, gates, integrations, global defaults).

## 2a. Functional roles by domain

A user is granted roles within the domains they work in; the domain's Admin agent enforces the
capability (`View`/`Use`/`Edit`/`Configure`). A person commonly holds roles in several domains.

**Outreach**
- SDR / BDR - **Use**: run sequences, enrichment, cold-call, LinkedIn, signal outreach.
- Outreach Manager - **Edit** + oversee the team's sequences/reassignment (with Manager+ seniority).
- Outreach Ops (RevOps) - **Configure**: mailboxes, sending settings, templates, allocation rules.

**Inbound Lead**
- Inbound Rep - **Use**: work + qualify inbound leads.
- Inbound Manager - **Edit** + oversee routing / speed-to-lead SLA.
- Inbound Ops (RevOps) - **Configure**: capture sources, scoring, routing/allocation rules.

**Ads**
- Marketer - **Use/Edit**: campaigns, creatives.
- Demand-Gen Lead - **Configure**: budgets, channels, attribution settings.
- Analyst - **View**: attribution/analytics.

**Sales Intelligence**
- AE / Sales Rep - **Use**: their deals' call intelligence, deal-risk, prep, forecast input.
- Sales Manager - **Use** across the team: coaching, forecasting, risk.
- RevOps - **Configure**: signal rules, scoring, forecast models.

**CRM** (system of record; cross-cutting)
- Member (any role) - **Use/Edit** records, with *scope* set by seniority (own / team / org).
- CRM Ops (RevOps) - **Configure**: objects, pipelines, fields, stages, gates.
- Commission/comp: **RevOps** configures the plan; comp data flows via the **payroll
  integration**; everyone sees their **own** earnings (sensitive-category rule); **no Finance role**.

**Contracts**
- Legal - **Configure/own** contracts + NDAs, and **nothing outside this domain** (restricted role).
- AE - **Use**: send/track contracts on their own deals.

**Shared (not Admin domains): Communication + Canvas** - everyone uses them; access to specific
channels/pages follows membership + gates (no per-domain functional role).

Two role *shapes* fall out of this: **broad roles** (open-by-default visibility + edit gates,
e.g. SDR, AE, Marketer) and **restricted roles** (see only their domain, e.g. Legal).

## 3. Visibility rules

Three categories of information:

1. **General info - open.** Visible to everyone in the org by default. Peers see peers; teams
   see other teams. No gating unless explicitly applied.
2. **Explicitly gated info - exception.** A Manager+ can mark specific **records, modules, or
   fields** as restricted from lower tiers (and/or laterally). Once gated, those below (or the
   excluded peers) cannot see it. Higher role's gate overrides a lower one for the same branch.
3. **Inherently sensitive categories - gated by default.** Compensation, commission %, and
   similar (performance reviews, sensitive financials). Rules:
   - Visible to **the person themselves** and **their management chain upward** (+ Org Owner /
     authorized Finance).
   - **Not visible laterally**: Manager A cannot see Manager B's comp, nor B's team's comp;
     same at Director/VP level across peers.
   - C-suite / Owner (and authorized Finance) can see across as configured.
   These never follow the open default; they are deny-by-default.

## 4. Actions and editing

Separate from visibility:
- **Functional role** gates which modules a user may *use/edit* (SDR works leads/outreach;
  REVOPS edits allocation/commission config; LEGAL/FINANCE own contracts/financials; etc.).
- **Seniority** gates the *scope* of an action (whose records you can act on) and override power.

## 5. Manual overrides (tiered + gated)

Manual override is available at **every tier, including Employee** - but **what** each tier may
override is gated, and higher tiers can override more. "You cannot override beyond your gate."

Illustrative (configurable per workspace):
- **Employee**: own tasks, own next-steps, own lead stage, own draft messages.
- **Manager**: + reassign/allocate within their team, override an agent suggestion for their
  team, adjust their team's sequences.
- **Director/VP**: + cross-team allocation in their branch/org, override gates set below them.
- **C-suite/Owner**: + org-wide settings, sensitive-category access policy, global defaults.

Override capability is its own permission set keyed to seniority (and sometimes functional role).

## 6. Resolution: `effectivePermission(user, resource, action)`

Algorithm the agents call:
1. **Sensitive category?** If the resource/field is in a sensitive category → allow only if
   user is the subject, in the subject's upward management chain, Owner, or authorized Finance.
   Else **deny**. (No open default here.)
2. **Explicit gate?** If an applicable gate (set by an ancestor / higher role) restricts this
   resource for this user → **deny**. Higher-set gates win.
3. **Otherwise (general info)** → **allow** for read.
4. **Action/edit**: additionally require the user's **functional role** to permit the module,
   and the **action** to be within the user's **override/scope gate** (seniority).

Effective permission is the conjunction: general-open, minus explicit gates, minus
sensitive-deny, intersected with functional-role + override gates for writes.

## 7. Enforcement (where it lives)

- **Not in Buddy.** Buddy passes the requesting `userId`; **Admin agents (esp. CRM Admin)
  resolve `effectivePermission` and filter every query/command** before returning data or
  acting. This is the "permission-aware retrieval" from `docs/research/06`.
- **Comms** channels/rooms follow the same model (membership + gates): you're in the channels
  your scope permits; gated rooms are invisible below.
- **Canvas** pages follow the same model (page/section visibility by gate + sensitivity).
- All denials and gate changes are **audited**.

## 8. Data model sketch

- `User { id, orgId, seniorityLevel, managerId?, teamId?, isOwner }`
- `DomainRole { userId, domain, role, capability (VIEW|USE|EDIT|CONFIGURE) }` - a user's
  per-domain memberships (the §2a roster); resolved per domain by that domain's Admin agent.
- `Gate { id, orgId, setByUserId, resourceType, resourceId?|module?|field?, restrictFrom (BELOW|LATERAL|SPECIFIC_USERS|ROLES), createdAt }`
- `SensitiveCategory { key (e.g. 'compensation','commission'), fields[], visibility: SELF_AND_CHAIN }` (workspace config)
- `OverrideCapability { seniorityLevel|functionalRole, allowedActions[] }` (workspace config)
- Reporting tree derived from `managerId`; "upward chain" and "subtree" computed from it.

## 9. Scenarios

- An SDR sees all accounts and the whole team's pipeline (general/open), can edit their own
  leads/outreach, can override their own next-step, but **cannot see anyone's commission** and
  cannot edit contracts.
- A Sales Manager sees their team's comp (down their chain) but **not** the Marketing
  Manager's team comp (lateral deny). They can reassign leads within their team and override
  agent suggestions for their reports.
- A Director gates a specific sensitive account/deal so only their branch sees it; everyone
  below the gate loses visibility; peers outside are excluded.
- C-suite/Owner sees everything and sets the sensitive-category policy + global defaults.

## 10. Build note

Requires **real auth + multi-user org** (today stubbed to one dev user). Build this with (or
just before) agent Phase 1, because every agent query/command will carry the user context and
call `effectivePermission`. Start at **module + record + sensitive-category** granularity;
field-level gating is a later refinement.
