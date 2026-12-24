import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";
import { fileURLToPath } from "node:url";
import { sourceDates } from "../sitemap";

const dates = sourceDates(fileURLToPath(new URL("./src", import.meta.url)));
const lastmod = dates.values().next().value;

export default defineConfig({
  site: "https://tomoribot.app",
  redirects: { "/en/introduction/": { status: 302, destination: "/" } },
  integrations: [sitemap({ lastmod })],
});
