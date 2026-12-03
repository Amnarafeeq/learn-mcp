import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";

export default defineConfig({
  plugins: [
    cloudflareTest({
      main: "./src/index.ts",
      miniflare: {
        compatibility_date: "2026-11-30",
        compatibility_flags: ["nodejs_compat"],
        kvNamespaces: ["NOTES"],
      },
    }),
  ],
  test: {
    include: ["src/**/*.test.ts"],
  },
});
