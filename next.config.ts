import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // CV uploads go through a Server Action; files are capped at 5 MB in code.
    serverActions: { bodySizeLimit: "6mb" },
  },
  serverExternalPackages: ["mammoth", "unpdf"],
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
