import Link from 'next/link';
import type { Moment } from '@/lib/api';
import { formatClock, moveLabel, sideName } from '@/lib/format';
import { Board } from './Board';
import styles from './MomentList.module.css';

interface MomentListProps {
  moments: Moment[];
  idPrefix: string;
  showClock?: boolean;
}

/** Positions from the player's own games: what they played in red, what was best in green. */
export function MomentList({ moments, idPrefix, showClock = false }: MomentListProps) {
  if (moments.length === 0) return null;
  return (
    <ul className={styles.list}>
      {moments.map((moment) => {
        const tone = moment.winLoss >= 20 ? 'blunder' : moment.winLoss >= 10 ? 'mistake' : 'inaccuracy';
        return (
          <li key={`${moment.gameId}-${moment.ply}`} className={styles.item}>
            <div className={styles.board}>
              <Board
                id={`${idPrefix}-${moment.gameId}-${moment.ply}`}
                fen={moment.fen}
                orientation={moment.color === 'w' ? 'white' : 'black'}
                showNotation={false}
                arrows={[
                  { uci: moment.playedUci, tone },
                  ...(moment.bestUci && moment.bestUci !== moment.playedUci ? [{ uci: moment.bestUci, tone: 'best' as const }] : []),
                ]}
              />
            </div>
            <p className={styles.caption}>
              <span className={`label-${tone}`}>{moveLabel(moment.moveNumber, moment.color, moment.played)}</span>
              {moment.best ? (
                <>
                  , best was <span className={styles.best}>{moment.best}</span>
                </>
              ) : null}
            </p>
            <p className="hint">
              {sideName(moment.color)}&apos;s win chance {Math.round(moment.winBefore)}% to {Math.round(moment.winAfter)}%
              {showClock && moment.timeLeftMs !== null ? ` with ${formatClock(moment.timeLeftMs)} left` : ''}.
            </p>
            <p className="hint">
              <Link href={`/game/${moment.gameId}?ply=${moment.ply}`}>Open the game at this move</Link>
            </p>
          </li>
        );
      })}
    </ul>
  );
}
