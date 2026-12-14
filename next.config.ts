import type { NextConfig } from "next";

// Every screen reads live operational state, so we render dynamically and skip Cache Components.
const nextConfig: NextConfig = {
  serverExternalPackages: ["postgres"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
