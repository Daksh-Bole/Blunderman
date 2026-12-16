# Blunderman

**Find where you lose at chess.** Blunderman downloads your games from Lichess or Chess.com, checks every move with Stockfish and tells you the habits that cost you points: the openings you score worst in, how your blunder rate climbs as your clock runs down, the phase of the game you play worst, and the winning positions you let slip. Then it turns your own mistakes into puzzles.

A setting on every report chooses which games it covers: your **last 100 games**, your **last 500 games**, or the games you played in the **last 3 months** (up to 500). Switching is instant when the games are already analysed; otherwise Blunderman downloads and analyses only the games it is missing.

Over-the-board players get the same report. Photograph or screenshot a board to read the position, or type the moves from a paper scoresheet, mistakes and all: a decoder that knows the rules of chess fixes the misread moves and turns them into a legal game.

**Try it: [blunderman.vercel.app](https://blunderman.vercel.app).** The online demo has no backend at all, so it costs nothing to host: enter a Lichess or Chess.com username and your browser downloads the games straight from the site, analyses them with Stockfish compiled to WebAssembly in Web Workers, and keeps the report in the browser. The [board scanner and scoresheet checker](https://blunderman.vercel.app/scan) run in the browser too, and so does the [sample report](https://blunderman.vercel.app/report/demo/sample). Only photos of a real board need the vision service, so run Blunderman on your computer for those ([below](#running-it-locally)).

![The Blunderman landing page: a real analysed game drawn as a black and white win-chance field, with the blunder marked in red](docs/screenshots/home.png)

## Measured results

Every number below was measured in this repository; the commands to reproduce them are at the end.

| What | Result |
| --- | --- |
| Game analysis speed | 80 blitz games (8,258 moves) analysed in 3 min 31 s on 2 CPU cores at 40,000 nodes per position |
| Analysis in the browser | 100 Lichess games analysed in 29 s on the live demo, from page load to finished report, in a Chromium browser on a 10-core computer (8 Web Workers, 20,000 nodes per position) |
| Position cache | Re-analysing the same 80 games takes 3.6 s; a third of all positions repeat across games and are searched once |
| Board screenshots, different renderer inside a fake web page | Board found in 300 of 300 pages; every square read correctly on all 300 boards |
| Board screenshots, 4 piece sets never seen in training | 99.6% of squares and 85.7% of whole boards read correctly |
| Scoresheet decoding (simulated recognizer, 9,586 moves) | First-guess accuracy of 91.5%, 83.3% and 67.8% becomes 99.6%, 98.4% and 94.4% after decoding |
| Tests | 133 automated tests: 99 core (20 of them hold the browser's board reader to the Python service), 8 end-to-end against real Postgres, Redis and Stockfish, 26 vision |

## What the report shows

![A report: ranked findings with plain-language explanations](docs/screenshots/report.png)

| Finding | How it is worked out |
| --- | --- |
| Openings that cost you | Score per opening family and colour, with a 95% Wilson interval. An opening is only called out when the whole interval sits below your overall score, so six unlucky games are not presented as a pattern. |
| What the clock does to you | Blunder rate with over 60, 30 to 60, 10 to 30 and under 10 seconds left, using the clock times recorded in each game. |
| Your weakest phase | Blunders per 100 moves in the opening, middlegame and endgame. Average accuracy hides rare disasters, so the blunder rate decides when there are enough blunders to compare. |
| Winning positions you let slip | Every game where you reached an 85% win chance, how many you won, and the move where each other one went wrong. |
| Missed chances | Moves where your opponent's error changed the verdict (say, from equal to winning) and your reply changed it straight back. |
| Your own puzzles | Positions from your games where you gave away a good position; find the move the engine wanted. |

Win chance and move accuracy use the formulas Lichess publishes at [lichess.org/page/accuracy](https://lichess.org/page/accuracy), so the numbers line up with what players already see there.

![Blunder rate by time left on the clock, with 95% ranges, and the positions behind it](docs/screenshots/clock.png)

The game viewer steps through every move: the field above the board is the game's win chance, the red arrow is the move played and the green arrow is the engine's choice.

![Game viewer with the win-chance field, a blunder arrow and the engine's best move](docs/screenshots/game.png)

## Scanning over-the-board games

**Boards from pictures.** A screenshot from any chess site, or a photo of a real board, goes to a Python service. It finds the board, reads each of the 64 squares with a small neural network, and shows the result on an editable board with the hard-to-read squares outlined. One click per square fixes anything it got wrong, and Stockfish analyses the position.

![A screenshot read into an editable board, analysed by Stockfish](docs/screenshots/scan-board.png)

**Moves from a scoresheet.** Type the moves as written. Handwriting is hard to read, so a recognizer, or a person typing, gives several guesses per move, and some are wrong: "Nt3" for Nf3, "Bb6" for Bb5, a capture written without the x. At any moment only about 30 moves are legal, and a wrong move usually makes the next few impossible. The decoder runs a beam search over the whole game, scores every legal move against the guesses with an edit distance where common handwriting confusions are cheap, and returns the most likely legal game. Moves that could not be read at all are inferred from the moves that follow: the search keeps every candidate that fits equally well, up to 60 partial games, and merges move orders that reach the same position, until a later move rules candidates out. The decoder exists twice, in Python for the vision service and in TypeScript in `packages/core`, so the web app can check typed moves in the browser; both pass the same test cases.

![A typed scoresheet with misread moves corrected in green and a guess in orange](docs/screenshots/scoresheet.png)

## How it works

```mermaid
flowchart LR
  web["Web app<br/>Next.js"] -->|REST and live progress| api["API server<br/>Fastify"]
  api -->|games| lichess["Lichess and<br/>Chess.com APIs"]
  api -->|image or moves| vision["Vision service<br/>FastAPI, ONNX Runtime"]
  api -->|jobs| queue[("Redis<br/>BullMQ")]
  queue --> worker["Analysis worker<br/>Stockfish pool"]
  worker -->|evaluations| db[("PostgreSQL")]
  api -->|reports, games| db
```

1. **Import.** The worker streams a player's games from the Lichess export (NDJSON, with clocks and openings) or walks Chess.com's monthly archives, retrying politely on rate limits. Re-imports only fetch games newer than the last one stored. Importing for a report setting (`POST /api/imports` with `scope` set to `last100`, `last500` or `months3`) fetches that setting's whole range instead, and the player's row records how far back the stored games are known to be complete.
2. **Analyse.** Every position goes to a pool of Stockfish processes over UCI, one per CPU core. Results are cached in Postgres by position, so openings that repeat across games, and across players, are searched once.
3. **Report.** Per-move win chance, accuracy, labels and game phase feed the report builder in `packages/core`, which is pure TypeScript and unit tested on constructed games with known answers. Reports, puzzles and game lists take the same `scope`, are built from the stored games for that setting, and say whether the stored games cover it (`packages/core/src/scope.ts` decides, from what each download asked for and got back).
4. **Watch.** Progress streams to the browser over server-sent events while the job runs.

**In the browser.** The online demo runs the same pipeline with no server. `packages/core` has a browser entry point (everything except the Node engine process), the page fetches games from Lichess and Chess.com directly (both APIs allow cross-origin requests), and Stockfish 19's lite single-threaded WebAssembly build runs in one Web Worker per CPU core, behind the same engine pool and UCI parsing the server uses. It searches 20,000 nodes per position instead of 40,000, as WebAssembly is slower than native code. Games go to IndexedDB, with what each download covered and a position cache, so a report for any setting is built from the stored games and analysing again only searches new games and positions. The engine files are GPL-licensed; see `apps/web/public/stockfish/README.txt`.

Screenshots are read in the browser by a TypeScript port of the vision service (`packages/core/src/vision`): the same board finder, and the square network's forward pass written out in plain TypeScript, with no ML runtime. `python -m blunderman_vision.export_web` writes the network's weights for it (650 KB) and test pictures with the Python service's answers; on those pictures the port finds the same boards and positions, with square probabilities within 0.00001 of ONNX Runtime's. It reads a board in about 1.5 s in a Web Worker on a 2-core machine.

### Board recognition

- **Training data:** 1,400 synthetic boards (89,600 squares) drawn from 16 Lichess piece sets with a dozen board themes and invented colours. The boards add move highlights, coordinates, flipped orientation and screenshot damage: rescaling, blur, colour shifts and JPEG compression. Each square crop is jittered by a few pixels so the model copes with a grid found slightly off.
- **Model:** a 163k-parameter CNN trained in PyTorch for 8 epochs (14 minutes on 2 CPU cores), exported to ONNX (640 KB). The service runs it with ONNX Runtime and needs no PyTorch.
- **Finding the board:** along a boundary between two columns of squares, the colour flips light-to-dark on some rows and dark-to-light on others, while ordinary page edges flip one way. Multiplying the summed positive and negative gradients lights up the seven internal grid lines. Every candidate grid, including ones shifted by a square, is then checked against the checkerboard pattern itself, so text near the board cannot pull the grid off by one row.
- **Clean-up:** exactly one king per side and no pawns on the first or last rank, using each square's next most likely reading. The orientation is guessed from where the white pieces sit.
- **Photos:** the board's four corners are found from its outline and the board is warped flat. If that fails, the corners can be passed in.

## Running it locally

You need Node 22, PostgreSQL 16, Redis 7 and Stockfish. Python 3.13 is only needed for scanning.

```bash
git clone https://github.com/Daksh-Bole/Blunderman.git
cd Blunderman
npm install
npm run build -w @blunderman/core
createdb blunderman
npm run migrate

npm run dev:api      # API on :4000
npm run dev:worker   # analysis worker (in a second terminal)
npm run dev:web      # web app on :3000 (in a third terminal)
```

The sample report at `/report/demo/sample` needs no database: its report, games and puzzles are static files in `apps/web/public/demo`. After changing the analysis or report code, rebuild them:

```bash
npm run sample:seed -w @blunderman/server     # analyse the 80 sample games into Postgres
npm run sample:export -w @blunderman/server   # write the report, games and puzzles to apps/web/public/demo
```

Turn on scanning:

```bash
cd services/vision
pip install -r requirements.txt
uvicorn blunderman_vision.api:app --port 8000
# and start the API with VISION_URL=http://localhost:8000
```

Or run everything in Docker with `docker compose up --build` and open http://localhost:3000.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgres://postgres@localhost:5432/blunderman` | PostgreSQL connection |
| `REDIS_URL` | `redis://localhost:6379` | Job queue |
| `STOCKFISH_PATH` | `/usr/games/stockfish` | Engine binary (Homebrew: `/opt/homebrew/bin/stockfish`) |
| `ENGINE_POOL_SIZE` | one per CPU core | Stockfish processes per worker |
| `ENGINE_NODES` | `40000` | Search budget per position |
| `MAX_GAMES_PER_IMPORT` | `100` | Games fetched per import |
| `VISION_URL` | unset | Vision service; scanning is off without it |
| `CORS_ORIGINS` | `http://localhost:3000` | Origins allowed to call the API directly |
| `API_URL` (web) | `http://localhost:4000` | Where the web app proxies `/api` requests |
| `NEXT_PUBLIC_DEMO_MODE` (web) | unset | `1` builds the online demo, which needs no backend: imports are analysed in the browser; on by default on Vercel when `API_URL` is unset |

## Tests

```bash
npm test -w @blunderman/core
TEST_DATABASE_URL=postgres://postgres@localhost:5432/blunderman_test \
TEST_REDIS_URL=redis://localhost:6379/1 npm test -w @blunderman/server
cd services/vision && pip install -r requirements-dev.txt && python -m pytest
```

The server test runs the real API and a real BullMQ worker against Postgres, Redis and Stockfish. Only the Lichess download is replaced with fixture games. CI runs all three suites, builds the web app and builds every Docker image.

## Reproducing the numbers

```bash
# 80 synthetic games, then the timed analysis (prints the duration)
npm run sample:generate -w @blunderman/server -- --games 80 --seed 1858 --out sample/sample-games.json
npm run sample:seed -w @blunderman/server

# board recognition: train, then measure on unseen piece sets and another renderer
cd services/vision
pip install -r requirements-train.txt
python -m blunderman_vision.train --boards 1400 --epochs 8
python -m blunderman_vision.evaluate --boards 300

# scoresheet decoder on simulated recognizer errors
python -m blunderman_vision.simulate

# weights and test pictures for the browser's board reader, then the parity tests
python -m blunderman_vision.export_web --fixtures 6
cd ../.. && npm test -w @blunderman/core
```

The browser timing is the time from opening https://blunderman.vercel.app/report/lichess/DrNykterstein?analyse=1 to the finished report, with an empty position cache.

## Limitations

- **The sample report runs on synthetic games.** Stockfish plays both sides from an opening book, with simulated blitz clocks and deliberately planted weaknesses, so the report has real patterns to find. Imports from Lichess and Chess.com use the live APIs. The sample player was given a weak Caro-Kann, worse endgames and panic in time trouble. The report found the endgame and clock patterns and did not flag the Caro-Kann (32% against 38% overall in 14 games is not conclusive). It did flag the London System (listed under its family, the Queen's Pawn Game), where the sample player scored 2 wins in 16 games. That weakness was not planted; it is a side effect of how the sample games were generated.
- **Handwriting is not read from photos yet.** The decoder works today on typed moves and on any recognizer's guesses, but no handwriting model is trained in this repository. Its numbers come from a simulated recognizer, and real handwriting errors will differ. The next step is a recognizer trained on the [Handwritten Chess Scoresheet dataset](https://sites.google.com/view/chess-scoresheet-dataset).
- **Real-board photos are experimental.** The square model is trained on digital boards, so photos are flattened from their corners and then usually need a few squares fixed by hand. A model trained on [ChessReD](https://data.4tu.nl/datasets/99b5c721-280b-450b-b058-b2900b69a90f), a dataset of 10,800 phone photos of real boards, would close the gap.

## Built with

TypeScript, Node.js, Fastify, BullMQ, PostgreSQL, Redis, Next.js and React, chess.js, react-chessboard, Python, FastAPI, PyTorch, ONNX Runtime, OpenCV and python-chess. Engine analysis by [Stockfish](https://stockfishchess.org), run as a separate process on the server and as [Stockfish.js](https://github.com/nmrugg/stockfish.js) in Web Workers in the online demo.

Piece artwork used to generate training data comes from the [Lichess piece sets](https://github.com/lichess-org/lila/tree/master/public/piece), downloaded at training time and not included here. The vision service depends on python-chess, which is GPL-3.0 licensed, and the Stockfish.js files in `apps/web/public/stockfish` are GPL-3.0 licensed. The rest of this repository is MIT licensed.
