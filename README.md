# ChessVision Pro

**An accuracy-first chess tournament control dashboard and local camera-tracking prototype.**

## Architecture

- `web/`: React + Vite dashboard, deployable to Vercel. Includes chess.js move rules, manual mode, demo games, PGN export, replay controls, status and diagnostics.
- `engine/`: Python + OpenCV local 2K USB camera calibration, 64-square occupancy estimation and a conservative `python-chess` move-state tracker.

The camera **runs locally**, not on Vercel. Camera input is never uploaded by this code. A publicly deployed frontend cannot directly connect to a local `ws://` camera engine because of browser mixed-content and network boundaries. Remote live use requires an authenticated `wss://` gateway, which is **not included** in this first version. The dashboard offers demo/manual use without it.

## Run dashboard locally

```bash
cd web
npm install
npm run dev
```

To deploy with Vercel, import the GitHub repository, set framework to **Vite**, root directory to **web**, build command to `npm run build`, output directory to `dist`. The repository can remain private while the website is public; protect Vercel deployments separately if needed.

## Run the local USB camera tracker

Windows with Python 3.11:

```bash
python -m venv .venv
.venv\Scripts\activate
pip install -r engine/requirements.txt
python -m unittest engine.test_tracking -v
python -m engine.run --camera 1
```

1. Mount the USB camera directly over the board, ensuring all 64 squares are visible and steady.
2. Click the four **outside board corners** in order: a8 → h8 → h1 → a1.
3. Remove **all pieces** and press `E` to capture the empty-board reference.
4. Set up the exact chess position (by default the standard starting position) and press `S`.
5. Press `Q` to quit or `R` to recalibrate. Verified moves are written to `session.pgn`.

The first prototype uses LAB-difference occupancy classification against a captured empty board, motion gating, stability filtering and legal-state matching. It does **not** recognize piece identity independently and therefore refuses ambiguous promotions. Strong illumination changes, similar-colored pieces, occlusion, camera movement and castling may require operator attention. A production-grade YOLO detector, frame timestamp buffering, manual move confirmation UI and secure gateway are upcoming work, not shipped features.

## Accuracy and safety

- **No 99% accuracy claim:** no annotated test video from this particular camera/board has been evaluated.
- Confidence values from legal-state matches are *not* calibrated probabilities.
- The tracker refuses ambiguous transitions rather than inventing moves.
- Stockfish analysis is planned as an **offline post-game** capability; the current dashboard labels it unavailable. Do not display engine recommendations to players during live rated games.
- Do **not** publish an unauthenticated camera or WebSocket endpoint on the Internet.
- `.gitignore` excludes sensitive environment files and model weights.

## Next validation milestones

- Capture and label 10+ games at the intended camera position, including fast capture, castling, en passant, promotion and occlusion.
- Add optional YOLO 12-class piece detection and confidence calibration.
- Measure per-move precision/recall, missed moves, false positives, latency percentiles and end-to-end PGN correctness.
- Add a cryptographically authenticated realtime relay for remote boards and role-based tournament access.

© ChessVision Pro. Developer preview — not certified as a tournament arbiter.

## Post-game Stockfish review

After a game, export `session.pgn` from the local tracker or the dashboard. With Stockfish installed separately:

```bash
python -m engine.analyze --pgn session.pgn --stockfish "C:/stockfish/stockfish.exe" --depth 12 --output analysis.json
```

The dashboard's **Analysis → Import analysis JSON** button displays scores, move categories and an evaluation graph when the report matches the current PGN move-by-move. The accuracy formula is an original illustrative centipawn-loss heuristic; it is **not** Chess.com's formula. Stockfish is never exposed to players during a live game.
