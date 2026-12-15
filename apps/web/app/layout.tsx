import '@fontsource-variable/archivo/wdth.css';
import './globals.css';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: { default: 'Blunderman: find where you lose at chess', template: '%s | Blunderman' },
  description:
    'Blunderman checks your Lichess or Chess.com games with Stockfish and shows the habits that cost you points: weak openings, time-trouble blunders, endgames and winning positions you let slip.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="page">
          <header className="site-header">
            <Link href="/" className="wordmark">
              Blunderman
            </Link>
            <nav className="site-nav" aria-label="Main">
              <Link href="/report/demo/sample">Sample report</Link>
              <Link href="/scan">Scan a game</Link>
            </nav>
          </header>
          <main>{children}</main>
          <footer className="site-footer">
            <span>
              Built by Dakshraj Bole.{' '}
              <a href="https://github.com/Daksh-Bole/Blunderman" target="_blank" rel="noreferrer">
                Source on GitHub
              </a>
            </span>
            <span>Engine analysis by Stockfish.</span>
          </footer>
        </div>
      </body>
    </html>
  );
}
