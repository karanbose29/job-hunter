import type { NextConfig } from "next";

// Proxy PostHog through our own domain, to the region in NEXT_PUBLIC_POSTHOG_HOST: us.i.posthog.com or eu.i.posthog.com
const posthogApiHost = new URL(process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://us.i.posthog.com").hostname;
const posthogAssetHost = posthogApiHost.replace(".i.posthog.com", "-assets.i.posthog.com");

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `https://${posthogAssetHost}/static/:path*` },
      { source: "/ingest/array/:path*", destination: `https://${posthogAssetHost}/array/:path*` },
      { source: "/ingest/:path*", destination: `https://${posthogApiHost}/:path*` },
    ];
  },
  // Required to support PostHog's trailing-slash API requests.
  skipTrailingSlashRedirect: true,
  experimental: {
    // CV uploads go through a Server Action; files are capped at 5 MB in code.
    serverActions: { bodySizeLimit: "6mb" },
  },
  // Parser libraries stay as plain packages in node_modules: the CV parse worker loads them there.
  serverExternalPackages: ["mammoth", "unpdf", "word-extractor", "fflate"],
  // The CV parse worker is started from a file path at run time, so tell the build to ship it.
  outputFileTracingIncludes: {
    "/profile": ["./src/lib/cv/parse-worker.mjs", "./src/lib/cv/extract-core.mjs"],
    "/api/trial/preview": ["./src/lib/cv/parse-worker.mjs", "./src/lib/cv/extract-core.mjs"],
    "/profile/**": ["./src/lib/cv/parse-worker.mjs", "./src/lib/cv/extract-core.mjs"],
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
