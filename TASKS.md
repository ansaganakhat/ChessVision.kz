# ChessVision Pro delivery checklist

- [x] Audit the supplied starter against GitHub main and start an isolated feature branch. The tracked starter matches `262542e`. Local reference files remain in the starter.
- [x] Browser media lifecycle, device selection, camera controls and diagnostics.
- [x] Board geometry, manual and automatic calibration, empty and starting-position scans.
- [x] Worker vision, legal move recognition, occlusion, ambiguity, resync and shake checks.
- [x] Chess dashboard, clocks, replay, correction, accessibility and three languages.
- [x] IndexedDB history, autosave, PGN and JSON portability.
- [x] Stockfish worker, post-game review and license/source distribution.
- [x] Dataset Studio, camera-based boxes, FEN-assisted annotations and YOLO ZIP export.
- [x] Unit, browser and legacy regression tests, reference tests, performance report.
- [x] User documentation and independent acceptance review.
- [x] Feature commits and GitHub verification.
- [x] Vercel preview, smoke test and production verification.
- [x] Physical USB camera live video and automatic corner detection in full-board 4:3 mode.
- [x] Physical empty scan and 640 × 640 perspective correction.
- [x] Physical starting scan verified all 64 squares by occupancy and color.
- [x] Physical e2-e4, virtual position, single SAN record, PGN export, and automatic clock handoff.
- [x] Physical d7-d5 and capture follow-up, 31-piece virtual board and exact PGN.
- [x] Physical castling, one SAN move, rights removal, and one automatic clock handoff.
- [x] Physical en passant, five-piece position, one SAN move and correct clock handoff.
- [x] Timed physical underpromotion and stable four-option prompt.
- [x] Instrument the USB rapid consecutive trials and profile capture, vision and timing.
- [x] Add automatic 1000/750/500/250 ms replay and per-move clock records.
- [ ] Establish physical 750/500/250 ms reliability. No qualifying physical intervals were observed.
- [ ] Dedicated physical illegal-move, occlusion and full-game checks. Physical interaction paused at the operator's direction.

## Phase notes

The starter had no Git metadata. Its tracked files match GitHub main. GitHub and Vercel accounts were reachable. Windows listed two camera devices. Actual board coverage and recognition remain unverified.

Browser camera, geometry, vision, game controls and local storage are implemented. TypeScript and 17 unit tests passed. Browser fixtures, physical camera checks and deployment verification are in progress.

Measured static noise from the overhead USB camera; updated calibration gating, added a unit regression and verified a fresh physical empty scan. Regression suite: 19 TypeScript tests, 5 Playwright tests, 4 legacy Python tests. Worker FPS remains below the 30 FPS target on this host.

A second physical comparison found inner-tile foreground color sampling was more stable for shadowed pieces. Updated calibration chooses the threshold with the greatest weakest-piece margin across the starting position.

The first live e2-e4 was correctly withheld when the vacated square still had peripheral shadow. Updated occupancy gating and a regression test. Current real camera frames uniquely match e2e4, and the physical replay is armed with automatic clocks. Final suite: 20 unit, 5 Playwright, and 4 Python tests.

GitHub and Vercel verified application commit eb6f804. The real USB replay registered e4 exactly once and handed the clock to Black. The observed stable-to-confirmed delay was 367 ms.

The live run recorded d5 in 400 ms and exd5 in 333 ms. Verified both automatic clock handoffs and the 31-piece rendered position after restoring the session.

- [x] Profile frame capture, processing, stabilization, matching, UI and clock handoff.
- [x] Final release candidate passes build, typecheck, 26 unit tests and five browser tests.


## Live tracking release after 6faab00

- [x] Profile USB frame transport, readback and vision with both 2592 × 1944 and 1280 × 960.
- [x] Skip full-board materialization during tracking and verify exact descriptor parity.
- [x] Bound frame processing to a single in-flight frame and select transport using local timings.
- [x] Expose frame gaps, worker skips, transfer failures, frame timings, motion and occupancy diagnostics.
- [x] Preserve separate evidence, confirmation and clock timestamps with SAN.
- [x] Prepare the controlled physical USB acceptance protocol.
- [ ] Run the protocol with independently measured physical move intervals. No new physical move or 30 FPS result was established by the static benchmark.
- [x] Final candidate passes typecheck, production build, 28 unit, six browser and four legacy Python tests.

## High-speed occupancy tracking

- [x] Persist the calibrated 64 square regions and move state. Keep reusable descriptors and alignment checks in the worker.
- [x] Prioritize changed squares and verify the complete board at least every 240 ms of processed-frame time, with a full pass after occlusion or alignment changes.
- [x] Confirm high-confidence ordinary moves after two matching clear observations. Preserve longer verification for uncertain observations and special moves.
- [x] Start Black's automatic clock from the first observed White move and preserve ordered camera evidence and clock handoffs.
- [x] Replay identical recorded USB stills against b02965e. Median work per frame fell from 4.15 to 2.97 ms with identical tested occupancy and SAN.
- [x] Run the production build, type check, 32 unit tests, six Chrome browser tests, and four legacy tracker tests.
- [ ] Run the controlled USB protocol on this build. Measure processed FPS, clean-move and special-move latency, rapid pairs and a complete game.
