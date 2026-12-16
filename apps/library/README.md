# Tomori Library

A local prototype for browsing and sharing personas. Run `bun install --frozen-lockfile` and `bun run dev`, then open [the gallery](http://127.0.0.1:5173/).

## Try the flows

- Press `/` to search. Select tags to combine them. Use the left and right arrows to browse the matching cards in the detail view.
- Choose **Sign in with Discord** and **Preview as admin**. Open a persona and select **Add to Curated** or **Remove from Curated**. A gold star marks each admin pick. These choices, favorites and the color theme stay in this browser.
- Open **My submissions** to preview a private sample and publish or withdraw a snapshot. These changes reset on refresh.
- Select a locked content rating to try the Discord access flow. Sign-in, access confirmation, admin permissions, publishing and reports are simulations. No service receives these actions.
- **Download as** creates a text-only TomoriBot or SillyTavern V2 JSON sample. These files omit artwork, memories and lineage. TomoriBot treats greetings as sample dialogue and reads content ratings from the native format.

## Local data

The repository includes one sample listing and one draft. An optional, Git-ignored `.local/catalog.ts` supplies additional `Persona[]` entries as `catalog` and a `newest` array of IDs. Artwork lives in `public/portraits/<id>.webp`. Source labels, credits, ratings and counts are demonstration data unless a listing links to its original source.

**Keep the development server and builds private.** The browser receives the whole catalog, including hidden entries. Vite copies local artwork and bundles local data in `dist/` even when Git ignores those files.

Run `bun run check` and `bun run build` in this folder, and `bun run lint` from the repository root, to validate the prototype.

