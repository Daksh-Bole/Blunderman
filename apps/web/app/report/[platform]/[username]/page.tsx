import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReportView } from '@/components/ReportView';
import { isReportScope } from '@/lib/scope';
import type { ReportPlatform } from '@/lib/api';

const PLATFORMS: ReportPlatform[] = ['lichess', 'chesscom', 'demo'];

interface Props {
  params: Promise<{ platform: string; username: string }>;
  searchParams: Promise<{ job?: string; analyse?: string; scope?: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { platform, username } = await params;
  if (platform === 'demo') return { title: 'Sample report' };
  return { title: `${decodeURIComponent(username)}'s report` };
}

export default async function ReportPage({ params, searchParams }: Props) {
  const { platform, username } = await params;
  const { job, analyse, scope } = await searchParams;
  if (!PLATFORMS.includes(platform as ReportPlatform)) notFound();
  return (
    <ReportView
      platform={platform as ReportPlatform}
      username={decodeURIComponent(username)}
      jobId={job ?? null}
      analyse={analyse === '1'}
      scope={isReportScope(scope) ? scope : null}
    />
  );
}
