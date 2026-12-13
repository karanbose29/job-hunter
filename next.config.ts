import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
