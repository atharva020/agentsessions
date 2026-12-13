import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Emit a self-contained server bundle (.next/standalone) so the app can be
  // shipped as an npm package and launched with `npx agentsessions`.
  output: "standalone",
  // The session readers call fs.readdir on paths only known at runtime, so the
  // file tracer conservatively copies project files into the bundle. None are
  // needed at runtime (code is compiled into .next), and some must never ship:
  // test fixtures and local tool settings such as .claude/settings.local.json.
  outputFileTracingExcludes: {
    "/**": [
      "./.claude/**",
      "./.demo/**",
      "./app/**",
      "./docs/**",
      "./fixtures/**",
      "./lib/**",
      "./scripts/**",
      "./tests/**",
    ],
  },
};

export default nextConfig;
