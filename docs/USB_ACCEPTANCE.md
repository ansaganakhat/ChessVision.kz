# Controlled USB camera acceptance

Run the same protocol at 1280 × 960 and 2592 × 1944 if both fit the complete board. Use the actual USB camera plugged into the test computer. Keep the board, lighting, USB port and camera angle fixed. Close unrelated camera apps. Keep Chrome in the foreground and use the same browser version on every run.

## Setup

1. Record the application commit, browser version, USB camera label, track settings and lighting conditions.
2. Open the production URL or the authenticated preview. Choose the camera by name.
3. Calibrate each resolution independently. Verify all 64 squares with the rectified image, scan the empty board, then verify the starting position. Record any manual corner correction.
4. Enable automatic clocks. Use a known time control such as 5 + 2. Leave the clock unstarted for the first-move trial and verify that the first physical White move starts Black at its camera evidence time. Keep the browser clock and the physical clock separate when measuring.
5. For timing claims, use a separate camera at 120 FPS or higher to see the board and browser display together. Record a visible trial identifier. Keep this recording local. The 120 FPS clock gives roughly 8.3 ms timing granularity. If there is no independent recording, label the interval a browser-observed frame interval.

## Trials

| Case | Action | Evidence to retain |
| --- | --- | --- |
| Idle and throughput | Leave the verified position still for 60 seconds. Repeat three times per resolution. | Presented and processed FPS, starting and ending dropped counters, Canvas readback, vision time and the chosen transport. |
| Basic move and capture | From the start position play e4, d5, exd5. Repeat from a reset position. | Exactly three SAN entries, one white pawn at d5, 31 pieces, three clock handoffs and the exported PGN. |
| Castling, en passant and promotion | Use known legal FEN positions. Castle king first. Remove the captured en passant pawn. Underpromote to Knight. | One SAN record per move, correct resulting rights, no promotion SAN before selection, all four choices visible, one increment and one clock handoff. |
| Illegal move and occlusion | Hold an illegal move for two seconds, then restore it. Cover most of the board with an opaque sheet for two seconds, then uncover it without moving any pieces. | Zero SAN entries, zero clock handoffs and automatic recovery to the original position. |
| Rapid pairs | Perform at least 20 pairs at each target gap of 1,000, 750, 500 and 250 ms. Alternate who moves first. Include a capture in some pairs. | Measure actual gaps independently. Preserve the evidence time, confirmation time, SAN, and active clock from the JSON backup. Record every timeout, user confirmation and unexpected move. |
| Complete game | Record a full game from the starting position to a known conclusion. Include a second run with a refresh halfway through the game and resume tracking. | Compare every SAN and the final result with an independently kept scoresheet. Verify the clocks, PGN and post-game Stockfish review. |

For rapid trials, measure the gap from the last instant the first physical move is complete and the board is visible to the same point for the second move. Use a predeclared tolerance of ±10% for grouping trials, and keep off-target trials in the log as a separate result. Keep physically blocked intervals in the log. Log cases that needed manual confirmation separately from automatic successes. Verify that physically ambiguous trials add zero automatic moves until the operator intervenes.

## How to report

- Capture FPS measures browser-presented video frames. Processed FPS counts frames actually analyzed. Presentation gaps and worker skips are browser-side counts and do not measure frames lost before capture by the camera.
- Document camera motion to browser confirmation, clear stable position to confirmation, and clock handoff separately. The dashboard motion timer starts at the first detected motion frame. It does not replace the independent camera timestamps.
- For each test, report the measured resolution, successes and failures, latency median and p95, and exact or earliest qualifying interval. Report the uncertainty of the independent timestamps. A 30 FPS claim needs all three 60-second physical throughput trials to establish it. A rapid reliability claim needs measured qualifying gaps and the corresponding automatic success rate.
- Retain the Vercel commit, aggregate metrics, reference FEN/PGN and per-move JSON in the acceptance report. Share video only with the operator’s approval.
