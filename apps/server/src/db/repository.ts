import pg from 'pg';
import {
  NO_COVERAGE,
  scoreFor,
  type HistoryCoverage,
  type AnalyzedGame,
  type AnalyzedMove,
  type Color,
  type EvalCache,
  type GameResult,
  type ImportedGame,
  type MoveLabel,
  type Phase,
  type PositionEval,
  type Puzzle,
  type WeaknessReport,
} from '@blunderman/core';

export type PlatformId = 'lichess' | 'chesscom' | 'demo';

export interface PlayerRow {
  id: number;
  platform: PlatformId;
  username: string;
  displayName: string;
  createdAt: string;
  lastImportAt: string | null;
}

export interface GameSummary {
  id: number;
  source: string;
  url: string | null;
  playedAt: string | null;
  speed: string;
  playerColor: Color;
  opponentName: string;
  opponentRating: number | null;
  result: GameResult;
  score: number | null;
  openingName: string | null;
  eco: string | null;
  analysisStatus: 'pending' | 'done' | 'failed';
  accuracy: number | null;
}

export interface GameDetail extends GameSummary {
  white: { name: string; rating: number | null };
  black: { name: string; rating: number | null };
  pgn: string;
  moves: AnalyzedMove[];
}

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}

const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));

function mapPlayer(row: Record<string, unknown>): PlayerRow {
  return {
    id: Number(row.id),
    platform: row.platform as PlatformId,
    username: row.username as string,
    displayName: row.display_name as string,
    createdAt: (row.created_at as Date).toISOString(),
    lastImportAt: row.last_import_at ? (row.last_import_at as Date).toISOString() : null,
  };
}

function mapSummary(row: Record<string, unknown>): GameSummary {
  const playerColor = row.player_color as Color;
  const result = row.result as GameResult;
  return {
    id: Number(row.id),
    source: row.source as string,
    url: (row.url as string | null) ?? null,
    playedAt: row.played_at ? (row.played_at as Date).toISOString() : null,
    speed: row.speed as string,
    playerColor,
    opponentName: (playerColor === 'w' ? row.black_name : row.white_name) as string,
    opponentRating: num(playerColor === 'w' ? row.black_rating : row.white_rating),
    result,
    score: scoreFor(result, playerColor),
    openingName: (row.opening_name as string | null) ?? null,
    eco: (row.eco as string | null) ?? null,
    analysisStatus: row.analysis_status as GameSummary['analysisStatus'],
    accuracy: num(row.accuracy),
  };
}

function mapMove(row: Record<string, unknown>): AnalyzedMove {
  return {
    ply: Number(row.ply),
    moveNumber: Number(row.move_number),
    color: row.color as Color,
    san: row.san as string,
    uci: row.uci as string,
    fenBefore: row.fen_before as string,
    fenAfter: row.fen_after as string,
    clockMs: num(row.clock_ms),
    timeLeftBeforeMs: num(row.time_left_before_ms),
    evalBefore: { cp: num(row.eval_before_cp), mate: num(row.eval_before_mate) },
    evalAfter: { cp: num(row.eval_after_cp), mate: num(row.eval_after_mate) },
    bestUci: (row.best_uci as string | null) ?? null,
    bestSan: (row.best_san as string | null) ?? null,
    winBefore: Number(row.win_before),
    winAfter: Number(row.win_after),
    winLoss: Number(row.win_loss),
    accuracy: Number(row.accuracy),
    label: row.label as MoveLabel,
    phase: row.phase as Phase,
  };
}

const MOVE_COLUMNS = [
  'game_id', 'ply', 'move_number', 'color', 'san', 'uci', 'fen_before', 'fen_after', 'clock_ms',
  'time_left_before_ms', 'eval_before_cp', 'eval_before_mate', 'eval_after_cp', 'eval_after_mate',
  'best_uci', 'best_san', 'win_before', 'win_after', 'win_loss', 'accuracy', 'label', 'phase',
] as const;

/** Builds "($1, $2, ...), ($n, ...)" for a multi-row insert. */
function placeholders(rows: number, columns: number): string {
  const groups: string[] = [];
  for (let r = 0; r < rows; r++) {
    const cells = Array.from({ length: columns }, (_, c) => `$${r * columns + c + 1}`);
    groups.push(`(${cells.join(', ')})`);
  }
  return groups.join(', ');
}

export class Repository {
  constructor(readonly pool: pg.Pool) {}

  async upsertPlayer(platform: PlatformId, username: string): Promise<PlayerRow> {
    const { rows } = await this.pool.query(
      `insert into players (platform, username, display_name) values ($1, lower($2), $2)
       on conflict (platform, lower(username)) do update set display_name = players.display_name
       returning *`,
      [platform, username],
    );
    return mapPlayer(rows[0]);
  }

  async findPlayer(platform: string, username: string): Promise<PlayerRow | null> {
    const { rows } = await this.pool.query('select * from players where platform = $1 and lower(username) = lower($2)', [
      platform,
      username,
    ]);
    return rows[0] ? mapPlayer(rows[0]) : null;
  }

  async getPlayerById(id: number): Promise<PlayerRow | null> {
    const { rows } = await this.pool.query('select * from players where id = $1', [id]);
    return rows[0] ? mapPlayer(rows[0]) : null;
  }

  async markImported(playerId: number): Promise<void> {
    await this.pool.query('update players set last_import_at = now() where id = $1', [playerId]);
  }

  async getCoverage(playerId: number): Promise<HistoryCoverage> {
    const { rows } = await this.pool.query<{ covered_since: Date | null; history_complete: boolean }>(
      'select covered_since, history_complete from players where id = $1',
      [playerId],
    );
    const row = rows[0];
    if (!row) return NO_COVERAGE;
    return { complete: row.history_complete, since: row.history_complete ? 0 : (row.covered_since?.getTime() ?? null) };
  }

  async setCoverage(playerId: number, coverage: HistoryCoverage): Promise<void> {
    await this.pool.query('update players set covered_since = $2, history_complete = $3 where id = $1', [
      playerId,
      coverage.since === null ? null : new Date(coverage.since),
      coverage.complete,
    ]);
  }

  /** When each stored game was played, newest first. */
  async gameTimes(playerId: number): Promise<{ playedAt: Date }[]> {
    const { rows } = await this.pool.query<{ played_at: Date }>(
      'select played_at from games where player_id = $1 and played_at is not null order by played_at desc',
      [playerId],
    );
    return rows.map((row) => ({ playedAt: row.played_at }));
  }

  /** Newest game already stored from this source, so the next import only asks for newer ones. */
  async latestPlayedAt(playerId: number, source: string): Promise<Date | null> {
    const { rows } = await this.pool.query('select max(played_at) as latest from games where player_id = $1 and source = $2', [
      playerId,
      source,
    ]);
    return (rows[0]?.latest as Date | null) ?? null;
  }

  /** Stores imported games, skipping ones already present. Returns how many were new. */
  async insertGames(playerId: number, username: string, games: ImportedGame[]): Promise<number> {
    let inserted = 0;
    const me = username.toLowerCase();
    for (const game of games) {
      if (game.result === '*') continue;
      const playerColor: Color | null =
        game.white.name.toLowerCase() === me ? 'w' : game.black.name.toLowerCase() === me ? 'b' : null;
      if (!playerColor) continue;
      const { rowCount } = await this.pool.query(
        `insert into games (player_id, source, source_id, url, played_at, rated, speed, time_initial, time_increment,
           player_color, white_name, white_rating, black_name, black_rating, result, eco, opening_name, pgn)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         on conflict (player_id, source, source_id) do nothing`,
        [
          playerId, game.source, game.sourceId, game.url, game.playedAt, game.rated, game.speed,
          game.timeControl?.initial ?? null, game.timeControl?.increment ?? null, playerColor,
          game.white.name, game.white.rating, game.black.name, game.black.rating, game.result,
          game.eco, game.openingName, game.pgn,
        ],
      );
      inserted += rowCount ?? 0;
    }
    return inserted;
  }

  async pendingGames(playerId: number, limit = 1000): Promise<{ id: number; pgn: string; playerColor: Color }[]> {
    const { rows } = await this.pool.query(
      `select id, pgn, player_color from games where player_id = $1 and analysis_status = 'pending'
       order by played_at desc nulls last limit $2`,
      [playerId, limit],
    );
    return rows.map((row) => ({ id: Number(row.id), pgn: row.pgn as string, playerColor: row.player_color as Color }));
  }

  async saveAnalysis(gameId: number, moves: AnalyzedMove[], accuracy: number | null): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query('delete from moves where game_id = $1', [gameId]);
      const chunkSize = 200;
      for (let start = 0; start < moves.length; start += chunkSize) {
        const chunk = moves.slice(start, start + chunkSize);
        const values = chunk.flatMap((m) => [
          gameId, m.ply, m.moveNumber, m.color, m.san, m.uci, m.fenBefore, m.fenAfter, m.clockMs,
          m.timeLeftBeforeMs, m.evalBefore.cp, m.evalBefore.mate, m.evalAfter.cp, m.evalAfter.mate,
          m.bestUci, m.bestSan, m.winBefore, m.winAfter, m.winLoss, m.accuracy, m.label, m.phase,
        ]);
        await client.query(
          `insert into moves (${MOVE_COLUMNS.join(', ')}) values ${placeholders(chunk.length, MOVE_COLUMNS.length)}`,
          values,
        );
      }
      await client.query(
        `update games set analysis_status = 'done', analysis_error = null, accuracy = $2, analysed_at = now() where id = $1`,
        [gameId, accuracy],
      );
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    } finally {
      client.release();
    }
  }

  async markFailed(gameId: number, message: string): Promise<void> {
    await this.pool.query(`update games set analysis_status = 'failed', analysis_error = $2 where id = $1`, [gameId, message.slice(0, 500)]);
  }

  /** The player's analysed games, newest first, in the shape the report builder needs. */
  async loadAnalyzedGames(playerId: number, limit = 500): Promise<AnalyzedGame[]> {
    const { rows: gameRows } = await this.pool.query(
      `select * from games where player_id = $1 and analysis_status = 'done' order by played_at desc nulls last limit $2`,
      [playerId, limit],
    );
    if (gameRows.length === 0) return [];
    const ids = gameRows.map((row) => Number(row.id));
    const { rows: moveRows } = await this.pool.query('select * from moves where game_id = any($1) order by game_id, ply', [ids]);
    const movesByGame = new Map<number, AnalyzedMove[]>();
    for (const row of moveRows) {
      const id = Number(row.game_id);
      const list = movesByGame.get(id) ?? [];
      list.push(mapMove(row));
      movesByGame.set(id, list);
    }
    return gameRows.map((row) => {
      const summary = mapSummary(row);
      return {
        id: String(summary.id),
        url: summary.url,
        playedAt: summary.playedAt,
        playerColor: summary.playerColor,
        result: summary.result,
        eco: summary.eco,
        openingName: summary.openingName,
        speed: summary.speed,
        opponentName: summary.opponentName,
        opponentRating: summary.opponentRating,
        accuracy: summary.accuracy,
        moves: movesByGame.get(summary.id) ?? [],
      };
    });
  }

  async countGames(playerId: number): Promise<{ total: number; analysed: number; pending: number; failed: number }> {
    const { rows } = await this.pool.query(
      `select count(*)::int as total,
              count(*) filter (where analysis_status = 'done')::int as analysed,
              count(*) filter (where analysis_status = 'pending')::int as pending,
              count(*) filter (where analysis_status = 'failed')::int as failed
       from games where player_id = $1`,
      [playerId],
    );
    return rows[0] as { total: number; analysed: number; pending: number; failed: number };
  }

  async listGames(playerId: number, limit: number, offset: number): Promise<GameSummary[]> {
    const { rows } = await this.pool.query(
      `select id, source, url, played_at, speed, player_color, white_name, white_rating, black_name, black_rating,
              result, opening_name, eco, analysis_status, accuracy
       from games where player_id = $1 order by played_at desc nulls last, id desc limit $2 offset $3`,
      [playerId, limit, offset],
    );
    return rows.map(mapSummary);
  }

  async getGame(gameId: number): Promise<GameDetail | null> {
    const { rows } = await this.pool.query('select * from games where id = $1', [gameId]);
    const row = rows[0];
    if (!row) return null;
    const { rows: moveRows } = await this.pool.query('select * from moves where game_id = $1 order by ply', [gameId]);
    return {
      ...mapSummary(row),
      white: { name: row.white_name, rating: num(row.white_rating) },
      black: { name: row.black_name, rating: num(row.black_rating) },
      pgn: row.pgn,
      moves: moveRows.map(mapMove),
    };
  }

  async saveReport(playerId: number, report: WeaknessReport, puzzles: Puzzle[]): Promise<void> {
    await this.pool.query(
      `insert into reports (player_id, report, puzzles, games_count, generated_at) values ($1, $2, $3, $4, now())
       on conflict (player_id) do update set report = excluded.report, puzzles = excluded.puzzles,
         games_count = excluded.games_count, generated_at = now()`,
      [playerId, JSON.stringify(report), JSON.stringify(puzzles), report.sample.games],
    );
  }

  async getReport(playerId: number): Promise<{ report: WeaknessReport; puzzles: Puzzle[]; generatedAt: string } | null> {
    const { rows } = await this.pool.query('select report, puzzles, generated_at from reports where player_id = $1', [playerId]);
    const row = rows[0];
    if (!row) return null;
    return { report: row.report as WeaknessReport, puzzles: row.puzzles as Puzzle[], generatedAt: (row.generated_at as Date).toISOString() };
  }
}

/** Engine results shared by every worker and every player, keyed by position. */
export class PgEvalCache implements EvalCache {
  constructor(private readonly pool: pg.Pool) {}

  async getMany(keys: string[]): Promise<Map<string, PositionEval>> {
    const found = new Map<string, PositionEval>();
    if (keys.length === 0) return found;
    const { rows } = await this.pool.query('select * from position_evals where fen_key = any($1)', [keys]);
    for (const row of rows) {
      found.set(row.fen_key as string, {
        evaluation: { cp: num(row.cp), mate: num(row.mate) },
        bestUci: (row.best_uci as string | null) ?? null,
        depth: Number(row.depth),
        nodes: Number(row.nodes),
      });
    }
    return found;
  }

  async setMany(entries: Map<string, PositionEval>): Promise<void> {
    const list = [...entries];
    const columns = 6;
    for (let start = 0; start < list.length; start += 500) {
      const chunk = list.slice(start, start + 500);
      const values = chunk.flatMap(([key, value]) => [
        key, value.evaluation.cp, value.evaluation.mate, value.bestUci, value.depth, value.nodes,
      ]);
      await this.pool.query(
        `insert into position_evals (fen_key, cp, mate, best_uci, depth, nodes) values ${placeholders(chunk.length, columns)}
         on conflict (fen_key) do update set cp = excluded.cp, mate = excluded.mate, best_uci = excluded.best_uci,
           depth = excluded.depth, nodes = excluded.nodes, updated_at = now()
         where excluded.nodes > position_evals.nodes`,
        values,
      );
    }
  }
}
