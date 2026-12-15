import Link from 'next/link';
import type { ReactNode } from 'react';
import { RUN_LOCALLY_URL, SAMPLE_REPORT_PATH } from '@/lib/demo';
import styles from './DemoNote.module.css';

/** Explains what the hosted demo can't do, and where to go instead. */
export function DemoNote({ children, showSample = true }: { children: ReactNode; showSample?: boolean }) {
  return (
    <div className={styles.note} role="status">
      <p>{children}</p>
      <p className={styles.links}>
        {showSample && <Link href={SAMPLE_REPORT_PATH}>Open the sample report</Link>}
        <a href={RUN_LOCALLY_URL} target="_blank" rel="noreferrer">
          Run Blunderman on your computer
        </a>
      </p>
    </div>
  );
}
