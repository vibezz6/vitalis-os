import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    return [
      {
        source: "/workouts",
        destination: "/workout",
        permanent: true,
      },
      {
        source: "/notes",
        destination: "/journal",
        permanent: true,
      },
      {
        source: "/telemetry",
        destination: "/charts",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
