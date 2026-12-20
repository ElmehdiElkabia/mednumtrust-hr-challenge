import type { NextConfig } from "next";
import path from "node:path";

// The shared API contracts live in solution/contracts (outside this app).
// Setting the build root to solution/ lets the server bundle import them
// directly, so local dev, tests, production builds and Docker all read the
// same JSON Schema files (no copies).
const solutionRoot = path.resolve(process.cwd(), "..", "..");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: solutionRoot,
  turbopack: { root: solutionRoot },
  poweredByHeader: false,
  devIndicators: false, // The idle badge covers the sidebar profile on small screens.
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
