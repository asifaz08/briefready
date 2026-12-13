# BriefReady

AI client-requirement analyser: paste a client request, get evidence-backed Confirmed / Unclear / Missing requirements, vague-term detection, clarification questions, an editable brief and PDF export (browser print).

**Stack:** HTML/CSS/vanilla JS, Node serverless function (`api/brief.js`), Vercel, Google Gemini API.

## Structure
```
index.html styles.css app.js   frontend
api/brief.js                   serverless endpoint
lib/logic.js                   validation, evidence safeguards, vague-term lexicon, prompt
test/logic.test.js             node:test suite
vercel.json package.json
```

## Run locally
1. `npm i -g vercel`, then in this folder create `.env.local`:
```
GEMINI_API_KEY=your_key
GEMINI_MODEL=<model id from Google's docs>
```
2. `vercel dev` and open the printed URL.

**Verifying GEMINI_MODEL:** never guess it. Open https://ai.google.dev/gemini-api/docs/models or call the Models API (`GET https://generativelanguage.googleapis.com/v1beta/models` with header `x-goog-api-key`) and copy a `name` (without the `models/` prefix) that lists `generateContent` in `supportedGenerationMethods`.

## Deploy
Push to Git, import in Vercel, add `GEMINI_API_KEY` and `GEMINI_MODEL` under Project → Settings → Environment Variables, deploy. The key is only read server-side.

## API: `POST /api/brief`
Request: `{ "title"?: string, "client"?: string, "request": string (30–8000 chars) }`

Response 200:
```
{ "meta": { "model": string, "analyzedAt": ISO string },
  "analysis": {
    "briefTitle": string, "executiveSummary": string,
    "requirements": [{ "id": "R1", "title": string, "classification": "Confirmed|Unclear|Missing",
                       "quote": string (verbatim from request, "" if none), "explanation": string, "evidenceVerified": boolean,
                       "support": "direct|partial|none", "origin": "client-statement|client-mention|ai-identified" }],
    "ambiguities": [{ "phrase": string, "reason": string, "missingDetail": string, "question": string }],
    "missingEssentials": [{ "title": string, "why": string, "question": string }],
    "aiSuggestions": [{ "title", "rationale", "origin": "ai-suggestion" }],  // additive, NOT client requirements
    "localVagueHints": [string]   // additive
  } }
```
Errors (never include provider details): `{ "error": string }` with 400 (invalid input), 405, 429, 500 (not configured), 422 (blocked by safety), 502 (AI error/empty/invalid output), 504 (timeout, 25 s server / 29 s client, Vercel max 30 s). One model call per request, no retries.

## Architecture
`app.js` (UI, localStorage) → `lib/brief.js` (shared, tested: migration, clarification workflow, PDF document HTML) → `POST /api/brief` → `lib/logic.js` (validation, evidence checks, prompt) → one bounded Gemini call. Timeouts: backend 25 s (<27 s cap) < frontend 29 s < Vercel 30 s. `GEMINI_MODEL` may include an optional `models/` prefix; it is normalised, never double-prefixed.

## Clarification workflow
Original request and analysis are never modified. Edits (summary, descriptions, missing info, final notes) and answers are stored separately. Answers are *not* confirmed by default; only an explicit "Client-confirmed" action (with a confirmation dialog) changes that. The PDF labels every item: Client statement / Client mention / Clarification (confirmed or not) / AI suggestion.

## Evidence verification & limits
Confirmed requires: (1) a quote located verbatim in the original request (returned as the exact original text), (2) the model asserting `support: "direct"` with a reason, and (3) a lexical guard that can only downgrade. Keyword overlap is never proof. Partial/unknown support → Unclear. AI recommendations live only in `aiSuggestions`. This is a safeguard, not a guarantee: the support judgement comes from the same model that may be wrong. Review before relying on it.

A requirement stays **Confirmed** only if its quote appears verbatim in the request and shares a meaningful word with the requirement title; otherwise it is downgraded to Unclear. Ambiguity phrases not present in the request are dropped. This is a *string-level safeguard*, not semantic proof: a real quote can still be paired with a wrongly-interpreted requirement. Humans must review.

## Tests
`npm test` (Node 18+). 22 automated tests: input validation, schema, evidence (valid/unrelated/partial/unsupported/overlap-only), Missing vs Unclear, AI-suggestion separation, vague terms, prompt contents, model normalisation, rate limit, blocked/empty/malformed AI output, timeout, key non-leakage, storage recovery, repeat-submit guard, clarification workflow, PDF document contents, timeout ordering.
**Manual only:** live Gemini calls, real browser UI (editing, dialogs, responsive layouts), the actual print-to-PDF dialog and page breaks.

## Round 2 → Round 3
New design and nav; server-side Gemini via serverless function; stricter evidence gate (support judgement, exact quote preservation); separate AI suggestions; clarification workflow with explicit confirmation; editable missing info and final brief; labelled, paged PDF; robust API error handling; automated tests.

## Known limitations
localStorage only (no sync); PDF via browser print; English-centric vague-term lexicon; no auth/rate limiting beyond Vercel defaults.

## Roadmap
Semantic evidence check pass, cloud sync, DOCX export, multilingual lexicon, frontend tests.
