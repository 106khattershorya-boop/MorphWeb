# MorphWeb

**An AI-assisted Chrome extension that turns outdated, cluttered web forms into a clean, modern interface, without touching the website's backend or breaking its behavior.**

MorphWeb reads the form controls on a page, renders them as a redesigned interface inside an isolated Shadow DOM overlay, and maps every interaction back to the original page elements. The original site keeps doing the real work: validation, submission, navigation. Optionally, Gemini improves the layout by grouping fields into clear sections and rewriting unclear labels, using strictly validated structured output.

<!-- Add a demo GIF or screenshots here, for example: ![MorphWeb demo](docs/screenshots/demo.gif) -->

---

## Features

- **Modern overlay on any supported form.** One click on the toolbar icon opens a clean, responsive interface with light and dark themes.
- **Two-way mapping to the original page.** Typing, selecting, ticking and submitting in the overlay update the real elements and fire the events the page expects, so the site's own scripts and server logic run unchanged.
- **AI layout improvement.** "Improve with AI" groups fields into sections, adds a heading and clarifies labels. It never creates, removes or changes the behavior of controls.
- **Graceful fallback.** If the backend is offline, slow or returns invalid data, the basic overlay stays fully usable.
- **Page response mirroring.** After a submit, a short-lived `MutationObserver` collects the text the page changed and shows it in the overlay as "Response from the page".
- **Privacy by design.** Typed values, passwords, checked state and page content are never sent to the AI.
- **No broad permissions.** The extension runs only when the user clicks its icon and uses `activeTab`.

---

## How it works

```mermaid
sequenceDiagram
    participant U as User
    participant C as Content script
    participant O as Overlay (Shadow DOM)
    participant B as Background worker
    participant S as FastAPI backend
    participant G as Gemini

    U->>C: Click toolbar icon
    C->>C: Extract controls into a snapshot and a private registry
    C->>O: Render the basic overlay
    U->>O: Type, select, tick, submit
    O->>C: Look up original element in registry
    C->>C: Update original element and dispatch events
    U->>O: Improve with AI
    O->>B: Field ids, labels, types
    B->>S: POST /layout
    S->>G: Redacted fields and JSON schema
    G-->>S: Heading and sections
    S-->>B: Validated layout
    B-->>O: Layout
    O->>O: Validate again and regroup fields
```

1. **Extract.** The content script scans the page with native DOM APIs and builds a *snapshot*: an anonymous description of each control (id, tag, type, label, required, disabled, read-only, form membership, dropdown options). It also builds a *registry* that maps each id to the live DOM element. The registry never leaves the page.
2. **Render.** The overlay picks the form with the most fillable fields and renders it with React inside a Shadow DOM, so the page's CSS cannot affect the overlay and the overlay's CSS cannot affect the page.
3. **Map back.** Every overlay action goes through the registry. Values are set with the browser's native property setter, followed by bubbling `input` and `change` events, so framework-driven pages register the change. Checkboxes and radios are clicked only when their state differs, so the page's own handlers run. Submit buttons click the original button. Nothing is ever submitted automatically.
4. **Improve (optional).** When the user clicks "Improve with AI", only field ids, labels, tags, types and the required flag are sent to the local backend, which asks Gemini for a layout and validates the answer before returning it.

---

## Privacy and safety

| Concern | How MorphWeb handles it |
|---|---|
| Typed values and passwords | Never included in the snapshot, never logged, never sent to the AI. Password and file fields are never prefilled in the overlay. |
| What the AI receives | Only `id`, `tag`, `type`, `label` and `required` per field. No values, checked state, dropdown options, page title or URL. The backend rejects any extra fields. |
| Label content | The backend redacts email addresses and long digit sequences, limits label length and limits the number of fields. This is best-effort filtering. |
| AI output | The model returns a layout that references known element ids. It cannot return HTML, scripts or new controls. The backend and the extension both check that every id appears exactly once and that no unknown id exists, and text is rendered by React, not injected as markup. |
| Submissions | Always a user action. The AI cannot trigger or alter a submit. |
| Permissions | `activeTab` and `scripting`, plus host access to the local backend only. No access to all sites. |
| API key | Stored only in the backend's `.env` file, never in the extension. |
| Backend exposure | Binds to `127.0.0.1` and sends no CORS headers. |

---

## Tech stack

| Area | Technology |
|---|---|
| Extension | Chrome Extension Manifest V3, TypeScript, Vite with CRXJS |
| Overlay UI | React, plain CSS inside a Shadow DOM |
| DOM analysis | Native DOM APIs, `MutationObserver` |
| Backend | Python, FastAPI, Pydantic |
| AI | Google Gemini API (`google-genai`) with structured JSON output |
| Testing | Vitest, Playwright, pytest |
| Tooling | npm, uv, Git |

---

## Project structure

```text
MorphWeb/
├── extension/
│   ├── manifest.json
│   ├── src/
│   │   ├── background/      # Toolbar click handler and AI request relay
│   │   ├── content/         # DOM extraction (snapshot + registry)
│   │   └── overlay/         # React overlay, actions, layout validation,
│   │                        # form picking, page response observer
│   ├── tests/               # Vitest unit and component tests
│   └── e2e/                 # Playwright end-to-end test
├── backend/
│   ├── main.py              # FastAPI app and POST /layout
│   ├── tests/               # pytest tests (Gemini mocked)
│   └── .env.example
└── demo/
    └── portal.html          # Deliberately outdated demo form
```

---

## Getting started

### Prerequisites

- Google Chrome
- Node.js (LTS) and npm
- Python and [uv](https://docs.astral.sh/uv/)
- A Gemini API key from [Google AI Studio](https://aistudio.google.com/)

### 1. Backend

```powershell
cd backend
copy .env.example .env
```

Edit `backend/.env`:

```text
GEMINI_API_KEY=your_key
GEMINI_MODEL=model_name_from_ai_studio
```

The model is configurable, so switching models needs no code change. Then start the server:

```powershell
uv run uvicorn main:app --host 127.0.0.1 --port 8001
```

### 2. Extension

```powershell
cd extension
npm install
npm run build
```

In Chrome:

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `extension/dist`.

After every rebuild: reload the extension, refresh the page, then click the icon.

### 3. Try it on the demo portal

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Open `http://localhost:8000/demo/portal.html`, click the MorphWeb icon, fill in the form, optionally click **Improve with AI**, and click **Register**. The overlay shows the page's response, and **Show original page** returns you to the untouched page with your values in place.

---

## Testing

```powershell
# Extension unit and component tests
cd extension
npm test

# End-to-end test on the demo portal (AI response mocked)
npm run test:e2e

# Backend tests (Gemini mocked)
cd ../backend
uv run pytest
```

The tests cover extraction and label heuristics, privacy of the snapshot, value and event dispatch, checkbox and radio handling, form selection, layout validation, the page response observer, the overlay's fallback behavior, and the backend's validation, redaction and error handling.

### Tested pages

| Page | Task | Result |
|---|---|---|
| Demo portal (`demo/portal.html`) | Fill name, year and hostel, then submit | Works, including with AI layout |
| Amazon.in search | Choose the Books department, search "Python", click Go | Works; Amazon runs its own search |

Results on third-party sites depend on their current markup and can change.

---

## Known limitations

- Forms inside **iframes** and **Shadow DOM** web components are not detected.
- Custom widgets built from non-native elements (`div role="button"`, rich dropdowns, `contenteditable`) are not supported.
- The overlay shows **one form at a time**, the one with the most fillable fields.
- File inputs are not supported.
- Elements hidden only through CSS may still be listed.
- Controls added after the icon click (modals, conditional fields) are not picked up until the overlay is reopened.
- The page response box is heuristic. On pages that update constantly, it may include unrelated text.
- AI layout needs the local backend and a Gemini key. Without them, the basic overlay is used.
- Label redaction is best-effort and cannot guarantee that no personal text appears in a label.

---

## Design decisions

- **Registry stays in the page.** Live DOM references cannot be serialized or trusted outside the page. The AI sees anonymous ids only.
- **Native setter plus events.** Frameworks such as React track input values internally. Setting `element.value` directly can bypass that tracking, so MorphWeb uses the prototype's native setter and dispatches real events.
- **Shadow DOM for isolation.** Legacy pages ship aggressive global CSS. Shadow DOM keeps the overlay's styles intact and prevents leaking into the host page.
- **AI constrained to layout.** The model reorders and relabels. It cannot invent controls or change what a button does, which keeps behavior trustworthy.
- **Validate twice.** The backend and the extension both validate the layout, so a bad model response cannot break the page.
- **Fallback first.** The basic overlay works without AI, so the AI is an enhancement and not a dependency.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Overlay does not open or shows old behavior | Reload the extension in `chrome://extensions`, refresh the page, then click the icon |
| "Layout service returned 502" | Check the backend terminal. Usually the API key or `GEMINI_MODEL` is wrong; restart the backend after editing `.env` |
| "Layout request timed out" | The model took too long. Try a lighter model in `.env` and retry |
| Nothing visible after Register | Check the "Response from the page" box, or click **Show original page** |
| Extension does not run on a page | Extensions cannot run on `chrome://` pages or the Chrome Web Store |