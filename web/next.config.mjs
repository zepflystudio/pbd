import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';

// Production: static export served by the Node API server (one port, works offline via service worker).
// Development: `next dev` on :3000 proxies /api to the API server on :4000.
export default function config(phase) {
  const base = { trailingSlash: true, images: { unoptimized: true }, reactStrictMode: true, poweredByHeader: false };
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    return { ...base, async rewrites() { return [{ source: '/api/:path*', destination: `${process.env.API_URL || 'http://localhost:4000'}/api/:path*` }]; } };
  }
  return { ...base, output: 'export' };
}
