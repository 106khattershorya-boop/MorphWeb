# MorphWeb roadmap

Each milestone must be demoable before the next starts.

1. Extract: click icon, log a JSON snapshot of the page's controls.
2. Overlay: Shadow DOM + React renders a form from the snapshot (no AI). Close button restores the original.
3. Action mapping: overlay inputs update and submit the original elements.
4. AI: FastAPI + Gemini turns the snapshot into a validated UI schema.
5. Reliability: fallback on bad output, MutationObserver, Playwright tests on sample legacy pages.
6. Ship: Docker + Render, rate limiting, README, demo video, measured results.

Not now: PostgreSQL, auth, accounts, payments, vector DB, agent frameworks.

## Rules
- The Gemini key lives only on the backend.
- Never send typed values, passwords or hidden fields.
- The model returns a schema that references known element ids, never HTML or JS.
- Submitting is always a user action.
