import { notFound } from 'next/navigation';
import { GameView } from '@/components/GameView';

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ply?: string }>;
}

export const metadata = { title: 'Game' };

export default async function GamePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { ply } = await searchParams;
  const gameId = Number(id);
  if (!Number.isInteger(gameId) || gameId < 1) notFound();
  const initialPly = ply && /^\d+$/.test(ply) ? Number(ply) : null;
  return <GameView id={gameId} initialPly={initialPly} />;
}
