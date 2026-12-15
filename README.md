# Blunderman

**Find where you lose at chess.** Blunderman pulls your games from Lichess or Chess.com, runs every position through Stockfish, and tells you the patterns that cost you games: the openings you score worst in, how your blunder rate climbs as your clock runs down, which phase of the game you play worst, and the winning positions you fail to convert.

Over-the-board players get the same report: photograph a board or a handwritten scoresheet and Blunderman turns it into a game it can analyse.

> Work in progress. The README will carry measured numbers as each phase lands.

## Repository layout

| Path | What lives there |
| --- | --- |
| `packages/core` | Pure TypeScript chess logic: PGN parsing, win chance and accuracy, the weakness report, importers, the Stockfish wrapper |
| `apps/server` | Fastify API and the BullMQ analysis worker, backed by PostgreSQL and Redis |
| `apps/web` | Next.js dashboard |
| `services/vision` | Python service: board image to position, scoresheet to game |

## License

MIT
