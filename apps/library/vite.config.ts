import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, normalizePath } from "vite";

if (existsSync("public/portraits")) {
  throw new Error(
    "Move public/portraits files into artwork/ and remove the public/portraits directory before starting.",
  );
}

// Vite's dev file denylist also blocks SSR imports, so the server loader reads only these modules.
const serverFiles = new Set(
  ["src/catalog.server.ts", "src/session.server.ts", ".local/catalog.ts", ".local/greetings.json"].map((file) =>
    normalizePath(resolve(file)),
  ),
);

export default defineConfig({
  plugins: [
    tanstackStart(),
    nitro({ preset: "bun" }),
    react(),
    {
      name: "library-private-files",
      apply: "serve",
      load(id, options) {
        if (options?.ssr && serverFiles.has(id)) return readFile(id, "utf8");
      },
    },
  ],
  server: {
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        "**/.local/**",
        "**/artwork/**",
        "**/*.server.ts",
        "**/.output/**",
        "**/.nitro/**",
      ],
    },
  },
});
