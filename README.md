# G3Q AI Bridge (v1.1.0)

Fast, production-grade Chrome / Edge **Manifest V3** extension that bridges `quiz.g3q.ai` practice quizzes with AI web tabs — supporting **English, Gujarati, and Hindi** across all 5 question types (**Multiple choice**, **True/False**, **Fill in the blank**, **Match**, and **Reorder**).

> **This single `README.md` is the complete handbook** for both **human developers** and **AI coding agents**. Everything you need to understand the architecture, rules, file responsibilities, edge cases, testing commands, and safe extension workflow is right here.

---

## 1. Quick Start (Users)

[Download the latest extension ZIP](https://github.com/jadavdhiraj020/g3q-ai-bridge/releases/latest/download/g3q-ai-bridge.zip) · [All releases](https://github.com/jadavdhiraj020/g3q-ai-bridge/releases) · [English guide](G3Q-Guide-English.md) · [ગુજરાતી ગાઇડ](G3Q-Guide-Gujarati.md)

Extract **g3q-ai-bridge.zip** and keep the folder containing `manifest.json`. Each push to `main` builds a release. Other branches with this workflow publish pre-releases so experimental changes stay separate from the latest download. To rebuild manually, use **Actions → Release extension ZIP → Run workflow**.

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select the extracted extension folder.
3. Click the **G3Q AI Bridge** toolbar icon:
   - **Pick AI:** `Google AI Mode (Fast)` (`google.com` & `google.co.in`), `ChatGPT` (default, `chatgpt.com`), `DeepSeek`, `Claude`, `Gemini`, `Perplexity`, `Custom AI URL…` (e.g. `https://grok.com`, `https://chat.qwen.ai`, `http://localhost:3000`), or `Clipboard / AI Sidebar`.
   - Grant access if prompted. For a custom site, enter its URL and click **Save & Connect**. Use **Open** to sign in first if needed.
   - Choose **After filling** before starting. The default is **Submit and go to next**. Use **Review before submitting** for manual review or **Submit and wait** to advance yourself.
   - For **Clipboard / AI Sidebar**, click **Copy Prompt**, paste into your AI, copy its answer, then click **Fill Answer** on the quiz.
   - For AI tabs, click **Start** or press **Alt+Z** before opening a quiz or while a question is visible. Leave Auto on while waiting for the quiz. Start also reconnects an open quiz if its script is missing after an extension update. Auto reuses a compatible tab or opens a background tab beside the quiz when its location is known. If you pinned a tab and it disappears, choose another in the popup. Keep Chrome's debugging banner open so clicks and drags work.
   - **Stop** cancels pending work. Auto retries temporary failures and asks for clarification on conflicting English option labels. If the AI page reloads, Auto looks for the matching request ID and waits for a stable reply. Check the quiz and AI chat first if delivery or submission is uncertain. Pause before leaving the quiz if you want Auto off for the next one.
4. **Updating:** Click **Reload** (`↻`) on `chrome://extensions`, then check the quiz panel. If Auto is off, press **Start**. Refresh a disconnected tab only if reconnection fails.

### Choose speed or a second opinion

When a second AI is selected, choose **Verify** (default) or **Fast** in the popup. Both providers receive the question together. After the first complete, usable reply, Verify waits up to 6.5 seconds for the other provider. Fast allows 0.35 seconds and may miss a correction. Both modes compare replies if both arrive in time. Changes apply from the next question. Expand the quiz widget to see the answer and its source.

### When two AI answers disagree

Auto asks the primary AI to recheck both answers. If the recheck confirms either answer, your normal submit settings apply. If it gives a third answer or the recheck fails without a usable reply, Auto leaves the suggested answer on the quiz for review. Check it and submit manually. A cancelled or unverified send can stop Auto before filling.

### Saved practice answers

With Auto-submit and Auto-next on, Auto can reuse a quiz-confirmed answer on another regular practice tab. The question, type, and answer choices must match. Auto looks up labels again if choices move. It skips cards with detected media or duplicate labels. A correction without a confirmed successful submission stays in its original tab.

Up to 150 confirmed practice questions and answers are kept in Chrome session storage. Auto stops using each entry after six hours. Closing the browser clears the session. Incognito tabs do not share these answers. If grading is slow, Auto waits and leaves an uncertain submission for you to review.

### Controls & Shortcuts
| Control | Purpose |
| --- | --- |
| **On-screen HUD** | View progress, timing, answer source and score. During automatic clicks the panel shrinks to a non-interactive strip. Press Alt+X or use Stop in the popup to pause. Use **Copy Prompt** and **Fill Answer** in Clipboard mode. |
| **Live Total** | The second clock shows seconds across questions. ≈ marks an estimate from observed timers or the time from detection to Submit. Grading and waiting for Next are excluded after Submit. Reloading or starting mid-quiz may omit earlier questions. A readable Total Time on the results page replaces the estimate. |
| **Last question** | In Auto mode, the extension fills the last answer immediately and waits until Live Total reaches 60 seconds before submitting. This needs a visible final counter such as 10/10 or 15/15. Earlier questions, clipboard and review mode are unchanged. Press Alt+X to stop. If the clock stalls, review manually. An estimated total can differ from the final site time. |
| **After filling** | Choose review, submit only, or submit and advance. Stop Auto before changing this setting. |
| **Copy new prompts when Auto is off** | Allow a new quiz question to replace the clipboard contents. |
| **Alt+Z / Alt+X / Alt+C** | Start, stop, or restart Auto. |

> **Note:** Browser security blocks extensions from reading *another* extension's side panel. For hands-free Auto mode, keep the AI open in a regular browser tab (side-by-side windows work great). Use **Clipboard / AI Sidebar** for sidebars.

---

## 2. Architecture & Data Flow

```text
quiz-content.js (quiz.g3q.ai DOM + Shadow HUD)
        │  NEW_QUESTION (extracted prompt, options, rows, items, signature)
        ▼
background.js (MV3 Service Worker — orchestrator + chrome.debugger CDP clicks/drags)
        │  ASK_AI / ASK_CHATGPT  (+ WAIT_*_ANSWER if real Enter key needed)
        ▼
ai-content.js (Google AI Mode / DeepSeek / Claude / Gemini / Perplexity / Custom)
  OR chatgpt-content.js (ChatGPT 2026 DOM)
        │  raw answer text (code block preferred, cleaned prose fallback)
        ▼
shared/parser.js (strict code-fence, citation, Indic, negation & two-pass matcher)
        │  parsed action: pick | fill | match | order
        ▼
background.js (trusted CDP mouse/drag events + post-action verification + Next)
```

### Repository Map

| Path | Responsibility |
| --- | --- |
| `manifest.json` | MV3 manifest (`v1.1.0`), built-in host permissions (`quiz.g3q.ai`, `chatgpt.com`, `google.com`, `google.co.in`), `optional_host_permissions` (`https://*/*`, `http://*/*`), keyboard commands |
| `background.js` | Service worker orchestration, tab discovery & pinning (`selectedTabs`, `MISSING_TAB`), `hostPermCache`, persistent `chrome.debugger` attachment across Q1→Q15, `execInTab` quiz DOM helpers, trusted CDP click/drag/enter, retry loop, status broadcasting |
| `quiz-content.js` | Extracts EN/GU/HI questions from `[data-quiz-question-card]`, handles 2-col CSS Grid Match & Reorder badge stripping, deduplicates by question counter + signature, detects result pages, renders collapsible Shadow DOM HUD, safe teardown on extension reload |
| `ai-content.js` | Universal AI tab adapter (`google-ai`, `deepseek`, `claude`, `gemini`, `perplexity`, `generic`), composer wait (`MutationObserver` wake), smart Send/Stop detection, CAPTCHA `/sorry/` abort, thinking/citation/noise stripping, same-thread follow-up guards, fast stability windows |
| `chatgpt-content.js` | Dedicated ChatGPT adapter (`chatgpt.com`), 2026 sibling `<h4>` DOM support, canvas/artifact/reasoning exclusions, `data-talvt-turn-state="complete"` instant wake, fast stability checks |
| `shared/parser.js` | Loaded in quiz content script and via `importScripts` in `background.js` (also works in Node `vm` with `{ self: {} }` or `{ window: {} }`). Builds concise prompts, strips fences/citations/URLs/sources/superscripts, preserves negations (`non`, `without`, Gujarati/Hindi) & symbols (`:`, `°`, `-5`, commas), two-pass exact-then-fuzzy matching |
| `shared/providers.js` | Provider registry (`G3QProviders`), safe URL normalization (rejects `javascript:`, `ftp:`, `data:`, embedded creds, MV3-unsupported IPv6 `[::1]`, `0.0.0.0`), match patterns, and tab scoring (`udm=50` AI Mode = 80–100, Images/Shopping/Login/Share/`/sorry/` = 0) |
| `popup.html` / `popup.js` | Compact popup (`Pick AI → Start`), synchronous `chrome.permissions.request()` inside user gestures, Custom AI URL presets & validation, live status card mirroring the HUD, `After filling` selector |
| `tests/` | Node and Playwright verification suites plus the `tests/_playwright.cjs` loader |

---

## 3. Critical Rules for Developers & AI Agents

Follow these invariants on every change so you never break live accuracy or safety:

1. **Zero anti-bot tampering:** Never touch `navigator.webdriver`, `event.isTrusted`, `Object.defineProperty`, or `Proxy`. Always use real `chrome.debugger` input events on `quiz.g3q.ai`.
2. **Zero unsafe code / network exfiltration:** No `eval`, `new Function`, `document.write`, `fetch`, `XMLHttpRequest`, `WebSocket`, analytics, or external scripts. Keep all DOM rendering via `textContent` / static templates.
3. **Preserve MV3 user-gesture permissions:** In `popup.js`, always call `chrome.permissions.request()` **synchronously** inside click/change handlers before async `sendMessage` round-trips, and always check `saveOk` before marking Custom URL saved or opening tabs.
4. **Never return stale or partial AI answers:**
   - Do not weaken `beforeLastText` or `isTurnStillStreaming()` checks.
   - Keep `userAdvanced` genuine (never re-read Q1 when Q2 remounts or expands a carousel).
   - Throw **non-retryable** errors on `/sorry/` CAPTCHA or hard quota limits.
   - Remember Google AI Mode (`udm=50`) remounts the composer after Q1 — always wait via `waitForComposer()` instead of assuming synchronous presence.
5. **Never silently pick the wrong option or row:**
   - Keep Match Tier 3 positional fallback strictly gated to `sortedDrops.length === totalRows`.
   - Keep `stripQuotesAndStyle` protecting `__init__`, `- 5`, combining marks (`\p{M}`), decimal vs comma signatures (`numSepSig`), digit signatures (`digitSig`), and `:` / `°` operators.
   - When adding a new provider or selector, make sure code-block quiz answers (e.g. `.answer-thinking-quiz`, `JSON`, `SQL`, `Copy`, `Download`) are not accidentally stripped as UI chrome.
6. **Keep popup selectors compatible:** `#provider` determines the mode. `#afterFill` updates `autoSubmit` and `autoNext` together.
7. **Always keep `shared/parser.js` Node-VM compatible:** Wrap in `(function (root) { ... })(typeof self !== 'undefined' ? self : window);` with zero browser-only globals during module load.
8. **Always keep `quiz-content.js` reload-safe:** Guard async callbacks (`storage.local.get`, `writeClipboard`, `sendResponse`, `ensureWidget`, `updateStatus`, `checkForNewQuestion`) with `if (tornDown) return;`.
9. **Check `background.js` debugger lifecycle:** Keep the quiz tab debugger attached while Auto stays enabled across Q1→Q15 (big speed win), and always detach on `SET_ENABLED: false`, `QUIZ_RESULT_PAGE`, leaving the quiz URL, discard, tab close, or fatal error.
10. **Verify after every edit:** Run syntax checks + all relevant unit/E2E tests before reporting completion.

---

## 4. Running the Tests

The test suites live in `tests/`.

### Syntax & Manifest Check (No Dependencies)
```bash
for f in background.js quiz-content.js ai-content.js chatgpt-content.js popup.js shared/parser.js shared/providers.js; do
  node --check "$f" || exit 1
done
node -e "JSON.parse(require('fs').readFileSync('manifest.json','utf8')); console.log('manifest OK')"
```

### Unit Suites (Node.js Only)
```bash
node tests/stress-test-parser.cjs      # 104 parser & prompt stress tests
node tests/streaming-final-answer-test.cjs # wait for streaming answers to finish
node tests/r3-repro-verify.cjs         # 15 edge-case regressions (Indic, bold, arrows, versions)
node tests/live-parser-bugs-test.cjs   # 28 simulated AI noise/citation/URL/reorder cases
node tests/multiple-answer-safety-test.cjs # conflicting blocks and search-only replies
node tests/negation-accuracy-test.cjs  # ambiguous double negatives
node tests/parser-speed-safety-test.cjs # Match table and duplicate-option checks
node tests/pipeline-metrics-test.cjs  # benchmark summary calculations
node tests/prompt-literal-accuracy-test.cjs # preserve literal answer text in prompts
node tests/auto-order-fill-test.cjs   # wrapped indices, reverse direction and compact blank labels
node tests/prime-failure-test.cjs      # unrecoverable AI priming errors
node tests/provider-selection-test.cjs  # provider tab scoring
node tests/worker-reload-test.cjs      # queued messages and Enter fallback
node tests/provider-send-race-test.cjs # edited prompts, changed chats and cancellation
node tests/provider-conversation-test.cjs # conversation changes while waiting
node tests/provider-incomplete-fence-test.cjs # wait for incomplete text code blocks
node tests/provider-multiple-blocks-test.cjs # preserve blocks for conflict checks
node tests/google-observed-responses-test.cjs # parse observed Google response text
node tests/submit-safety-test.cjs      # changed questions and slow submission responses
node tests/submission-persistence-test.cjs # persist the guard before Submit
node tests/cancellation-safety-test.cjs # input cancellation and uncertain submissions
node tests/enter-draft-safety-test.cjs # AI draft and send confirmation checks
node tests/transport-safety-test.cjs   # ambiguous AI request delivery
node tests/delay-cancellation-test.cjs # prompt cancellation during submit delay
node tests/quiz-text-read-test.cjs    # quiz text extraction
```

### Real-Browser E2E Suites (Requires Playwright Chromium)
Install Playwright once if not already available:
```bash
npm install --no-save playwright-core
npx playwright-core install chromium
```
`PLAYWRIGHT_CORE` can point to an existing installation. Set `CHROME_PATH` to select a Chromium executable and `HEADLESS=1` for machines without a display. On Linux with system Chromium, use `export CHROME_PATH=/usr/bin/chromium HEADLESS=1`.

These controlled browser checks work without installing an unpacked extension. They use routed pages and simulated extension APIs. The bridge check uses real Chromium input through the DevTools protocol.

```bash
node tests/browser-bridge-test.cjs     # ChatGPT auto-open and 10 questions across all five types
node tests/placement-rerender-test.cjs # moved blanks and submission rollback
node tests/google-followup-speed-test.cjs # repeated answers and confirmed Enter
node tests/browser-bridge-test.cjs --late-quiz  # start with no quiz tab
node tests/browser-bridge-test.cjs --reconnect  # existing quiz with a missing script
node tests/browser-bridge-test.cjs --split  # narrow Match, Fill, Submit and Next
node tests/quiz-total-test.cjs          # Live Total, grading pauses, reset and final website time
node tests/browser-bridge-test.cjs --clipboard  # HUD Copy and Fill, writes the test clipboard
node tests/browser-providers-test.cjs  # six other AI adapters
node tests/provider-multiple-blocks-browser-test.cjs # multiple blocks in Google and ChatGPT mock pages
node tests/quiz-identity-test.cjs      # reused counter with changed choices
node tests/match-placement-verification-test.cjs # detect a mismatched visible Match slot
node tests/blank-placement-verification-test.cjs # detect a mismatched identifiable blank
node tests/popup-automation-test.cjs   # submission settings and pause
node tests/popup-provider-pending-test.cjs
node tests/r2-hardening-checks.cjs
node tests/r3-multi-ai-checks.cjs      # 20 provider URL + real-DOM AI adapter checks
```

The following suites require a Chromium build and profile that allow unpacked Manifest V3 extensions. A service worker startup timeout may indicate that the extension could not load.

```bash
node tests/q15-live-stress-test.cjs    # 15-Q continuous Google AI Mode (900ms Q2 remount, noise, retries)
node tests/multi-ai-e2e-test.cjs       # 16 checks: Google AI Mode, DeepSeek, Claude, Gemini, Perplexity, Custom
node tests/sim-e2e-test.cjs            # 10-Q full quiz simulation (MCQ, TF, Fill, Match, Reorder)
node tests/regression-e2e-test.cjs     # 6-Q regression (2-col Match, 3-blank Indian numbers, 10-item Reorder, GU, Pause, HUD Retry)
node tests/reorder-edge-test.cjs       # 4 variable-height drag edge tests
node tests/clip-mode-test.cjs          # Clipboard / AI Sidebar mode E2E
```

### Controlled comparison against d408e05

The ten-question Chromium simulation used the same quiz and scripted ChatGPT replies across all five types. The browser harness simulates MV3 APIs. Two local runs per version are too few to establish a general speed improvement or live AI accuracy.

| Measurement | Before | After |
| --- | --- | --- |
| Correct answers in each run | 10/10 | 10/10 |
| Elapsed time per run | 70.72 s, 73.45 s | 72.92 s, 69.68 s |
| Mean fill time across both runs | 4.279 s | 4.282 s |
| Parser cases including conflicting labels and unfinished fences | 26/28 | 28/28 |
| Worker calls in 20 simulated settled reorder checks | 72 | 20 |

To reproduce the isolated reorder comparison from a Git checkout with history, run `node tests/benchmark-reorder.cjs --baseline`. The test simulates a visible tab and checks the returned order. Timing and polling counts vary with the machine. Run `node tests/browser-bridge-test.cjs` for end-to-end timing and set `TRACE_QUIZ=1` to trace the simulated questions.

For repeated controlled timing, run `CHROME_PATH=/usr/bin/chromium node tests/benchmark-pipeline.cjs 3` on Linux, or set `CHROME_PATH` to your Chromium executable. It checks ten correct answers per run and reports median, p95 and maximum total, AI, fill and submit times by question type. Total includes submission. These scripted simulations do not measure live AI latency or accuracy.

One local comparison used three runs per revision on the same machine. The two sets were run sequentially, so normal timing variation is possible. AI time includes priming when needed.

| Controlled measurement | `4637274` | `03bd62b` |
| --- | --- | --- |
| Correct answers | 30/30 | 30/30 |
| Median total per question | 1,320 ms | 1,330 ms |
| p95 total per question | 2,408 ms | 2,419 ms |
| Questions submitted within 2 seconds | 27/30 | 27/30 |

These runs establish no overall speed improvement. They do not establish a worst-case 2-second limit or live-provider accuracy.

The release workflow runs 31 Node suites and 22 controlled browser checks before packaging. A failed check blocks that release. Live provider logins and the live G3Q site are outside this test coverage.

### Historical baseline
| Suite | Score | Speed | Errors |
| --- | --- | --- | --- |
| `q15-live-stress-test.cjs` | **15/15** | ~12.5–26s wall | 0 |
| `multi-ai-e2e-test.cjs` | **16/16** | ~12.3–14.7s | 0 |
| `regression-e2e-test.cjs` | **6/6** (14/14 checks) | ~13.5–29s | 0 |
| `sim-e2e-test.cjs` | **10/10** | ~24s | 0 |
| `reorder-edge-test.cjs` | **4/4** | — | 0 |
| `clip-mode-test.cjs` | **PASS** | — | 0 |
| `stress-test-parser.cjs` | **104/104** | <1s | 0 |
| `r3-repro-verify.cjs` | **15/15** | <1s | 0 |
| `live-parser-bugs-test.cjs` | **26/26** | <1s | 0 |
| `r3-multi-ai-checks.cjs` | **20/20** | ~2s | 0 |

*(Browser E2E suites simulate `quiz.g3q.ai` and AI sites locally with `context.route(...)`, so no live accounts or external traffic are needed to run CI or regression checks.)*

---

## 5. Key Areas for Future Improvements

If you (or another AI agent) want to push this even further, these are the highest-value next steps:

- **Google Search ccTLDs:** Extend `manifest.json` / `shared/providers.js` cleanly for additional regional Google domains (e.g. `google.co.uk`, `google.com.au`, `google.ca`, `google.de`) or offer an optional-host prompt.
- **In-page `MutationObserver` waits inside `background.js`:** Replace remaining worker-side `waitForResult` polling with single in-page observer waits for even lower IPC latency.
- **Live selector snapshots:** When Google AI Mode, ChatGPT, DeepSeek, Claude, Gemini, or Perplexity updates its DOM, capture a real sanitized HTML snippet, add a regression check in `tests/r3-multi-ai-checks.cjs` or `tests/multi-ai-e2e-test.cjs`, then update the adapter selector in `ai-content.js` / `chatgpt-content.js`.
- **CI workflow:** Add a GitHub Actions workflow running syntax checks + all 4 unit suites + headless Playwright E2E checks on every PR.

---

## 6. How to Prompt Another AI to Work on This Repo

Paste this into any coding AI working inside this repository:

> Read `README.md` completely first and strictly follow Section 3 (Critical Rules). Do not add any anti-bot tampering, external network calls, or extra `.md` files unless requested. Inspect the relevant JS file(s), make the smallest clean change, run syntax checks plus all affected unit and browser tests in `tests/`, and report exact test results before finishing.

---

## 7. Quick Troubleshooting

| Issue | Fix |
| --- | --- |
| *Old panel after an extension update* | Open the extension popup. Press **Start** if paused. If the panel still cannot connect, check that the quiz is loaded and refresh the affected tab. |
| *`AI input box not found`* on Google AI Mode Q2+ | Make sure the AI tab is signed in, not showing a CAPTCHA (`/sorry/`), and updated to `v1.1.0` |
| *Custom AI URL won't connect* | Use `https://` or `http://127.0.0.1` / `http://localhost` (IPv6 `[::1]` is rejected by Chrome MV3 match patterns), then click **Save & Connect** |
| *Submission status is uncertain* | Check the quiz before retrying. If the answer was submitted, advance manually. The extension avoids submitting the same question again when the previous result is unclear. |
| *Chrome refuses live remote debugging* | Newer Chrome requires WebSocket consent (`Allow` prompt) on port `9222`; for automated testing, use the built-in `tests/` Playwright suites |
| *Matches or Reorder feels stuck* | Check DevTools isn't open on the quiz tab (Chrome allows only one debugger per tab) and keep the browser control bar open |
