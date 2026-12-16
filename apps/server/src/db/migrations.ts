import type { Pool } from 'pg';

/** Schema changes, applied in order and recorded in schema_migrations. Never edit one that has shipped. */
export const migrations: { id: string; sql: string }[] = [
  {
    id: '001_init',
    sql: `
create table players (
  id bigserial primary key,
  platform text not null check (platform in ('lichess', 'chesscom', 'demo')),
  username text not null,
  display_name text not null,
  created_at timestamptz not null default now(),
  last_import_at timestamptz
);
create unique index players_platform_username on players (platform, lower(username));

create table games (
  id bigserial primary key,
  player_id bigint not null references players(id) on delete cascade,
  source text not null check (source in ('lichess', 'chesscom', 'scan', 'demo')),
  source_id text not null,
  url text,
  played_at timestamptz,
  rated boolean not null default false,
  speed text not null default 'unknown',
  time_initial integer,
  time_increment integer,
  player_color char(1) not null check (player_color in ('w', 'b')),
  white_name text not null,
  white_rating integer,
  black_name text not null,
  black_rating integer,
  result text not null check (result in ('1-0', '0-1', '1/2-1/2')),
  eco text,
  opening_name text,
  pgn text not null,
  analysis_status text not null default 'pending' check (analysis_status in ('pending', 'done', 'failed')),
  analysis_error text,
  accuracy real,
  analysed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (player_id, source, source_id)
);
create index games_player_played on games (player_id, played_at desc nulls last);
create index games_pending on games (player_id) where analysis_status = 'pending';

create table moves (
  game_id bigint not null references games(id) on delete cascade,
  ply smallint not null,
  move_number smallint not null,
  color char(1) not null,
  san text not null,
  uci text not null,
  fen_before text not null,
  fen_after text not null,
  clock_ms integer,
  time_left_before_ms integer,
  eval_before_cp integer,
  eval_before_mate smallint,
  eval_after_cp integer,
  eval_after_mate smallint,
  best_uci text,
  best_san text,
  win_before real not null,
  win_after real not null,
  win_loss real not null,
  accuracy real not null,
  label text not null,
  phase text not null,
  primary key (game_id, ply)
);

create table position_evals (
  fen_key text primary key,
  cp integer,
  mate smallint,
  best_uci text,
  depth smallint not null,
  nodes integer not null,
  updated_at timestamptz not null default now()
);

create table reports (
  player_id bigint primary key references players(id) on delete cascade,
  report jsonb not null,
  puzzles jsonb not null,
  games_count integer not null,
  generated_at timestamptz not null default now()
);
`,
  },
  {
    // What is known about a player's stored history, so a report setting (last 100 or 500
    // games, last three months) can tell whether it needs to download more games.
    id: '002_history_coverage',
    sql: `
alter table players add column covered_since timestamptz;
alter table players add column history_complete boolean not null default false;
`,
  },
];

const LOCK_ID = 7_271_858;

/** Applies pending migrations. Safe to call from the API and the worker at once: an advisory lock serialises them. */
export async function migrate(pool: Pool): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_ID]);
    await client.query('create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())');
    const { rows } = await client.query<{ id: string }>('select id from schema_migrations');
    const done = new Set(rows.map((row) => row.id));
    for (const migration of migrations) {
      if (done.has(migration.id)) continue;
      await client.query('begin');
      try {
        await client.query(migration.sql);
        await client.query('insert into schema_migrations (id) values ($1)', [migration.id]);
        await client.query('commit');
        applied.push(migration.id);
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    }
  } finally {
    await client.query('select pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
    client.release();
  }
  return applied;
}
