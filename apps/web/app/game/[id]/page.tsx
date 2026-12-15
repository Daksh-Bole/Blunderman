import { notFound } from 'next/navigation';
import { GameView } from '@/components/GameView';
import { isGameId } from '@/lib/demo';

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ply?: string }>;
}

export const metadata = { title: 'Game' };

export default async function GamePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { ply } = await searchParams;
  if (!isGameId(id)) notFound();
  const initialPly = ply && /^\d+$/.test(ply) ? Number(ply) : null;
  return <GameView id={id} initialPly={initialPly} />;
}
