import sitemap from "@astrojs/sitemap";
import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://tomoribot.app",
  redirects: { "/en/introduction/": { status: 302, destination: "/" } },
  integrations: [sitemap()],
});
