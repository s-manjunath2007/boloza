# Boloza

**Report public infrastructure problems in your own language.**

Boloza is a voice-first, multilingual civic reporting app for India. A citizen describes a problem — a pothole, an open manhole, uncollected garbage, an exposed wire — by speaking or typing in **Kannada, Telugu, Hindi or English** (code-mixed speech included). Boloza works out what the problem is, pulls out only the details the citizen actually mentioned, asks one short question when something important is missing, and prepares a structured complaint to review, edit, save, download or share. Location can come from GPS (on request), a point chosen on an OpenStreetMap map, or typed text.

> Boloza is an independent tool. It does **not** submit complaints to any government system and is not affiliated with or endorsed by any government body. It points citizens to the official channel of a verified authority.

---

## Quick start

### Local development

Requires Node.js 20.9+ (tested on Node 24).

```bash
npm install
cp .env.example .env.local   # fill in what you have — every variable is optional
npm run dev                  # http://localhost:3000
```

### Docker

```bash
docker compose up --build
```

Starts the app with a bundled PostgreSQL, runs migrations, and works without API keys (demo mode). Add keys in `.env` to enable AI and voice. On Windows, Docker Desktop needs WSL 2 (`wsl --install` in an administrator terminal, then restart).

### Checks

```bash
npm test                              # unit + integration tests (mocked providers)
LIVE=1 npx vitest run tests/live.test.ts   # real Groq + Sarvam calls using .env.local
npm run typecheck
npm run build
```

---

## Integrations

| Service | Used for | Variables | Without it |
|---|---|---|---|
| **Groq** | Complaint understanding: category, details, title, description, English translation | `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_FALLBACK_MODELS` | Transparent keyword rules (demo mode, always labelled) |
| **Sarvam AI** | Speech-to-text, auto language detection, code-mixed speech | `SARVAM_API_KEY`, `SARVAM_STT_MODEL`, `SARVAM_STT_MODE` | Voice disabled with a clear message; typing works |
| **Supabase** | Anonymous visitor identity, complaints, activity history, private photo storage (RLS) | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Docker Postgres or local file store (not on Vercel) |
| **OpenStreetMap** | Map tiles (Leaflet), address search + reverse geocoding (Nominatim), nearby mapped places (Overpass) | none (optional `NOMINATIM_USER_AGENT`) | Location can still be typed or taken from GPS |

### Groq
- `POST https://api.groq.com/openai/v1/chat/completions`, default `openai/gpt-oss-20b` with strict JSON-schema output and `reasoning_effort: "low"`.
- Two calls per complaint (classify, then category-aware extraction). Each response is validated with Zod; malformed output is retried once, then rejected.
- On a 429 the next model in `GROQ_FALLBACK_MODELS` is tried — each Groq model has its own per-minute token budget (8,000 TPM on the developer tier, about 900 tokens per call).

### Sarvam AI
- `POST https://api.sarvam.ai/speech-to-text`, header `api-subscription-key`, model `saaras:v4`, `language_code` = `unknown` for auto-detect or `kn-IN` / `te-IN` / `hi-IN` / `en-IN`, `mode=codemix`.
- The browser records with MediaRecorder only after the citizen taps the mic; the waveform is drawn from live microphone RMS. Recordings stop at 30 s (REST endpoint limit). The transcript is shown for editing before anything is processed.

### OpenStreetMap
- Tiles load directly from `tile.openstreetmap.org` in the browser, with the required attribution on the map.
- Nominatim and Overpass are called **only from the server** (`/api/geo`) so usage policies are enforced in one place: identifying User-Agent, ≤1 Nominatim request/second per instance, 24 h in-memory cache, explicit search on submit (no autocomplete), India-only search.
- Overpass returns only real, named, mapped features near the chosen point; nothing is inferred. Several public instances are tried in turn; if all are busy, the UI says so and the citizen can type a landmark.
- Leaflet is downloaded only when the citizen opens the map.

---

## How it works

```
Browser                                   Server (Next.js route handlers, Node runtime)
───────                                   ───────────────────────────────────────────────
Voice ──MediaRecorder──▶ /api/transcribe ─▶ SpeechToTextProvider (Sarvam)
Text  ─────────────────▶ /api/process ────▶ Pipeline ──▶ ExtractionProvider (Groq │ rules)
                         (NDJSON stream of real stage events)
Answer ────────────────▶ /api/clarify ────▶ Pipeline (check → prepare)
Map / search ──────────▶ /api/geo ────────▶ Nominatim / Overpass (cached, throttled)
Photos ─re-encoded─────▶ /api/evidence ───▶ Store
Save / edit / export ──▶ /api/complaints ─▶ Store  (Supabase │ Postgres │ file)
```

The animated stage list is driven by server events: a stage is shown as done only after the server finished it.

### Honesty rules built into the code
- Unknown values stay `null`. Every fact records its source: *stated* (description), *answered* (clarification, verbatim), *edited* (typed), *gps*, or *map* (chosen on the OSM picker).
- Place names from the AI are kept only if they are short and appear in what the citizen said (`isGrounded`) — a whole sentence returned as a "location" is rejected.
- AI text (title, description, translation) is labelled **Generated**.
- **Urgency is never decided by AI**: fixed weights over hazard signals, recomputed on the server on every save and edit.
- Only `exported` can be set by the client; `submitted_externally` requires a real integration (none exists).

### Civic categories
Roads & potholes · Footpaths · Garbage · Drainage & sewage · Water supply & leakage · Streetlights · Traffic signals & road safety · Manholes & open drains · Electrical infrastructure & exposed wires · Public toilets · Parks & playgrounds · Public buildings · Accessibility · Other — all configured in `src/lib/taxonomy/categories.ts`.

### Verified authority directory (`src/lib/departments/directory.ts`)
Suggested only when the category and a city named by the citizen match an entry read on the authority's own website (checked 2026-11-28):

| City | Municipal | Water & sewerage | Electricity | Traffic |
|---|---|---|---|---|
| Bengaluru | Greater Bengaluru Authority — 1533, Sahaaya 2.0 | BWSSB — 1916 | BESCOM — 1912 | Bengaluru Traffic Police — online complaint form |
| Hyderabad | GHMC — IGS complaint portal | HMWSSB — 155313 | TGSPDCL (website) | not verified |
| Delhi | MCD — 155305 | Delhi Jal Board — 1916 | not mapped (several distribution companies by area) | not verified |

Anything not verified is shown as "authority couldn't be verified" rather than guessed.

---

## Privacy & security
- **No account, name, phone or email.** With Supabase, each visitor becomes an *anonymous* Supabase user only when they first save or upload; session cookies are httpOnly because all Supabase access happens on the server. Without Supabase, a random HMAC-signed guest cookie is used.
- **Isolation:** Supabase Row Level Security restricts every table and the storage bucket to `auth.uid()`; the server also filters by owner. In Postgres/file mode every query is scoped by the guest id.
- **Never trusted from the browser:** identity, ownership, urgency, department, evidence ids (re-checked against the owner on every save/process).
- **GPS only on request**; coordinates are sent to Nominatim/Overpass only to answer that lookup and are not logged.
- **Photos:** re-encoded in the browser (removes EXIF/GPS), magic-byte type check, ≤5 MB, ≤4 per complaint, ≤60 per visitor, private bucket, served only to the owner with `Content-Security-Policy: default-src 'none'`.
- **Voice** is sent to Sarvam for transcription only and not stored by Boloza.
- Same-origin check on state-changing routes, rate limits per visitor and per IP, security headers, parameterised SQL, safe error messages, no secrets or user content in logs.
- Rate limits are in-memory per instance; for heavy traffic add Vercel Firewall rate-limit rules.

---

## Supabase setup
1. Create a project at supabase.com.
2. **Authentication → Sign In / Providers → Allow anonymous sign-ins: ON.** (Recommended: enable CAPTCHA protection for anonymous sign-ins under Auth → Attack Protection.)
3. **SQL Editor → New query →** paste all of `supabase/migrations/20261128120000_boloza_init.sql` → Run. It creates the tables, privileges and RLS policies, and ends with a verification row (expected: three table names, `rls_on = 3`, `policies = 10`, `anon_grants = 0`).
4. **New query →** paste all of `supabase/migrations/20261128120100_boloza_storage.sql` → Run. It creates the private `evidence` bucket and the per-visitor file policies (expected: `bucket_exists = true`, `bucket_public = false`, `storage_policies = 3`). On projects where the SQL Editor role may not change Supabase's storage tables, it finishes with a warning instead; create the bucket and/or the three policies in **Storage** using the definitions in the file. Until the policies exist, nobody can access files (fails closed).
5. **Project Settings → API Keys:** copy the Project URL and the publishable key into `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. No secret key is needed.

## Vercel deployment
1. Push the repository to GitHub and import it in Vercel (framework: Next.js, build `next build`, no output override).
2. In Project → Settings → Environment Variables (Production and Preview) set: `GROQ_API_KEY`, `SARVAM_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, optionally `GROQ_MODEL`, `GROQ_FALLBACK_MODELS`, `SARVAM_STT_MODE`, `NOMINATIM_USER_AGENT`.
3. Deploy a Preview, test it, then promote to Production.

Notes: API routes run on the Node runtime with `maxDuration` 30–60 s. Uploads stay under Vercel's 4.5 MB request limit because photos are re-encoded in the browser. The local file store is disabled on Vercel — without Supabase (or `DATABASE_URL` + `SESSION_SECRET`) saving shows "not available" instead of losing data.

## Docker / self-hosting
`docker compose up --build` uses the bundled Postgres (`db/migrations`, applied on start by `scripts/migrate.mjs`). For any Postgres host set `DATABASE_URL` and `SESSION_SECRET`; `sslmode=disable|require|verify-full` in the URL is honoured.

---

## Project structure
```
src/app/              pages: / (report), /complaints, /complaints/[id], /how-it-works, /settings; API routes in /api
src/components/       report flow, voice recorder, map picker, review, list, chrome
src/lib/backend.ts    resolves visitor identity + storage (Supabase │ Postgres │ file)
src/lib/pipeline/     pipeline, urgency + missing-field rules, stage types
src/lib/providers/    Groq, Sarvam, rule-based engine, HTTP plumbing
src/lib/geo/          Nominatim + Overpass client (server only)
src/lib/store/        Supabase, Postgres and file stores behind one interface
src/lib/taxonomy/     categories, hazard keywords
src/lib/departments/  verified authority directory
supabase/migrations/  Supabase schema + RLS (init) and private storage (storage), applied in order
db/migrations/        generic Postgres schema (Docker)
public/brand/         official logo variants (extracted from the supplied artwork, unaltered)
tests/                Vitest suites (live provider suite opt-in)
```

## Demo script (about 3 minutes)
1. **Problem** (20 s): reporting a broken streetlight or open manhole means finding the right department, the right form, and writing in English. Boloza lets people just speak.
2. **Voice in Kannada** (40 s): tap the mic, say *"ಜಯನಗರ 4ನೇ ಬ್ಲಾಕ್ ನಲ್ಲಿ ಶಾಲೆ ಎದುರು ಮ್ಯಾನ್‌ಹೋಲ್ ಮುಚ್ಚಳ ಇಲ್ಲ, ಒಂದು ವಾರದಿಂದ ಹೀಗೆ ಇದೆ"*. Point out the live waveform and the editable transcript.
3. **Processing** (30 s): the stages tick as the server finishes each step. Result: Manholes → open manhole, location and landmark from the citizen's words, urgency **Critical** (by safety rules, not AI), English translation, **BWSSB · 1916** from the verified directory.
4. **Map** (30 s): open the map, search an area, drag the pin; the address comes from OpenStreetMap and nearby mapped places can be picked as a landmark.
5. **Clarification** (20 s): type "garbage not collected for a week" with no place — Boloza asks *"Which area or street is this in?"* in the citizen's language.
6. **Save & export** (20 s): save, open My complaints, download the text. Note "Saved in Boloza — not a government submission".
7. **Trust** (20 s): no account, anonymous identity, private photos with GPS metadata stripped, nothing invented.

## Known limitations
- Boloza doesn't submit to government systems (no public APIs were verified).
- The authority directory covers Bengaluru, Hyderabad and Delhi; other cities show "couldn't be verified".
- Public Overpass servers are sometimes slow or busy; nearby places may be unavailable for a moment.
- Groq's developer tier allows roughly 8 complaints per minute across the two default models.
- Docker Compose was not run end-to-end on the development machine (WSL unavailable); the production server and Postgres store were verified separately.

## License
Add a license before publishing.
