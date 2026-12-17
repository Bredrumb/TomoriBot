# Tomori Library

Run `bun install --frozen-lockfile` at the repository root. From `apps/library`, run `bun run dev` and open [the gallery](http://127.0.0.1:5173/).

- `bun run check` generates the route tree and checks the workspace types. Start regenerates the tree during development and builds.
- `bun run build` checks the types and builds TanStack Start with Nitro's Bun preset.
- `bun run start` serves the build at [http://127.0.0.1:3000/](http://127.0.0.1:3000/). Run it from this folder so the server can read `artwork/`.

Run `bun run lint` and `bun run test tests/unit/library/access.test.ts` from the repository root.

## Try the flows

- Press `/` to search. Combine tags and filters, change the sort order or choose `Random`. Use the left and right arrows to browse matching cards in the detail view.
- Open [a sample persona](http://127.0.0.1:5173/persona/temari) and choose `Copy link`. The server renders the details and preview tags. Only public SFW listings have a personalized link preview.
- Choose `Sign in with Discord`, then `Preview as admin`. Open a persona and select `Add to Curated` or `Remove from Curated`. A gold star marks each pick. Your additions, removals, favorites and theme stay in this browser. When you re-enable a content rating, Curated shows its default picks with your changes applied. A browser with an older saved Curated list starts with those picks.
- Open `My submissions` to review a private sample and publish or withdraw a snapshot. These changes affect only this tab and reset on refresh. Reports stay in the tab too.
- Select a locked rating to try the simulated sign-in and adult confirmation. NSFW and NSFL start off and require separate opt-ins. Sign-in, confirmation and both choices survive refresh in an HTTP-only browser session cookie. Signing out clears them.
- `Download as…` creates a text-only TomoriBot or SillyTavern V2 JSON sample in the browser. These files omit artwork, memories, lineage IDs and proofs. TomoriBot treats greetings as sample dialogue and reads content ratings from the native format.

## Local data and privacy

The repository includes one public sample and one draft. For extra listings, put `catalog.ts` and any imported `greetings.json` in the Git-ignored `.local/` folder. Export `catalog: Persona[]` and `newest: string[]` from `catalog.ts`. Import the `Persona` type from `../src/model`.

Put portraits and alternate images in `artwork/<id>.webp`. Use unique IDs made of letters, digits, underscores and hyphens. Only the two sample portraits belong in Git. Move any old files out of `public/portraits/` and remove that directory before starting or building. Rebuild after changing catalog data.

The browser receives only listings and sort IDs allowed by its session. The demo contributor also receives their own drafts. The server checks the owner of every requested image and marks session-dependent responses private and non-cacheable.

**Keep the development server, built server and local files private.** The server build embeds the private catalog. Anyone can grant themselves demo access. The demo never contacts Discord or verifies age, identity or admin permissions. Source labels, credits, ratings and counts are sample data.

The server selects the UI language from the request and falls back to English. Add translations to `src/libraryCopy.ts` using docs locale IDs.
