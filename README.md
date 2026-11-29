<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="public/brand/boloza-logo-dark.png">
  <img src="public/brand/boloza-logo-light.png" alt="Boloza" width="260">
</picture>

<h3>Speak the problem. Boloza writes the complaint.</h3>

A multilingual, voice-first assistant that helps citizens in India report public infrastructure problems.<br>
Kannada · Telugu · Hindi · English

<br>

[How it works](#how-boloza-works) · [Features](#key-features) · [Screenshots](#screenshots) · [Architecture](#architecture) · [Run locally](#local-development) · [Deploy](#deployment)

</div>

---

## Overview

Boloza turns a citizen's own description of a civic problem — spoken or typed, in their own language — into a clear, structured complaint they can review, edit, save and share.

A resident can say *"ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಂತುಕೊಳ್ಳುತ್ತದೆ."* and get back a complaint categorised as *Roads and potholes*, with the location they mentioned, an English translation for officials, an urgency level set by fixed safety rules, and the verified authority that handles it.

**Problem statement:** Public infrastructure and civic services.

> Boloza is an independent tool. It prepares complaints and points citizens to the official channel of a verified authority. It does **not** submit complaints to any government system and is not affiliated with or endorsed by any government body.

## The problem

Reporting a broken streetlight, an open manhole or uncollected garbage is harder than it should be:

- **Language.** Official forms are usually in English or a single state language. Many people describe problems far better by speaking in the language they think in.
- **Structure.** Authorities need a category, a precise location, how long the problem has existed and why it matters. Citizens describe what they see.
- **Routing.** It is rarely obvious which body is responsible — the city corporation, the water board or the electricity company.

Boloza closes that gap without asking the citizen to learn a form.

## How Boloza works

| Step | What happens |
|:---:|---|
| **1. Describe** | The citizen taps the microphone or types, in Kannada, Telugu, Hindi or English. Code-mixed speech is supported. |
| **2. Understand** | The server detects the language, identifies the issue category and extracts only the details the citizen actually stated. Progress is streamed live, stage by stage. |
| **3. Clarify** | If something essential is missing — usually the location — Boloza asks one short question in the citizen's language. It can be answered by voice or text, or skipped. |
| **4. Review** | The complaint is shown with every field editable and its source labelled: *from your description*, *your answer*, *entered by you*, *device GPS* or *chosen on map*. |
| **5. Save and share** | The citizen saves it to their private history, downloads it as text, copies, shares or prints it, and follows the link to the official authority. |

## Key features

**Reporting**
- Voice input with real microphone capture and a live waveform drawn from actual input level; recordings are capped at 30 seconds and the transcript is always editable before processing.
- Text input with the same pipeline, plus built-in examples in all four languages.
- Optional photos (up to four), resized and re-encoded in the browser, which strips hidden EXIF and GPS metadata before upload.
- Optional location from device GPS (only after the citizen presses the button), an OpenStreetMap picker with address search and draggable pin, or typed text. Named places mapped nearby can be picked as a landmark.

**Understanding**
- 14 civic categories covering roads, footpaths, garbage, drainage, water supply, streetlights, traffic signals, manholes, electrical hazards, public toilets, parks, public buildings, accessibility and other infrastructure.
- AI extraction with strict schema validation. Place names are kept only if they appear in what the citizen said, so the model cannot invent an address.
- Urgency decided by transparent, deterministic safety rules (for example an open manhole or exposed wire is *critical*), recomputed on the server on every save.
- Suggested authority only when it is listed in a directory verified against official websites; otherwise Boloza says the authority could not be verified.
- Demo mode without an AI key: transparent keyword rules in all four languages, clearly labelled throughout the interface.

**Experience**
- Interface, clarification questions and categories in Kannada, Telugu, Hindi and English, with automatic language detection by default.
- Complaint history with an activity log (saved, edited, exported) and editing after saving.
- Light, dark and system themes; responsive layouts for phones, tablets and desktops; reduced-motion support.

## Supported languages

| Language | Script | Voice input | Interface | Clarification questions |
|---|---|:---:|:---:|:---:|
| Kannada | ಕನ್ನಡ | ✓ | ✓ | ✓ |
| Telugu | తెలుగు | ✓ | ✓ | ✓ |
| Hindi | हिन्दी | ✓ | ✓ | ✓ |
| English | Latin | ✓ | ✓ | ✓ |

Speech recognition uses automatic language detection by default and supports code-mixed speech such as Hindi with English words. Longer explanatory pages are partly English-only.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/report-desktop.png" alt="Report screen with voice input, text box, photos and location"></td>
    <td width="50%"><img src="docs/screenshots/clarification.png" alt="Clarification question asked in Kannada"></td>
  </tr>
  <tr>
    <td align="center"><sub>Report a problem by voice or text</sub></td>
    <td align="center"><sub>One short question when the location is missing — in Kannada</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/review.png" alt="Review screen with generated title, translation, urgency and verified authority"></td>
    <td width="50%"><img src="docs/screenshots/map-picker.png" alt="OpenStreetMap location picker with address and nearby mapped places"></td>
  </tr>
  <tr>
    <td align="center"><sub>Editable complaint with source labels, rule-based urgency and verified authority</sub></td>
    <td align="center"><sub>OpenStreetMap picker with address lookup and nearby landmarks</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/mobile-light.png" alt="Mobile layout, light theme" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-dark.png" alt="Mobile layout, dark theme" width="260">
</p>

## Technology stack

| Layer | Technology |
|---|---|
| Application | Next.js 16 (App Router), React 19, TypeScript |
| Validation | Zod |
| Speech-to-text | Sarvam AI (`saaras:v4`, auto language detection, code-mixed mode) |
| Complaint understanding | Groq (`openai/gpt-oss-20b` with strict JSON-schema output; automatic fallback models) |
| Identity, database, files | Supabase — anonymous auth, PostgreSQL with Row Level Security, private Storage bucket |
| Maps | Leaflet with OpenStreetMap tiles; Nominatim and Overpass through a server-side proxy |
| Self-hosting | Docker, Docker Compose with PostgreSQL |
| Quality | Vitest, PGlite (Postgres 17 in-process for RLS tests), ESLint |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    V["Voice recorder<br/>live waveform"]
    X["Description<br/>typed or transcribed"]
    R["Review and clarify"]
    M["Map picker"]
    P["Photos<br/>re-encoded, EXIF removed"]
  end

  subgraph Server["Next.js route handlers"]
    ST["/api/transcribe"]
    PR["/api/process<br/>streams each stage"]
    CL["/api/clarify"]
    CO["/api/complaints"]
    GEO["/api/geo<br/>cached, throttled"]
    EV["/api/evidence"]
  end

  subgraph Services["External services"]
    SARVAM[("Sarvam AI")]
    GROQ[("Groq")]
    DB[("Supabase Postgres<br/>Row Level Security")]
    OSM[("Nominatim and Overpass")]
    STORE[("Supabase Storage<br/>private bucket")]
  end

  V -- audio --> ST --> SARVAM
  X --> PR --> GROQ
  R -- answers --> CL --> GROQ
  R -- save, edit, export --> CO --> DB
  M --> GEO --> OSM
  P --> EV --> STORE
```

The transcript returned by `/api/transcribe` is shown to the citizen for editing before anything is processed, and the result of `/api/process` opens the review screen.

**Processing pipeline** (`src/lib/pipeline`): *understand* → *identify* → *extract* → *check missing information* → *prepare* → *ready*. Each stage is reported to the browser only when the server has actually started or finished it; the progress animation is driven by these events, never by timers.

**Storage** is resolved per request (`src/lib/backend.ts`): Supabase when configured, otherwise PostgreSQL or a local file store for Docker and development. The local file store is never used on serverless hosts.

**Configuration-driven domain data**
- Categories, keywords, required details and department types: [`src/lib/taxonomy/categories.ts`](src/lib/taxonomy/categories.ts)
- Verified authority directory: [`src/lib/departments/directory.ts`](src/lib/departments/directory.ts)

### Verified authority directory

Entries were read on each authority's own website (checked 28 November 2026). Anything not verified is left out rather than guessed.

| City | Municipal | Water and sewerage | Electricity | Traffic |
|---|---|---|---|---|
| Bengaluru | Greater Bengaluru Authority · 1533 | BWSSB · 1916 | BESCOM · 1912 | Bengaluru Traffic Police · online form |
| Hyderabad | GHMC · complaint portal | HMWSSB · 155313 | TGSPDCL · website | — |
| Delhi | MCD · 155305 | Delhi Jal Board · 1916 | — | — |

## Security and privacy

- **No account and no personal data.** No name, phone number or email is requested. A visitor becomes an anonymous Supabase user only when they first save or upload; session cookies are httpOnly.
- **Isolation by Row Level Security.** Every table and the photo bucket are restricted to the owner (`auth.uid()`); the server also filters by owner. Visitors without a session get no access.
- **Nothing trusted from the browser.** Identity, ownership, urgency, authority and photo references are re-derived or re-checked on the server. The database refuses any attempt by a visitor to mark a complaint as externally submitted.
- **Private photos.** Type checked by file signature, 5 MB limit, at most four per complaint, stored in a private bucket in the owner's folder and served only to the owner.
- **Location only with consent.** GPS is read only after the citizen asks; coordinates are sent to OpenStreetMap services only to answer that lookup.
- **Voice** is sent to Sarvam AI for transcription only and is not stored by Boloza.
- **Server-side keys.** AI and speech keys are used only on the server and never reach the browser. No Supabase secret key is used anywhere.
- Same-origin checks on state-changing requests, rate limits per visitor and per IP, security headers, parameterised queries and safe error messages.

The ownership rules are covered by automated tests that run the real migrations on Postgres 17 as a non-superuser and attack them from two anonymous users and an unauthenticated client ([`tests/supabase-rls.test.ts`](tests/supabase-rls.test.ts)).

## Local development

**Requirements:** Node.js 20.9 or later.

```bash
git clone https://github.com/s-manjunath2007/boloza.git
cd boloza
npm install
cp .env.example .env.local     # every variable is optional
npm run dev                    # http://localhost:3000
```

With no variables set, Boloza runs in demo mode: keyword rules instead of AI, voice disabled with a clear message, and complaints stored in a local file under `./data`.

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Unit, integration and RLS tests |
| `LIVE=1 npm run test:live` | Optional checks against the real Groq and Sarvam APIs (uses `.env.local`) |
| `npm run lint` | ESLint |
| `npm run typecheck` | TypeScript |
| `npm run db:migrate` | Apply `db/migrations` to `DATABASE_URL` (self-hosted PostgreSQL) |

### Docker

```bash
docker compose up --build
```

Starts the app with a bundled PostgreSQL and applies migrations on start. When the logs show `Ready`, open **http://localhost:3000**. On Windows, Docker Desktop requires WSL 2.

No API keys or `.env` file are needed: without them Boloza runs in a clearly labelled demo mode (typing, rule-based complaints, saving and history). To enable AI writing and voice input, copy `.env.example` to `.env`, add `GROQ_API_KEY` and `SARVAM_API_KEY`, and run the command again.

## Environment variables

Copy [`.env.example`](.env.example) to `.env.local` for development, or set the variables in your hosting provider.

| Variable | Required | Purpose |
|---|---|---|
| `GROQ_API_KEY` | For AI | Complaint understanding. Without it, demo mode is used. |
| `GROQ_MODEL`, `GROQ_FALLBACK_MODELS` | No | Primary model and models tried on rate limits. |
| `SARVAM_API_KEY` | For voice | Speech-to-text. Without it, voice is disabled and typing works. |
| `SARVAM_STT_MODEL`, `SARVAM_STT_MODE` | No | Defaults `saaras:v4` and `codemix`. |
| `NEXT_PUBLIC_SUPABASE_URL` | For production | Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | For production | Supabase publishable key (public by design; protected by RLS). |
| `DATABASE_URL`, `SESSION_SECRET` | Self-hosting | PostgreSQL storage when Supabase is not used. |
| `NOMINATIM_USER_AGENT` | Recommended | Identifies your deployment to OpenStreetMap services. |
| `RATE_LIMIT_PER_MINUTE` | No | Per-visitor limit for processing and transcription. |

Keys are read only on the server. Never commit `.env.local`.

## Supabase setup

1. Create a Supabase project.
2. **Authentication → Sign In / Providers:** enable **anonymous sign-ins**. Enabling CAPTCHA protection for anonymous sign-ins is recommended.
3. **SQL Editor:** run [`supabase/migrations/20261128120000_boloza_init.sql`](supabase/migrations/20261128120000_boloza_init.sql). It creates the tables, privileges and RLS policies, and ends with a verification row (`rls_on = 3`, `policies = 10`, `anon_grants = 0`).
4. **SQL Editor:** run [`supabase/migrations/20261128120100_boloza_storage.sql`](supabase/migrations/20261128120100_boloza_storage.sql). It creates the private `evidence` bucket and three owner-only file policies. On projects where SQL may not modify Supabase's storage tables, it finishes with a warning; create the bucket and policies under **Storage** using the definitions in the file. Until the policies exist, no one can access files.
5. **Project Settings → API Keys:** copy the project URL and publishable key into `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`.

Both migrations are safe to run more than once and never drop data.

## Deployment

### Vercel

1. Import the repository in Vercel. The framework is detected as Next.js; no build or output overrides are needed.
2. Under **Settings → Environment Variables**, add `GROQ_API_KEY`, `SARVAM_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NOMINATIM_USER_AGENT`.
3. Deploy a Preview, test it, then promote to Production.

API routes run on the Node runtime with explicit time limits. Photos are re-encoded in the browser, so uploads stay within Vercel's request size limit. Without Supabase (or PostgreSQL), saving is reported as unavailable rather than written to the read-only serverless filesystem.

### Any container host

Build the included `Dockerfile` (Next.js standalone output, non-root user). Provide `DATABASE_URL` and `SESSION_SECRET`, or the Supabase variables, and serve over HTTPS.

## Project status and limitations

Boloza was built for a hackathon on the theme *public infrastructure and civic services*. The Groq, Sarvam, Supabase and OpenStreetMap integrations have been exercised against the live services during development.

- **No government submission.** Boloza prepares complaints and links to official channels; it does not file them.
- **Authority coverage** is limited to Bengaluru, Hyderabad and Delhi. Other cities are shown as "authority couldn't be verified".
- **Public OpenStreetMap services** can be slow or busy; nearby places may occasionally be unavailable, and the location can always be typed.
- **AI rate limits.** On Groq's developer tier, roughly eight complaints per minute can be processed across the default models.
- **Rate limiting** is per server instance; high-traffic deployments should add platform-level rate limits.
- **Production deployment** is in progress.

## Credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, rendered with [Leaflet](https://leafletjs.com/).
- Speech recognition by [Sarvam AI](https://www.sarvam.ai/); language understanding served by [Groq](https://groq.com/); database, authentication and storage by [Supabase](https://supabase.com/).
- Interface typefaces: Instrument Sans and Noto Sans Kannada, Telugu and Devanagari.

## License

No license has been chosen for this project yet.
