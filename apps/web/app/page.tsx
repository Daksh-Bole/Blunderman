import Link from 'next/link';
import { EvalField } from '@/components/EvalField';
import { ImportForm } from '@/components/ImportForm';
import { HERO_GAME } from '@/lib/hero-game';
import styles from './page.module.css';

const FINDINGS = [
  {
    title: 'Openings that cost you',
    text: 'Your score in each opening family, with a confidence range, so a bad week in one line does not look like a pattern.',
    example: "As White, the sample player scores 13% in the Queen's Pawn Game (16 games), against 38% overall.",
  },
  {
    title: 'What the clock does to you',
    text: 'Your blunder rate with over a minute left, compared with 30, 10 and fewer seconds.',
    example: 'With 10 to 30 seconds left, the sample player blunders 2.5 times as often.',
  },
  {
    title: 'Your weakest phase',
    text: 'Opening, middlegame or endgame: where your blunders and inaccuracies pile up.',
    example: 'The sample player blunders 1.72 times per 100 endgame moves, against 0.94 in the middlegame.',
  },
  {
    title: 'Winning positions you let slip',
    text: 'Every game where you reached a clearly winning position, and the move where it went wrong.',
    example: 'The sample player won 24 of the 35 games where they were winning.',
  },
  {
    title: 'Puzzles from your own games',
    text: 'The positions where you went wrong, set as puzzles: find the move you missed.',
    example: null,
  },
];

export default function Home() {
  const { blunder } = HERO_GAME;
  return (
    <>
      <section className={styles.hero}>
        <div className={styles.intro}>
          <h1>Find where you lose at chess.</h1>
          <p className={styles.pitch}>
            Blunderman downloads your games from Lichess or Chess.com, checks every move with Stockfish and shows you the habits that cost you
            points.
          </p>
          <ImportForm />
        </div>
        <div className={styles.field}>
          <EvalField
            whiteWins={HERO_GAME.whiteWins}
            height={220}
            animate
            showSides
            markers={[{ index: blunder.index, tone: 'blunder', label: `${blunder.moveNumber}. ${blunder.san}?? ${blunder.winBefore}% to ${blunder.winAfter}%` }]}
            label={`White's win chance through a sample game. On move ${blunder.moveNumber} White plays ${blunder.san} and falls from ${blunder.winBefore}% to ${blunder.winAfter}%.`}
          />
          <p className={styles.fieldNote}>
            One sample game, move by move. White is winning until move {blunder.moveNumber}, then plays {blunder.san} instead of {blunder.best}.
            Blunderman finds moments like this across all your games and looks for the pattern behind them.
          </p>
        </div>
      </section>

      <section className={styles.findings} aria-labelledby="what-you-get">
        <h2 id="what-you-get">What your report shows</h2>
        <dl className={styles.list}>
          {FINDINGS.map((finding) => (
            <div key={finding.title} className={styles.item}>
              <dt>{finding.title}</dt>
              <dd>
                <p>{finding.text}</p>
                {finding.example && <p className={styles.example}>{finding.example}</p>}
              </dd>
            </div>
          ))}
        </dl>
        <p>
          <Link href="/report/demo/sample">Open the full sample report</Link>
          <span className="hint"> (80 synthetic blitz games played by Stockfish with a planted set of weaknesses)</span>
        </p>
      </section>

      <section className={styles.otb} aria-labelledby="otb">
        <h2 id="otb">Played over the board?</h2>
        <p>
          Tournament games live on paper. Photograph a board to analyse the position, or type the moves from your scoresheet: Blunderman checks
          every move for legality, fixes the ones that were misread, and adds the game to your report.
        </p>
        <p>
          <Link href="/scan" className="button quiet">
            Scan a game
          </Link>
        </p>
      </section>
    </>
  );
}
