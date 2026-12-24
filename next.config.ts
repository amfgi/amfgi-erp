import type { NextConfig } from 'next';

const skipNextTypecheck = process.env.SKIP_NEXT_TYPECHECK === '1';

const nextConfig: NextConfig = {
	output: 'standalone',
	// VPS/Docker builds: run `npm run typecheck` locally or in CI instead.
	typescript: {
		ignoreBuildErrors: skipNextTypecheck,
	},
	// Optimize for Vercel
	productionBrowserSourceMaps: false,
	// Keep Prisma on Node resolution so Turbopack does not bundle a stale generated client.
	serverExternalPackages: ['@prisma/client', '@prisma/adapter-pg', 'pg'],
	// Use Turbopack configuration (Next.js 16 default)
	turbopack: {},
	experimental: {
		// Low-RAM Docker builds (Coolify VPS): single worker during static generation.
		...(skipNextTypecheck ? { cpus: 1 } : {}),
		// proxy.ts cuts a request at 10 MB by default, which breaks uploads that allow 20 MB a file.
		proxyClientMaxBodySize: '100mb',
	},
	// Google profile / Drive-hosted uploads (user avatar, signature, print assets)
	images: {
		minimumCacheTTL: 60 * 60 * 24 * 30,
		remotePatterns: [
			{
				protocol: 'https',
				hostname: 'lh3.googleusercontent.com',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: '*.googleusercontent.com',
				pathname: '/**',
			},
			{
				protocol: 'https',
				hostname: 'drive.google.com',
				pathname: '/**',
			},
		],
	},
	allowedDevOrigins: ['10.255.254.55'],
	async headers() {
		return [
			{
				source: '/:path*',
				headers: [
					{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive, nosnippet, noimageindex' },
				],
			},
		];
	},
};

export default nextConfig;
