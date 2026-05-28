# Research 01 - CRM Design (Zoho / HubSpot / Salesforce -> Osrev CRM)

The CRM is the core of Osrev. Everything else (outreach, calls, ads, contracts) writes into
it, and the buddy reads from it. This doc studies the three reference CRMs, extracts the right
lessons, and specifies the Osrev CRM: highly configurable, easy to use, self-updating, and a
fully visible, manually editable layer (not hidden behind the buddy).

## 1. How the three reference CRMs model data

### Salesforce (the power ceiling)
- **Object model:** `Lead` (unqualified, pre-conversion), `Account` (company), `Contact`
  (person at an account), `Opportunity` (deal), `Campaign`, `Case`, plus unlimited **custom
  objects**. A `Lead` is a separate object that gets **converted** into Account + Contact +
  Opportunity.
- **Customization:** custom fields, **record types** (different field sets/pipelines for the
  same object), **page layouts**, **validation rules**, **formula fields**, **roll-up
  summaries**.
- **Automation:** Flow Builder (visual), Process Builder (legacy), **Apex** (code), approval
  processes. Can model nearly any process, at the cost of admin complexity.
- **Permissions:** profiles + permission sets, **role hierarchy**, **sharing rules**,
  org-wide defaults, territory management.
- **Verdict:** most powerful and customizable, built for enterprise with dedicated admins.
  Overkill and heavy for teams under 20.

### HubSpot (the usability bar)
- **Object model:** `Contact`, `Company`, `Deal`, `Ticket`, plus **custom objects**
  (higher tiers). No separate Lead object by default: a person is a `Contact` whose
  **lifecycle stage** (subscriber -> lead -> MQL -> SQL -> opportunity -> customer) moves
  forward. (HubSpot has since added a lightweight "Leads" workspace on top of Contacts.)
- **Customization:** custom **properties**, multiple **pipelines** per object, and the
  standout feature: **flexible associations with labels** (e.g. a Contact can be
  "decision maker" vs "billing contact" on a Company; many-to-many with typed roles).
- **Automation:** **Workflows** (trigger -> conditions -> actions), **Sequences** (1:1
  outreach cadences), **Lists** (static/active segments), **Playbooks**.
- **Verdict:** the most user-friendly, fast setup, marketing-aligned. The association model
  and lifecycle-stage model are the cleanest in the market.

### Zoho (the configurable middle)
- **Object model:** `Lead` (separate, converts to Contact + Account + Deal, like Salesforce),
  `Contact`, `Account`, `Deal`, plus **custom modules**.
- **Customization:** layouts, **Canvas** (drag-drop record UI design), custom fields/modules,
  multiple page layouts per module.
- **Automation:** **Workflow Rules**, **Blueprint** (visual, stage-gated process builder that
  enforces what can happen at each stage), **SalesSignals** (real-time activity feed),
  **CommandCenter** (cross-module customer journeys), webhooks, macros.
- **Verdict:** strong automation for the price; Blueprint (process enforcement) and
  SalesSignals (real-time activity) are the ideas worth stealing.

## 2. The key design debates and Osrev's calls

### Lead-as-separate-object vs Contact-with-lifecycle-stage
- Salesforce/Zoho: separate `Lead` -> convert. Pro: clean separation of unqualified noise from
  the real book of business. Con: conversion friction, data duplication, the "lead is a
  second-class citizen" problem.
- HubSpot: one `Contact`, lifecycle stage advances. Pro: no conversion step, one timeline per
  person forever. Con: unqualified noise lives next to customers.
- **Osrev decision:** one `Person` record with a **lifecycle stage**, HubSpot-style, because
  Osrev's whole thesis is one unified timeline per person/account and a self-updating graph.
  No manual "convert" step. "Lead" becomes a *view/stage*, not a separate object. The
  allocation/qualification agents move stage automatically.

### Associations
- **Osrev decision:** adopt HubSpot's **typed, labeled, many-to-many associations**
  (decision maker, champion, blocker, billing) as a first-class graph edge. This is also what
  the intelligence layer needs (stakeholder maps, champion tracking).

### Process enforcement
- **Osrev decision:** offer Zoho-Blueprint-style **stage gates** (what fields/actions are
  required to advance a deal) but make them **agent-assisted, not bureaucratic**: the buddy
  nudges/auto-fills rather than blocking the human.

### Config vs code
- **Osrev decision:** everything Salesforce does with Apex, Osrev does with **agents +
  config**. No customer-written code. Customization is declarative (fields, pipelines,
  layouts, automation rules) and the heavy logic is the agent layer.

## 3. The Osrev CRM object model (proposed)

Core objects (all nodes in the unified operational graph):
- **Organization / Workspace** - the tenant.
- **Account** (company) - firmographics, enrichment fields, health, owner(s), tier.
- **Person** (contact + lead unified) - lifecycle stage, role, enrichment, engagement, owner.
- **Deal** (opportunity) - pipeline, stage, amount, close date, split owners, products.
- **Activity** (the spine) - every email, call, LinkedIn touch, meeting, note, ad event, doc
  edit, signal. Polymorphic, timestamped, actor + target, source channel. This is what makes
  the CRM self-updating: activities are written by agents, and Account/Person/Deal rollups are
  derived from them.
- **Pipeline** + **Stage** - per-object, configurable, with optional agent-assisted gates.
- **Task** - next steps (auto-generated by agents, assignable, due-dated).
- **Association** - typed labeled edges (Person<->Account roles, Deal<->Person stakeholder
  roles, Account<->Account hierarchy).
- **Signal** - intent/engagement events with score + source.
- **Custom Object / Custom Field** - declarative extension.

Cross-cutting: **Owner/Team**, **Activity rollup metrics** (last touch, engagement score,
deal velocity), **Audit/StateTransition** on every change.

## 4. Self-updating, but fully visible and editable

The differentiator vs all three references is **not** that the CRM is hidden. The CRM is a
first-class layer users open whenever they want, to browse data, search, and make manual
changes. The differentiator is that **manual data entry is optional, never mandatory.**
- Activities are written by the channel agents (email sent, call completed, LinkedIn reply,
  ad click, meeting transcript), so the book of record stays current without anyone logging it.
- Derived fields (stage, score, last touch, health, next step) are **computed by agents** from
  activities, but remain visible and human-overridable.
- A rep can work entirely through the buddy/conversation, entirely in the CRM grid, or both.
  Neither is forced. The rep who wants to open a record, scan the timeline, and edit a field by
  hand can always do so.
- Auto-updates are **explained** ("moved to Proposal because a quote was sent and the champion
  replied") and **reversible + audited** (StateTransition). A manual correction is itself a
  first-class, audited event that **teaches the agents** (the learning loop treats overrides as
  signal).

## 5. Configurability without complexity (the UX brief)

The bar is "HubSpot-easy, Salesforce-capable." Concrete principles:
- **Smart defaults out of the box**: a startup gets a working pipeline, stages, lifecycle
  stages, and lead scoring on day one with zero setup.
- **Progressive disclosure**: advanced config (custom objects, gates, sharing) is available
  but hidden until needed.
- **No-code automation builder** (trigger -> condition -> action), Zoho/HubSpot-style, with the
  buddy able to build automations from a natural-language request ("when a deal stalls 14 days,
  create a task for the owner and draft a re-engagement email").
- **Conversational config + retrieval**: instead of report builders and filters, ask the buddy
  ("show me fintech deals over $20k that went cold"). Dashboards exist but are secondary.
- **Record UI = an Operational Room**, not a flat field grid (timeline, stakeholders, signals,
  buddy panel, next steps), per the UX research.
- **Full manual access is first-class**: every record and list is browsable and editable by
  hand (table / board / list views, inline edit, manual create); the conversational layer is
  additive, not a replacement for the CRM screen.

## 6. What to deliberately NOT copy

- Salesforce's profiles/permission-sets/sharing-rules maze (use simple role + team + ownership
  for v1).
- Mandatory lead-conversion step.
- Bureaucratic blocking gates.
- Code-based customization (Apex).
- Per-feature paywalling that fragments the model (custom objects locked behind top tiers).

## Sources
- [Salesforce vs HubSpot vs Zoho CRM comparison (Sybill)](https://www.sybill.ai/blogs/salesforce-vs-hubspot-vs-zoho)
- [Salesforce vs Zoho vs HubSpot vs Pipedrive (Salesflare)](https://blog.salesflare.com/compare-salesforce-zoho-hubspot-pipedrive)
- [HubSpot vs Salesforce vs Zoho (Closeloop)](https://closeloop.com/blog/salesforce-vs-hubspot-vs-zoho-best-crm-comparison/)
- [CRM selection: HubSpot vs Salesforce vs Zoho (TIS Consulting)](https://www.tisconsulting.org/en/insights/crm-software-selection)
