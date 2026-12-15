import path from 'node:path';
import type { NextConfig } from 'next';

const API_URL = process.env.API_URL;

// The online demo runs without the API: the sample report is static and imports are
// switched off (see lib/demo.ts). It is on when asked for, and on Vercel unless
// API_URL points the app at a running backend.
const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === '1' || (process.env.VERCEL === '1' && !API_URL);

const nextConfig: NextConfig = {
  // Standalone output is for the Docker image; Vercel packages the app itself.
  output: process.env.VERCEL ? undefined : 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  poweredByHeader: false,
  env: { NEXT_PUBLIC_DEMO_MODE: DEMO_MODE ? '1' : '0' },
  async rewrites() {
    if (DEMO_MODE) return [];
    // The browser only ever talks to this app; API calls are proxied to the Fastify server.
    return [{ source: '/api/:path*', destination: `${API_URL ?? 'http://localhost:4000'}/api/:path*` }];
  },
};

export default nextConfig;
