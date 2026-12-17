# Watercolor: executive code review

| | |
| --- | --- |
| **Repo** | `ScottKirvan/watercolor-playground` (fork of `msurguy/watercolor-playground`) |
| **Reviewed** | `main` at `60126ee`, 2026-12-16. |
| **Method** | Read **every line of `src/`** (all 75 files, including shaders, UI, CSS and tests), plus the build config, workflows and test configs. Ran the type check, unit tests and e2e tests and `npm audit`. Ran scripts against the real project-file parser and against the built app in Chromium (see "Evidence" below). Swept the source for dead exports, orphan files, unused dependencies and unsafe APIs. |

---

## 1. Executive summary

**Verdict:** a well-built, thoughtfully engineered codebase. The painting engine is sophisticated and the code is clean, strictly typed and honest in its comments. The risks sit at the edges: the app can destroy a person's painting in several easy ways, the `.wcp` project-file loader trusts its input, and almost none of the core is covered by tests. None of these is structural, and each has a small, contained fix.

**Fix first (in this order):**

| # | Finding | Why it matters |
| --- | --- | --- |
| 1 | **H1** Dropping an unsupported file onto the page is not prevented, so the browser's default action (opening the file over the app) is left to run | A one-gesture, unrecoverable loss if the browser follows through (the event behaviour is confirmed; the navigation itself was not observed headless) |
| 2 | **H2** No guard for unsaved work: no autosave, no unload warning, and opening a project silently replaces the current painting | The same loss through three more paths |
| 3 | **H3** No WebGL context-loss handling | On phones and tablets the GPU can drop the context; the canvas then dies and the painting is gone |
| 4 | **M1–M3** The project loader trusts the file and is not atomic; it does not validate what it reads. Two of these findings are withheld from this public note and tracked in private security advisories | A shared `.wcp` can corrupt a session or worse; see the advisories |
| 5 | **M5** Every push to `main` deploys to production without waiting for CI | A red build still ships |
| 6 | **M6** The e2e suite can pass with a dead WebGL context, and nothing tests painting at all | The tests give more confidence than they earn |
| 7 | **M11** Dragging the custom colour picker leaks about 2 MB of canvas memory per colour, without limit | A long drag can exhaust memory, most likely on phones |

**What is good:** strict TypeScript with no `any`, `@ts-ignore` or TODO markers; no `innerHTML`, `eval` or dynamic code anywhere; only two `fetch` calls in the whole app; no backend and no data sent anywhere by app code; clean production dependency audit (0 findings); defensive `localStorage` handling; a clever copy-on-write undo system; no orphan files, unused dependencies or unused CSS.

**Coverage:** every source file under `src/` was read in full. The only thing not examined value by value is the generated numeric tables in `spectralData.ts`, which I checked mechanically instead. See section 8.

---

## 2. What the app does

A client-side watercolour painting app (about 8,100 lines of TypeScript/TSX, plus CSS). No server: everything runs in the browser and deploys as a static site to GitHub Pages. Preact and `@preact/signals` provide the UI, and a custom WebGL2 engine does the painting.

**Painting model**
- Pigment is stored as a **spectrum**, not RGB: each colour is reduced to 7 absorbance coefficients, mixed additively (Beer–Lambert), and turned back into sRGB in the display shader. Yellow and blue make green, as they do in real paint.
- A GPU fluid simulation (velocity, pressure and vorticity on a 256-px grid, plus a full-resolution wetness field) moves water. Pigment only moves where the paper is wet, which produces wet-in-wet blooms and wet-on-dry hard edges. Drying edges leave tide lines.
- Mobile pigment is "fixed" into the paper by the **Dry** action, so glazes can be layered.
- Ten procedural paper types feed the paper's tooth into granulation and dry-brush behaviour.

**Tools:** Brush, Water, Pen, Lift (engine tools); Text (single-line plotter fonts), Shape (line, arrow, rectangle, ellipse, triangle, polygon, star, or a traced SVG) and Fill (flood a region with a spreading wash), which are panel tools drawn by a `StrokeWriter` that feeds the engine scripted strokes; Dry. 14 built-in brushes (round, detail, rigger, flat, hake, filbert, mop, dry, fan, sponge, spatter, sumi, dagger, stipple) plus custom brushes made from any image. A 15-entry palette (14 pigments and white gouache).

**Document features:** undo and redo over up to 50 steps with a jump-to-step history panel; a reference image shown under the paint (and optionally used to find areas for Fill); paper size from screen-sized up to 3072 px on the long side (capped at 4.2 megapixels); PNG, JPEG and WebP export with transparent, paper or white backgrounds; `.wcp` project files that keep the wet paint state; Figma-style zoom and pan.

**Platform:** an installable, offline-capable PWA with an update prompt and OS file-launch for `.wcp` files, stylus support (pressure, tilt, barrel button, eraser end, finger-as-water after a pencil is seen), and an optional webcam **hand-painting mode** (MediaPipe) that paints on pinch and presses buttons by dwell.

---

## 3. Architecture snapshot

| Layer | Where | Notes |
| --- | --- | --- |
| Engine | `src/engine/` (`Engine.ts` 1,877 lines, `shaders.ts` 677, `gl.ts`, `history.ts`, `brushes.ts`, `spectral.ts`, `papers.ts`, `half.ts`) | One class owns almost everything GPU-side. No UI dependency, which is good. |
| App state | `src/app/store.ts` (410 lines), `registry.ts`, `navigation.ts`, `keyboard.ts`, `updates.ts` | `AppStore` owns the engine and every tool store, and mirrors signals into the engine with effects. |
| Tools | `src/text/`, `src/shapes/`, `src/fill/`, `src/draw/` | Each is a store class implementing `PanelTool` plus a panel. Adding a tool is one folder and one registry line. This is the cleanest part of the design. |
| I/O | `src/project/format.ts` (binary `.wcp`), `src/export/`, `src/reference/` | Format is magic bytes, version, JSON header and compressed layer blobs. |
| Hand mode | `src/hand/` | Lazily loaded chunk. Camera frames stay in the browser. |
| UI | `src/components/`, `src/ui/` | Thin. |

`Engine.ts` is 23% of all the TypeScript in the project.

---

## 4. Findings

Severity: **High** = can lose a person's work or is easy to trigger; **Medium** = real defect or risk with a limited trigger; **Low** = minor or latent; **Info** = observation.
Evidence: **[browser]** = reproduced in Chromium against the built app; **[run]** = I ran code or a tool to establish it; **[read]** = established by reading the code only; **[unconfirmed]** = reasoned from the code but not reproduced.

### Summary table

| ID | Sev | Area | Finding |
| --- | --- | --- | --- |
| H1 | High | Data loss | Dropping an unsupported file leaves the browser's default drop action to run [browser for the event; navigation itself not observed] |
| H2 | High | Data loss | No autosave, no unload guard, and Open replaces the painting without asking [browser] |
| H3 | High | Reliability | No WebGL context-loss handling; after a loss the app looks alive but is dead [browser] |
| M1 | Medium | Robustness | Project open is non-atomic and header fields are not validated [read, partly run] |
| M2 | Medium | Security | Withheld: tracked in a private draft security advisory |
| M3 | Medium | Security | Withheld: tracked in a private draft security advisory |
| M4 | Medium | Robustness | Brush tips from files or storage are not validated [read] |
| M5 | Medium | CI/CD | Deploy is not gated on CI and ships without tests [read] |
| M6 | Medium | Quality | The core has no tests, and the e2e suite can pass on a dead GL context [read, run, browser] |
| M7 | Medium | Design | `Engine.ts` is a god class; `AppStore` is trending that way [read] |
| M8 | Medium | Accessibility | Space is hijacked globally, UI zoom is disabled, contrast is low, toasts are not announced [read] |
| M9 | Medium | Performance | Several main-thread cliffs on big sheets or big files [read] |
| M10 | Medium | Supply chain | Dev-dependency audit findings and no automated updates [run] |
| M11 | Medium | Memory | The brush-preview cache grows without limit as the colour changes [browser] |
| L1 | Low | Persistence | Saved tool settings are only partly validated [read] |
| L2 | Low | Hand mode | Pinch-start condition is always true; comment says otherwise [read] |
| L3 | Low | Engine | A stroke can get stuck if `pointerup` is never delivered [unconfirmed] |
| L4 | Low | Hand mode | CDN dependencies: unpinned model, no integrity check, not cached for offline [read] |
| L5 | Low | CI/CD | Release workflow hygiene [read] |
| L6 | Low | UX | The error screen blames WebGL2 for every startup failure [read] |
| L7 | Low | Dead code | `f16ToF32` and `fromHalf` are unused; many exports needn't be exported [run] |
| L8 | Low | Storage | Custom brushes are re-encoded on every save and grow silently [read] |
| L9 | Low | UX | "Unsaved work" is approximated by "can undo" [read] |
| L10 | Low | Robustness | `resizeDocument` and `restore` are not atomic if GPU allocation fails [read] |
| L11 | Low | Reproducibility | The script that generated `spectralData.ts` is not in the repo [run] |
| L12 | Low | Performance | The heaviest paper shaders run as one full-sheet draw call [read] |
| I1 | Info | Licensing | `heic-to` is LGPL-3.0 and bundled into a static site |
| I2 | Info | Colour | The reference image is decoded with gamma 2.2, the output uses the exact sRGB curve [read] |
| I3 | Info | Maintenance | The font specimen atlas is order-coupled and carries 9 extra rows [run] |

---

### H1. Dropping an unsupported file leaves the browser's default drop action to run, which would discard the painting
**Where:** `src/app/App.tsx`, `onDragOver` / `onDrop`. **[browser, for the event behaviour]; the resulting navigation was not observed.**

`onDragOver` calls `preventDefault()` for any drag that carries files. That tells the browser a drop is allowed here. `onDrop` then only calls `preventDefault()` when `app.dropFile()` returns true, which it does for `.wcp`, SVG and raster images. For anything else (a PDF, a text file, a zip), or if the engine has not started yet, the default action is left to run: the browser would open the dropped file and replace the page. There is no unload warning (see H2), so the painting would be gone. Only the first dropped file is considered.

**Evidence:** I sent real (trusted) drag events through the DevTools protocol to the built app and recorded what the app did. For a dropped `evil.wcp`: `dragover` prevented, `drop` prevented (the app handled it). For a dropped `notes.txt`: `dragover` prevented ("drop allowed here") but **`drop` not prevented**. Headless Chromium did not then perform the navigation itself (synthetic drags may not run the browser's default open-file action), so I have not seen a painting actually disappear; that last step is inferred from standard browser behaviour.

**Fix:** call `preventDefault()` for every file drop, and show a toast ("That file type isn't supported") when `dropFile` returns false. Add an e2e test that drops an unsupported file and asserts the page and canvas survive.

### H2. Nothing protects unsaved work
**Where:** `src/project/ProjectStore.ts` `open()`, `src/app/store.ts` `openProject()`, `src/project/launchFiles.ts`, `src/app/App.tsx`. **[browser]**

- **No autosave and no unload guard.** A search for `beforeunload`, `pagehide`, autosave and IndexedDB finds nothing. In the browser, I painted a stroke and closed the page with `runBeforeUnload: true`: **no dialog appeared**. Closing or reloading the tab, or an accidental back-swipe on an iPad, loses the painting silently.
- **Opening a project replaces the current painting without asking.** The picker, a dropped `.wcp` and an OS file-launch all go straight to `ProjectStore.open()`. `engine.restore()` then starts a fresh history, so the old painting cannot be undone back. In the browser, with a stroke painted (Undo enabled), choosing a project file produced **no dialog**, the toast said "Opened evil.wcp", and **Undo was disabled afterwards**.
- The only "unsaved" prompt in the app is the update prompt (`UpdateStore`).

**Fix, in small steps:** (1) track a real dirty flag, set on any history change and cleared on a successful save; (2) add a `beforeunload` guard while dirty; (3) confirm before Open, drop-open and file-launch replace a dirty painting; (4) consider an IndexedDB autosave, which would also answer H3.

### H3. No WebGL context-loss handling
**Where:** `src/engine/Engine.ts` constructor (lines 227–264); `src/engine/gl.ts`. **[browser]**

A search for `webglcontextlost` / `webglcontextrestored` finds no matches. In the browser I recorded every event type the app registers on the canvas: `contextmenu`, `pointercancel`, `pointerdown`, `pointerleave`, `pointermove`, `pointerup`, `webkitmouseforcechanged`. No context-loss listener. I then forced a loss with the `WEBGL_lose_context` extension: the context stayed lost after 3 seconds, and **the page looked normal: no message, no change** (the toolbar and the "pick a brush" hint were still there). On context loss the canvas stops updating, every GL call becomes a silent no-op, and every texture holding the painting is gone. Context loss is routine on mobile (backgrounding, memory pressure, GPU reset) and the app targets iPad and iPhone.

Another possible trigger (unconfirmed): the heavier paper shaders (Khadi, Washi, Kraft; see L12) run as one full-sheet draw, which on a weak GPU could trip the driver's watchdog and reset the context.

The risk is made larger by the engine's own memory budget. Its comments put live state at about 56 bytes per texel and the undo atlas at about 52 bytes per texel; at the 4.2-megapixel cap that is roughly **450 MB of GPU memory** (calculated from those comments, not measured).

**Fix:** listen for `webglcontextlost` (call `preventDefault()` and stop the frame loop), tell the person plainly, and on `webglcontextrestored` rebuild targets and re-upload from a last known-good copy. That needs periodic CPU-side snapshots or an autosave (see H2). Even a "the GPU reset, here is what happened" message is a large improvement.

### M1. Project open trusts the file and is not atomic
**Where:** `src/project/format.ts:104`, `src/app/store.ts:270–312`, `src/engine/Engine.ts:521–574`. **[read]; the unvalidated header was demonstrated by running.**

`readProject` checks only that `app`, `blobs`, `doc`, `paper` and `paint` exist. Everything else is used as is, and `openProject` / `restore` start changing live state before they read all of it:

- `restore()` disposes the live GPU targets and resets history **before** it reads `s.paper.origin` and `s.view.pan`, both of which it spreads into arrays. A header where either is missing throws a `TypeError` mid-restore (spreading `undefined` into an array throws), leaving the engine half-replaced and the old painting gone.
- `openProject` reads `h.tool.hex` and `h.brushes` only **after** `restore()`. A header without `tool` or `brushes` throws after the document has been replaced, and the person sees a raw JavaScript error in a toast.
- `paint.rect`, `paint.active` and `paint.painted` are not checked against the sheet bounds. Out-of-range rects are passed to `texSubImage2D` and to scissor and readback code, which raise GL errors silently. The visible symptom later is "This GPU cannot read its paint layers back" when saving.
- `tool.hex` is not validated. I ran a header with `hex: "not-a-colour"` through `readProject` and it was accepted unchanged. `parseInt` then yields `NaN`, which becomes NaN pigment coefficients: strokes that paint nothing.
- `tool.params` is spread over the defaults with no range checks.

**Fix:** validate the whole header against a schema first (types, finite numbers, ranges, rects inside the sheet, enum values, array lengths), and only then touch the engine. Build every new resource before disposing any old one, so a failure leaves the current painting intact.

### M2 and M3. Withheld from this public note
Two findings about how the project-file reader handles hostile files are tracked as **private draft security advisories** on this repository rather than described here, because the repository is public. This review rates both **Medium**. The suggested direction is the same as for M1: validate everything read from a project file before use, and bound what a project file can make the app do. Each should get a failing test first.

### M4. Brush tips from files and storage are not validated
**Where:** `src/ui/customBrushes.ts` `brushFromStored`; `src/engine/brushes.ts` `buildBrush`; `Engine.tipTexture`. **[read]**

A stored tip PNG of any size becomes a tip array of `width × height` bytes, and `buildBrush` sets `tipSize = round(sqrt(length))`. A non-square image makes `tipSize²` differ from the data length, so `texImage2D` fails with `INVALID_OPERATION`: the brush silently paints nothing. A very large PNG allocates a huge array. `localStorage` is the other source and can be corrupted or edited. Zero-length data yields a `NaN` `tipMean`.

**Fix:** require a square image of exactly `TIP_SIZE`, or resample it to `TIP_SIZE`, as `tipFromImage` already does for new imports.

### M5. Deploy is not gated on CI
**Where:** `.github/workflows/deploy.yml` vs `ci.yml`. **[read]**

`deploy.yml` triggers on every push to `main`, independently of CI, and runs only `npm run build` (type check and bundle). The unit and e2e tests run in `ci.yml`, but nothing makes the deploy wait for them, so a broken `main` is published anyway. `deploy.yml` also uses older action majors (`checkout@v4`, `setup-node@v4`) than `ci.yml` (`@v7`), and all actions are pinned by tag rather than commit SHA.

**Fix:** make deploy depend on the CI result (a `workflow_run` trigger on success, or run the checks as a job in the same workflow), or protect `main` so only green PRs merge; align action versions.

### M6. The core is untested
**Where:** the test inventory. **[read, run]**

There are 3 unit-test files (26 tests: the update prompt, launched files, and a PWA build check) and 2 e2e files (7 tests, PWA install/offline/update). All pass locally; I ran them. Nothing covers the engine, the `.wcp` reader and writer, the undo history, the spectral colour code, `half.ts` float conversion, region finding for Fill, text layout, shapes, SVG import, or hand mode. Those are exactly the numeric and binary-parsing modules where regressions hide, and where the findings above live. Suggested first targets, all pure and easy to test: `project/format`, `engine/half`, `engine/spectral`, `fill/region`, `text/layout`, `shapes/shapes`, and `text/fontLoader.flattenPath`.

**The e2e suite can pass on a dead GL context [browser; local only, CI unknown].** On this Windows machine, launching Chromium with the project's own Playwright flags (`--use-gl=swiftshader`, in `playwright.config.ts`) gives a WebGL context that is **already lost when the page loads** (`isContextLost()` is true, `getParameter(MAX_TEXTURE_SIZE)` is null, and the console says `CONTEXT_LOST_WEBGL`). With `--use-angle=swiftshader` the context is healthy (WebGL 2.0, max texture 8192). The 7 e2e tests passed on the dead context, because they check that the canvas is visible and that Undo becomes enabled, and neither needs GL. So these tests cannot catch a broken engine. I did not check the GitHub runners, which may behave differently. Either way, the suite would be stronger with one assertion that `!gl.isContextLost()` and one that a painted stroke changes the canvas pixels, and with the GL flag reviewed (`--use-gl` is a legacy switch). Note that my first round of browser checks was invalid for exactly this reason; I caught it because a project file reported "too large for this GPU" on a 1000 × 800 sheet, which is what `maxSide` computes when `MAX_TEXTURE_SIZE` is null.

The e2e suite also showed timing sensitivity: its service-worker tests failed three times in a row on one CI run of [#14](https://github.com/ScottKirvan/watercolor-playground/pull/14), then passed on a fresh run with no code change. They use a 5-second poll on a software-rendered browser. In `tests/e2e/update.spec.ts` and `pwa.spec.ts` the step that failed is `expect.poll(() => !!navigator.serviceWorker.controller)` with the default 5 s timeout; raising it is the cheapest fix. Otherwise the tests are well written (given/when/then names, as `CLAUDE.md` asks) and restore the `dist/sw.js` they modify in `afterEach`.

### M7. `Engine.ts` is a god class; `AppStore` is trending that way
**Where:** `src/engine/Engine.ts` (1,877 lines, about 100 methods), `src/app/store.ts` (410 lines). **[read]**

`WatercolorEngine` owns, in one class: GPU resource lifetime; the fluid simulation loop and active-rect trimming; stroke dynamics (smoothing, tracing, spacing, dab stamping); pointer-event handling and the cursor element's styles; zoom, pan and fit; undo orchestration; document serialisation (`captureWhole`, `snapshot`, `restore`); the reference image; paper generation; the Fill and scripted-stroke APIs; and export. Several of those depend on each other through shared private fields, so a change in one area risks the others. This is also why M1 and L10 are hard to fix cleanly.

`AppStore` is the second centre of gravity: engine ownership, every tool store, popover state, hand-mode lifecycle, brush management, file-drop routing and project-open orchestration.

**Proposed split** (a proposal, not a decision): a view/transform module (zoom, pan, coordinate mapping); an input and stroke-dynamics module; a document I/O module (capture, restore, export); reference and paper layers as small classes; and the simulation step as its own unit. Do it in small steps, each behind the tests from M6, starting with the document I/O module, which fixes M1 and L10 on the way.

### M8. Keyboard and zoom accessibility
**Where:** `src/app/navigation.ts` `onKeyDown`/`onKeyUp`; `index.html` viewport meta. **[read]**

- **Space is captured everywhere** except text inputs: `preventDefault()` on keydown and keyup. The comment says this is deliberate ("no page scroll, no button press"), but it means a keyboard user cannot activate a focused button, toggle or select with Space; only Enter works.
- **`user-scalable=no`** in the viewport meta stops people zooming the interface on mobile (a WCAG 1.4.4 failure). The canvas has its own zoom, but the surrounding UI does not.
- Global shortcuts skip only `<input>` elements (range sliders excepted). There is no `<textarea>`, `<select>` or `contenteditable` in the UI today, so this is latent, but a new one would receive shortcut keys.
- **Low contrast on small text** (`src/styles.css`). Most labels are 9–10 px uppercase. `--ink-faint` (28% opacity ink) is used for notes, sub-headings and the credit line, and `--ink-soft` (55%) for button labels. From the CSS values over the light glass panel I estimate contrast at roughly 1.7:1 and 3.3:1 against the 4.5:1 that WCAG AA asks for. This is an estimate from the colour values, not a measurement of rendered pixels.
- **Toasts are not announced and vanish quickly.** `Toast` (`components/Overlays.tsx`) has no `role="status"` or `aria-live`, and `showToast` hides it after 1.2 s. That is short for messages such as "This project was saved by a newer version of the app" or any error, and screen-reader users get nothing.
- **ARIA widgets without the keyboard behaviour.** Brush cards, paper cards, font rows and the history list use `role="option"` / `listbox` / `radio` / `radiogroup`, but there are no arrow-key handlers and every item is tabbable, so the patterns are announced as something they don't do.
- **No `prefers-reduced-motion` handling** and no dark scheme (`color-scheme: light` is fixed). The canvas itself has no non-visual alternative, which is inherent to a painting tool.

### M9. Main-thread performance cliffs
**Where:** several. **[read]; none profiled.**

- **Fill region search** (`fill/region.ts`): two 16-neighbour chamfer passes plus per-pixel value noise over up to 4.2 million pixels, synchronously on the main thread. The UI shows "Finding the area…" but cannot repaint during the search.
- **`trimActive`** (`Engine.ts:1749`) does a synchronous `readPixels` stall every 10 frames while paint is wet.
- **`StrokeWriter.at()`** scans linearly from the start of the polyline for every sample, so a long stroke (an SVG with thousands of points) costs quadratic time.
- **SVG import** parses and merges arbitrary files on the main thread with no size or time limit.
- **Save, export and thumbnail** all do synchronous full-sheet GPU readbacks before any async work starts.

None is a defect at normal sizes. They set the practical ceiling on sheet size and file complexity on phones. Candidates for later: a web worker for region search, an async pixel-buffer readback for the wet mask, and an index cursor in `StrokeWriter.at()`.

### M10. Dev-dependency findings and no automated updates
**Where:** `package.json`, `.github/`. **[run]**

`npm audit --omit=dev` (what actually ships) reports **0 vulnerabilities**. The full audit reports **12: 2 critical and 10 moderate**, all in build and dev tooling:

- the two criticals are `vite` (through `launch-editor`, a Windows command-escaping issue in the dev server) and `cross-spawn` (Windows command and argument injection);
- the moderates are `glob`, `minimatch`, `semver`, `css-what` and their parents (`workbox-build`, `@preact/preset-vite`, `vite-plugin-pwa`).

These affect developer machines and CI, not the deployed site. The suggested audit fix is not a simple `npm audit fix`: for `@preact/preset-vite` and `vite-plugin-pwa` the "fixed" versions npm proposes are **older** than the ones installed (`2.9.4` vs `^2.10.6`; `1.1.0` vs `^2.0.0`), so those need a manual look. There is no Dependabot or Renovate config. `vite.config.ts` sets `server.host: true`, which exposes the dev server to the whole LAN. The project also uses very new major versions (TypeScript 7, Vite 8, Preact 11) with `^` ranges. (The earlier review in `notes/dev/initial-code-review.md` reported one high finding; the advisory database has moved since.)

### M11. The brush-preview cache grows without limit as the colour changes
**Where:** `src/ui/preview.ts` (`tipImage`, `tipCache`); triggered from `src/components/BrushLibrary.tsx`, `Toolbar.tsx` and `Palette.tsx`. **[browser]**

`tipImage(brush, hex)` builds a 192 × 192 tinted canvas for each (brush, colour) pair and stores it in a module-level `Map` that is only ever cleared for a custom brush that is removed (`forgetTipImages`). Every `BrushCard` redraws whenever the colour changes, **even while the library is closed** (its effect depends on `hex`; the `visible` flag only controls scrolling). The custom colour picker fires `input` continuously while you drag, so each distinct colour adds one canvas per brush.

**Evidence:** I fired 60 distinct colour changes at the picker in the built app. **840 canvases were created** (exactly 14 per colour, one per built-in brush). I then forced garbage collection from DevTools and counted live `HTMLCanvasElement` objects: **40 before, 880 after**, so every one was retained. At 192 × 192 × 4 bytes that is about **118 MB** of canvas backing store for 60 colours (calculated from the size). A drag across the colour space can produce hundreds of colours, so this can exhaust a phone's memory. On software GL each colour change also cost about 38 ms of main-thread work (not representative of a real device, but the cost is CPU-side canvas drawing).

**Fix:** cap the cache (an LRU of a few dozen entries, or key only on the committed colour), skip redrawing the library while it is hidden, and debounce the preview redraw while the picker is being dragged. A unit test can count cache growth over many colours.

---

### L1. Saved tool settings are only partly validated
`persisted()` merges whatever is in `localStorage` over the defaults. The sanitisers check one field each (`kind`, `font`, `mode`) and the export settings have none. A corrupt or stale value such as `sides: NaN` makes the polygon tool draw nothing; an absurd value such as `sides: 1e9` freezes the tab; and both persist across reloads with no reset control. **[read]** Fix: clamp every numeric field in each sanitiser.

### L2. Hand mode: the pinch-start condition is always true
`src/hand/HandMode.ts:158`: `if (tool && !overUi && (rose || this.wasPinching))`. `wasPinching` was already set to `pinching` at line 126, so when `pinching` is true, `wasPinching` is true and `rose ||` does nothing. The comment above it says a pinch starts a stroke only over the paper; in practice a pinch begun over a panel starts painting once the hand drifts onto the paper. **[read]** Fix: decide what is intended, then either test `rose` only or remove the dead term and fix the comment.

### L3. A stroke can get stuck
`Engine.attachInput` ends a stroke only on `pointerup` or `pointercancel` for the stroke's own pointer, and the `pointerdown` handler ignores new strokes while one is active. If pointer capture fails (it is wrapped in `try/catch`) and the pointer is released outside the canvas, the stroke may never end, and painting stays dead until the window loses focus. There is no `lostpointercapture` handler. **[unconfirmed]**

### L4. Hand mode depends on CDNs
`src/hand/tracker.ts`: the WASM comes from jsDelivr (version pinned) and the model from Google Cloud Storage with `latest` in the URL, with no integrity check. Neither is cached by the service worker, so hand mode does not work offline even in the installed app. Self-hosting is described in a code comment. (Camera frames are processed locally; nothing is uploaded.) **[read]**

### L5. Release workflow hygiene
`.github/workflows/release.yml`: **[read]**
- workflow-level `contents: write` and `pull-requests: write` apply to every job, including the ones calling reusable workflows from `ScottKirvan/.github@main` (a moving branch), with `secrets: inherit` passing every repo secret to them;
- the release PR [#4](https://github.com/ScottKirvan/watercolor-playground/pull/4) is created with the default `github.token`, which does not trigger CI, so it has no checks;
- some `if:` conditions test `outputs.release_created` for truthiness while another tests `== 'true'`; the truthiness form works only because the output is empty rather than `'false'` when no release is made;
- the version lives in three places that disagree: `package.json` says `0.1.0`, while the release-please manifest and `notes/VERSION.md` say `0.0.0`. release-please updates the manifest and `VERSION.md` but not `package.json`.

### L6. The error screen blames WebGL2 for every startup failure
`App.tsx` shows `{error}` plus "A browser with WebGL2 is required." for any exception thrown while creating the engine. A shader compile failure on a particular GPU puts the whole numbered shader source into the page (`gl.ts` `compile`). **[read]**

### L7. Dead code
Run: a dead-export scan, an orphan-file scan, a dependency-use scan and a CSS-class scan. **[run]**

- **Truly dead:** `f16ToF32` (`engine/half.ts`) is used nowhere, not even in tests, and `fromHalf` is used only by `f16ToF32`.
- **Exported but used only inside their own file** (harmless, but they widen the public surface): `UiTool`, `PaperSizeChoice`, `ToolContext`, `UpdateStep`, `WriteOptions`, `WriteCallbacks`, `BrushPreset`, `Noise`, `EngineCallbacks`, `ExportOptions`, `QUAD_VS`, `toHalf`, `PaperSize`, `COEFFS`, `rgbToHex`, `coeffsToLinear`, `coeffsToHex`, `ExportSettings`, `FlatImage`, `FillRegion`, `DwellFire`, `DwellResult`, `BlobEntry`, `ProjectHeader`, `isHeicFile`, `ShapeParams`, `Glyph`, `parseFont`, `flattenPath`, `FontMeta`, `emSize`, `tipToPng`, `tipImage`. `parseFont` and `flattenPath` are the ones most worth testing (see M6).
- **None found:** orphan source files, unused npm dependencies (`typescript` shows up only because it is the compiler), unreferenced CSS classes (this check is a substring match, so approximate), `console` calls, TODO/FIXME markers.
- `noUnusedLocals` and `noUnusedParameters` already stop unused locals; the scan above covers what the compiler cannot see.

### L8. Custom brushes
Each save re-encodes **every** custom brush to a PNG data URL through a canvas, and opening a project that uses a custom brush adds that brush to the person's library permanently and silently. Over time the library grows until `localStorage` is full, after which saves fail quietly (`saveCustomBrushes` returns false, ignored on that path). **[read]**

### L9. "Unsaved work" means "can undo"
`UpdateStore` treats `canUndo` as "unsaved painting". After a successful save the history is unchanged, so the update prompt still warns about unsaved work, and opening a project (which starts a fresh history) says there is nothing to lose even if the previous painting was never saved. This is the symptom of the missing dirty flag in H2. **[read]**

### L10. Resize and restore are not atomic on allocation failure
`resizeDocument` assigns `dw`/`dh` and `restore` disposes the old targets before the new ones are allocated. If a GPU allocation throws (out of memory), the engine is left with new dimensions and no valid targets. The "too large for this GPU" check compares sizes, not memory. **[read]** The fix belongs with M1 and M7: allocate first, swap second, dispose last.

### L11. The script that generated `spectralData.ts` is not in the repo
`src/engine/spectralData.ts` says it is "generated from spectral.js reflectance data by an offline fit. Do not edit by hand", and the README says the basis was "fitted offline". No script that produces it is tracked (I searched the tree). The 7-vector basis, the 16-point display quadrature and its RGB weights therefore cannot be regenerated, audited or adjusted (for example to add a wider gamut). **[run]** I checked the data mechanically: 38 × 6 primaries, 7 × 38 basis, 16 display bands (largest index 32 of 38) and 16 × 3 weights, all finite; and a hex → coefficients → display round trip on seven colours stays within 9/255 per channel (worst: saturated yellow `#f6d409` → `#f3d800`, a clipped blue channel; the rest within 3). **Fix:** commit the generator (or a note saying where it lives) next to the data.

### L12. The heaviest paper shaders run as one full-sheet draw call
`paperFieldFS` (`src/engine/shaders.ts`) builds the paper with 5 × 5 × 2 fibre taps and several noise passes per pixel for Khadi, Washi and Kraft, and `Engine.drawPaper` renders it over the whole sheet in a single draw (up to 4.2 megapixels) whenever the paper or sheet changes, and again when a project is restored. On a weak GPU a single long draw can trip the driver's watchdog and reset the context, which the app cannot recover from (H3). I read this and did not time it. **[read]** **Fix:** draw the paper in bands (a few hundred rows per call) with a scissor, as the engine already does elsewhere.

### I1. Licensing
`heic-to` is LGPL-3.0, and the notices file describes it as "loaded unmodified as a separate, lazily imported chunk". A bundler's output is not obviously a separately replaceable library, so this is worth a quick licence check. I'm not giving legal advice.

### I2. The reference image is decoded with gamma 2.2
In `displayFS` the reference image is linearised with `pow(r.rgb, vec3(2.2))`, while the final output uses the exact piecewise sRGB curve (`toSRGB`). The two differ slightly in dark tones, so a traced reference is a touch off from its source. Cosmetic. **[read]**

### I3. The font specimen atlas is order-coupled
`ATLAS` (`src/text/fonts.ts`) finds a font's specimen row by its position in `ATLAS_KEYS`, so the array order must match the PNG. The array has 67 keys against 58 catalogued fonts: nine rows (`HersheyAstrology`, `HersheyJapanese`, `HersheyMarkers`, `HersheyMath(lower)`, `HersheyMath(upper)`, `HersheyMeteorology`, `HersheyMusic`, `HersheySymbolic`, `ReliefOrnament`) belong to fonts that were trimmed from the catalogue and are kept only to hold the rows in place. Adding or removing a font means regenerating the PNG in step. A test that checks every catalogued key has a row would guard it. I did not open the PNG. **[run]**

### Shaders: a note on what I did and did not establish
I read all 677 lines of `shaders.ts`: the fluid passes (advection, divergence, pressure, vorticity), the pigment transport, the settle and bleach passes, the ten procedural papers, the Fill wash and the display composite. I did not find a correctness defect in them. The simulation is a standard stable-fluids scheme with the wetness gating described in the README, and pigment is conserved by construction (face fluxes gated by both sides). There are no tests for any of it, so "no defect found by reading" is the limit of the claim; I did not run numerical checks on the simulation.

---

## 5. Dead code and design smells, in one place

| Smell | Where | Note |
| --- | --- | --- |
| God class | `WatercolorEngine`, 1,877 lines | See M7 |
| Orchestrator creep | `AppStore`, 410 lines | See M7 |
| Dead functions | `f16ToF32`, `fromHalf` | See L7 |
| Over-exporting | ~33 exported types and helpers used only in their own file | See L7 |
| Duplicated clamp / smoothstep helpers | `Engine.ts`, `brushes.ts`, `StrokeWriter.ts`, `region.ts` each define their own | Low value, trivial to share |
| Silent failure paths | `History.protect` returns quietly when its pool is full (`history.ts:140`); `saveCustomBrushes` failure ignored on project open | The history one is documented in a comment and is a deliberate trade-off |
| Raw-JS-error toasts | `ProjectStore.open` shows `e.message` for any exception | Fine for the app's own errors, poor for a `TypeError` (M1) |
| Unbounded cache | `tipCache` in `ui/preview.ts` | See M11 |
| Order-coupled data | `ATLAS_KEYS` in `text/fonts.ts` | See I3 |
| Unreproducible generated file | `engine/spectralData.ts` | See L11 |
| Preview work done while hidden | every `BrushCard` redraws on each colour change even when the library is closed | See M11 |

## 6. What is done well

- **A real, working design.** The spectral pigment model, the sleep/wake simulation that only runs where water is, and copy-on-write tile undo with bounded memory are non-trivial and carefully reasoned, and the comments explain why.
- **Strict, clean TypeScript.** `strict`, no unused locals or parameters, no `any`, `@ts-ignore` or non-null-assertion misuse found, and the type check passes.
- **Small attack surface.** No `innerHTML`, `eval` or dynamic code; the only `fetch` calls load bundled fonts (a fixed list) and stored brush images; everything is client-side.
- **Defensive where it counts.** Every `localStorage` access is wrapped in `try/catch`; the `.wcp` parser checks magic bytes, version and lengths against the file size; `CompressionStream` support is feature-detected.
- **Good extension seam.** A new tool is one folder and one registry line.
- **Hand mode is considered.** Dwell fires once per rest (so a long rest on Undo undoes once), the destructive "Clear" is two-step, and the camera is released on every failure path.
- **No dead weight.** No orphan files, no unused dependencies, and no leftover debug output.
- **Production dependencies are clean** (`npm audit --omit=dev`: 0).

## 7. Suggested order of work

Each item is one concern, one PR, with a failing test first where it is a bug (the repo's own rules). This is a suggestion; none has been started and no issues have been filed.

1. `fix:` file drops: always `preventDefault`, toast for unsupported files, e2e test (H1).
2. `fix:` project-loader hardening: validate the whole header before use and bound what a project file can make the app do, with a failing test first (M1, M2, M3, M4). The details of M2 and M3 are in the private advisories.
3. `fix:` dirty-state tracking, `beforeunload` guard and a confirm before replacing a painting (H2, L9). These are bugs: the app loses work silently today.
4. `fix:` WebGL context-loss handling, with a clear message first and recovery after autosave exists (H3).
5. `ci:` gate deploy on CI, pin or align actions, add Dependabot, review the two critical and ten moderate dev audit findings by hand (M5, M10, L5).
6. `fix:` cap the brush-preview cache and skip redraws while the library is closed, with a test that counts cache growth (M11).
7. `test:` make the e2e suite prove the engine is alive (`!isContextLost()`, a stroke changes pixels), review the Playwright GL flag, raise the service-worker poll timeout; then unit tests for the pure modules listed in M6.
8. `fix:` keyboard and visual accessibility: Space handling, UI zoom, contrast, toast announcements (M8); persisted-settings clamping (L1); the hand-mode pinch condition (L2).
9. `refactor:` split `Engine.ts` in small steps, document I/O first (M7, L10). **[Proposed — unconfirmed]**
10. `chore:` remove `f16ToF32` and `fromHalf`; narrow the exports (L7); commit the `spectralData` generator (L11).

## 8. Scope, coverage and limits

**Read in full: every file under `src/` (75 files).**

- `engine/`: `Engine.ts` (1,877 lines), `shaders.ts` (677), `brushes.ts`, `gl.ts`, `history.ts`, `half.ts`, `spectral.ts`, `papers.ts`, `spectralData.ts` (see the caveat below).
- `app/`: `store`, `navigation`, `keyboard`, `registry`, `tools`, `updates`, `serviceWorker`, `persisted`, `resize`, `toast`, `context`, `App`, and `updates.test`.
- `project/`: `format`, `ProjectStore`, `launchFiles`, `launchFiles.test`. `export/`: `ExportStore`, `ExportPanel`, `download`. `reference/`: `ReferenceStore`, `ReferencePanel`, `RefFrame`, `decode`.
- `hand/`: `HandMode`, `tracker`, `dwell`, `filter`, `types`, `index`. `fill/`: `region`, `FillStore`, `FillPanel`. `draw/`: `StrokeWriter`, `ghost`.
- `text/`: `TextStore`, `TextPanel`, `layout`, `fontLoader`, `fonts`. `shapes/`: `ShapeStore`, `ShapePanel`, `shapes`, `svgImport`.
- `components/`: all 12. `ui/`: all 7 (`Icon`, `Panel`, `Seg`, `Slider`, `ToolPanel`, `customBrushes`, `preview`). `palette.ts`, `main.tsx`, and all 477 lines of `styles.css`.

**Also read in full:** `index.html`, `vite.config.ts`, `tsconfig.json`, `vitest.config.ts`, `playwright.config.ts`, `package.json`, the three workflows (`ci.yml`, `deploy.yml`, `release.yml`), the release-please config, `tests/build/pwa-build.test.ts`, and both e2e specs.

**One caveat on "every line":** `spectralData.ts` is 23 lines, but most of them are very long rows of generated numbers. I read its header and structure, and I checked the numbers mechanically (dimensions, finiteness, and a colour round trip; see L11), but I did not eyeball each value.

**Not read, and not source code:** the 58 single-line font `.svg` files and their licence texts, the icons and screenshots, `package-lock.json`, `LICENSE`, `THIRD_PARTY_NOTICES.md` (only searched for the `heic-to` and `vpype-js` lines), `notes/CHANGELOG.md`, and everything under `node_modules`. The fonts' licences and the third-party libraries' source were not reviewed.

**Not done:** no manual painting session, no profiling, no run on real iOS or Android hardware or a range of GPUs (all browser checks used software rendering in desktop Chromium), no accessibility audit with assistive technology, no numerical test of the simulation, no check of the GitHub runners' GL behaviour, and no review of repository settings (branch protection, Pages and secrets configuration).

### Evidence: what was run

- `npm ci`, `tsc -b` (clean), `npm test` (26 of 26 pass), `npm run test:e2e` (7 of 7 pass locally, on a lost GL context; see M6), `npm audit` (full and `--omit=dev`).
- **Parser scripts** (`vite-node` against the real `readProject` / `writeProject`): used for M1, M2 and M3. The results for M2 and M3 are in the private advisories.
- **Spectral check:** table shapes and finiteness, and a colour round trip (L11).
- **Browser checks** (Playwright, desktop Chromium, `--use-angle=swiftshader`, against the built app served by `vite preview`, with a local HTTP server as a request sink):
  - open a project over a painting: no dialog, and Undo disabled afterwards (H2); the same run was used for M2, whose results are in the private advisory;
  - close a page that has a painting, with `runBeforeUnload`: no dialog (H2);
  - list the canvas's event listeners (no `webglcontextlost`), force a context loss with `WEBGL_lose_context`: stays lost, page shows no message (H3);
  - 60 colour changes: 840 canvases created; after forced GC, live canvases 40 → 880 (M11);
  - trusted drag events via the DevTools protocol: `.wcp` drop prevented, `.txt` drop **not** prevented (H1);
  - probe of `isContextLost()` with the project's own Playwright GL flags versus the working flag (M6).
- The scripts were throwaway, used local absolute paths, and are not in the repo; each finding above says how to reproduce it. `vite-node` was fetched with `npx` for the parser scripts. A local `vite preview` server was started for the browser checks and stopped afterwards, and the working tree was unchanged by the review.

## 9. Issue index

Each finding is filed as its own GitHub issue, except where noted. Bugs use the Bug template. Maintenance items (CI, tests, refactoring, dependencies, tooling) are titled `[CHORE]` and labelled `chore`; the org has no chore template yet, so those use the Feature Request headings. Priority labels follow the review severity: High = P1, Medium = P2, Low and Info = P3 (P0 is kept for emergencies). Re-rank freely.

| Finding | Priority | Issue |
| --- | --- | --- |
| H1 | P1 | [#18](https://github.com/ScottKirvan/watercolor-playground/issues/18) |
| H2 | P1 | [#19](https://github.com/ScottKirvan/watercolor-playground/issues/19); also related to [#7](https://github.com/ScottKirvan/watercolor-playground/issues/7) |
| H3 | P1 | [#20](https://github.com/ScottKirvan/watercolor-playground/issues/20) |
| M1 | P2 | [#21](https://github.com/ScottKirvan/watercolor-playground/issues/21) |
| M2 | P2 | Private draft security advisory (maintainers only) |
| M3 | P2 | Private draft security advisory (maintainers only) |
| M4 | P2 | [#22](https://github.com/ScottKirvan/watercolor-playground/issues/22) |
| M5 | P2 | [#23](https://github.com/ScottKirvan/watercolor-playground/issues/23) |
| M6 | P2 | [#24](https://github.com/ScottKirvan/watercolor-playground/issues/24) |
| M7 | P2 | [#25](https://github.com/ScottKirvan/watercolor-playground/issues/25) |
| M8 | P2 | [#26](https://github.com/ScottKirvan/watercolor-playground/issues/26) |
| M9 | P2 | [#27](https://github.com/ScottKirvan/watercolor-playground/issues/27) |
| M10 | P2 | [#28](https://github.com/ScottKirvan/watercolor-playground/issues/28) |
| M11 | P2 | [#29](https://github.com/ScottKirvan/watercolor-playground/issues/29) |
| L1 | P3 | [#30](https://github.com/ScottKirvan/watercolor-playground/issues/30) |
| L2 | P3 | [#31](https://github.com/ScottKirvan/watercolor-playground/issues/31) |
| L3 | P3 | [#32](https://github.com/ScottKirvan/watercolor-playground/issues/32) |
| L4 | P3 | [#33](https://github.com/ScottKirvan/watercolor-playground/issues/33) |
| L5 | P3 | [#34](https://github.com/ScottKirvan/watercolor-playground/issues/34) |
| L6 | P3 | [#35](https://github.com/ScottKirvan/watercolor-playground/issues/35) |
| L7 | P3 | [#36](https://github.com/ScottKirvan/watercolor-playground/issues/36) |
| L8 | P3 | [#37](https://github.com/ScottKirvan/watercolor-playground/issues/37) |
| L9 | P2 | Already covered by [#7](https://github.com/ScottKirvan/watercolor-playground/issues/7) (evidence added as a comment) |
| L10 | P3 | [#38](https://github.com/ScottKirvan/watercolor-playground/issues/38) |
| L11 | P3 | [#39](https://github.com/ScottKirvan/watercolor-playground/issues/39) |
| L12 | P3 | [#40](https://github.com/ScottKirvan/watercolor-playground/issues/40) |
| I1 | P3 | [#41](https://github.com/ScottKirvan/watercolor-playground/issues/41) |
| I2 | P3 | [#42](https://github.com/ScottKirvan/watercolor-playground/issues/42) |
| I3 | P3 | [#43](https://github.com/ScottKirvan/watercolor-playground/issues/43) |
