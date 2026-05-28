# Research 02 - Conversation Intelligence (Gong-style call capture)

Goal: an Osrev agent auto-joins external calls, records audio + video, stores the media,
transcribes with open-source Whisper, then drives a CRM summary, auto-generated next-step
tasks (assigned to owners), and a recap email to attendees. This doc covers how Gong does it,
build-vs-buy for the bot layer, the full pipeline, and the compliance the auto-record feature
must enforce.

## 1. How Gong (and the category) captures calls

Two mechanisms, used depending on platform:
1. **Bot-join (meeting bot):** a virtual participant ("Gong Recorder") joins the meeting as an
   attendee from the waiting room and records. Used for Google Meet and platforms without a
   usable recording API. Visible to participants.
2. **Native cloud recording:** for Zoom and Microsoft Teams, Gong uses the provider's native
   recording API; no extra participant joins, and Gong receives the recording after the meeting.

**Which meetings get recorded** is decided by **calendar integration** (Office 365 / Google
Workspace). Gong scans reps' calendars, matches meetings against rules (external attendees,
specific reps, etc.), and schedules recording automatically. The same calendar layer gives
attendee identities, which map to CRM contacts.

Takeaway for Osrev: the architecture is **calendar -> detect meeting -> join/record (bot or
native) -> store -> transcribe -> analyze -> write to CRM.** Calendar is the trigger; the bot
is one of two capture methods.

## 2. Build vs buy for the capture layer

Building reliable multi-platform meeting capture (Zoom + Meet + Teams + Webex, joining,
waiting-room handling, per-speaker audio, reconnection, scaling) is a large, ongoing
engineering burden, the same kind of "compliance/infra headache" we are offloading for calling
and enrichment. **Recommendation: use a meeting-bot infrastructure provider (Recall.ai is the
category standard) for v1, abstract it behind our own interface, and consider native-recording
integrations later for the platforms that support them.**

What Recall.ai provides (relevant facts):
- One API to send a bot into **Zoom, Google Meet, Microsoft Teams, Webex**, and more.
- **Per-participant separate audio/video streams** (so diarization is exact, "who said what").
- **Post-call** MP4 (video) + MP3/MP4 audio; **real-time** audio at 16 kHz and video as PNG
  frames or H.264 over WebSocket.
- Meeting metadata + events (join/leave, active speaker, screenshare start) available within
  ~10 seconds of meeting end.
- Optional real-time transcription, but we will run our own (Whisper) for cost/control.
- Compliance posture: SOC 2, ISO 27001, GDPR, CCPA, HIPAA.

Abstraction principle: Osrev defines a `CaptureProvider` interface (start/stop, media handles,
events, webhooks). Recall.ai is the first implementation; native Zoom/Teams recording can slot
in behind the same interface to cut per-minute cost at scale.

## 3. The Osrev conversation-intelligence pipeline

Owned by the **Meeting / Conversation agent**. Stages:

1. **Calendar watch** - connect O365/Google; the agent watches for meetings matching rules
   (external attendees, opted-in reps, specific deal/account). Resolve attendees to CRM
   `Person` records.
2. **Consent + schedule** - apply recording-consent rules (see section 5). Schedule the capture
   provider to join at start time (or arm native recording).
3. **Capture** - bot joins (visible, with a recording indicator) OR native recording arms.
   Record audio + video, per-participant streams.
4. **Store** - on meeting end, pull MP4 + per-speaker audio; store raw media in **object
   storage** (S3 / R2), encrypted, with retention policy; create a `Recording` record linked to
   the meeting `Activity`, Deal, and Account.
5. **Transcribe (open-source Whisper)** - run **WhisperX** (Whisper weights via the
   `faster-whisper`/CTranslate2 engine for speed, + wav2vec2 alignment for word-level
   timestamps + **pyannote diarization** for speaker labels). Per-participant audio from the
   capture provider makes diarization near-perfect. Output: diarized, timestamped transcript.
   (Whisper-class accuracy is high; WhisperX reduces hallucination and adds the timing/speaker
   structure we need.)
6. **Analyze (LLM, Kimi)** - over the diarized transcript: call summary, topics, **objections**,
   **deal-risk signals** (timeline slips, competitor mentions, pricing pushback, sentiment
   drop), talk-to-listen ratio per speaker, commitments made, and **explicit next steps**.
7. **Write to CRM** - create a call `Activity` with the summary + transcript + recording link;
   update the `Deal` (stage hints, risk flags, stakeholder map from who spoke); attach signals.
8. **Create + assign tasks** - turn next steps into `Task` records, assigned to the dedicated
   owner, due-dated, with context. Surfaced in the owner's queue and the buddy.
9. **Recap email to attendees** - send an external email to meeting attendees with the summary +
   agreed next steps + owners (human-approved or auto, configurable per workspace).
10. **Index for retrieval** - embed + graph-link the transcript so the buddy can answer "what
    did we agree with Acme?" and the learning layer can mine won/lost objection patterns.

Storage/cost notes: video is large; default to **audio-first** processing with video retained
per policy; selectively process (do not deeply analyze low-value internal calls), matching the
strategy doc's cost guidance.

## 4. CRM data produced per call

- `Recording` (media URI, duration, participants, platform, consent record).
- `Activity` of type `meeting` (summary, diarized transcript, sentiment, topics).
- `Signal`(s) (risk, intent, competitor mention).
- `Task`(s) (next steps, owner, due date).
- `Deal` field updates (next step, risk, stage hint, stakeholder roles).
- Outbound recap `Activity` (the email sent to attendees).

## 5. Consent + compliance (mandatory for auto-record)

Recording without proper consent is a legal risk, so the auto-join feature must enforce
disclosure. Facts that shape the design:
- **One-party consent**: 38 states + DC (recording party's consent suffices).
- **Two-party (all-party) consent**: ~11-12 states, including **California, Connecticut,
  Florida, Illinois, Maryland, Massachusetts, Montana, Nevada, New Hampshire, Pennsylvania,
  Washington**.
- **Cross-border calls**: apply the **strictest** applicable rule. National teams should treat
  every call as requiring disclosure.
- **AI vendor nuance**: for third-party AI analytics, the safer posture in all-party states is
  explicit consent naming the disclosed vendor.

Osrev compliance design:
- **Default to all-party-consent behavior**: always disclose.
- **Visible recording indicator** + a spoken/visual disclosure at join ("This meeting is being
  recorded and transcribed by Osrev"). For native recording, the platform's own indicator plus
  a calendar/invite disclosure line.
- **Consent capture + audit**: store who was disclosed, when, and how; `Consent` record linked
  to the meeting. Refuse/stop on objection.
- **Region rules engine**: workspace-configurable, with sane strict defaults; can require
  explicit opt-in for flagged jurisdictions.
- **Internal vs external** meeting policy (skip internal by default, or record without external
  disclosure burden).

## Sources
- [Recall.ai - Meeting Recording API](https://www.recall.ai/) and [Meeting Bot API](https://www.recall.ai/product/meeting-bot-api), [real-time transcription docs](https://docs.recall.ai/docs/bot-real-time-transcription)
- [Gong: web conferencing integrations](https://help.gong.io/docs/web-conferencing-integrations), [Zoom bot setup](https://help.gong.io/docs/set-up-zoom-recording-with-the-gong-bot), [native Zoom recording FAQ](https://help.gong.io/docs/faqs-for-enabling-native-zoom-recording)
- [WhisperX (m-bain)](https://github.com/m-bain/whisperX), [faster-whisper (SYSTRAN)](https://github.com/SYSTRAN/faster-whisper), [choosing Whisper variants (Modal)](https://modal.com/blog/choosing-whisper-variants)
- [Sales call recording laws by state (Hyperbound)](https://www.hyperbound.ai/blog/sales-call-recording-laws-compliance), [two-party consent (Revenue.io)](https://www.revenue.io/blog/consent-call-recording)
