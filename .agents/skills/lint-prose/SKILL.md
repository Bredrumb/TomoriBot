---
name: lint-prose
description: Remove AI writing patterns and excess information (obvious statements, text that restates a panel) from TomoriBot prose. Use when writing or reviewing Markdown under docs/, contributor guides, code comments, locale strings, commit messages, or pull request bodies.
---

# Lint prose

Write so the intended reader can find the fact, constraint, or action on the first read.
Preserve meaning and tone.

This skill governs how prose reads. What deserves a comment at all is decided by
`docs/en/contributing/policies/comments.md`, and where a page belongs by
`docs/en/contributing/localization/docs-authoring.md`.

## Process

For Markdown, run `bun run audit-comments --docs <file>` for a first pass. It runs slop-guard with
`slop-guard.jsonl` in this folder, which keeps only the rules that proved precise on this
repository, plus repository patterns for rules the engine misses or matches only as exact words.
Findings cite the rule numbers below.
It needs `uv` for slop-guard and runs only the repository patterns without it. The slop-guard MCP
server's `check_slop_file` uses the unfiltered defaults, which also penalize checklists and tables,
so treat its extra findings as candidates only. The rules below win where they disagree.

Use the rules below to decide which edits improve the prose. For panel copy and guides that are
read with a panel open, check whether each sentence adds something the panel does not show
(rules 31-34).

## Scope

Exempt: persona-voiced locale strings and seed dialogue, where "Of course!" can be correct in
character; quoted output from another system; and text that code must reproduce exactly.

## Patterns

Rule numbers are stable IDs that tools and reviews cite. A removed rule leaves a gap; never renumber.

### Content

1. **Superficial -ing phrases.** "highlighting...", "ensuring...", "reflecting...", "showcasing...".
   Delete, or state the concrete effect.
2. **Vague attributions.** "Experts believe", "It is widely known". Name the source or delete.
3. **Say what it does, not how it feels.** "types that follow your schema" names a feeling; "a column
   rename fails the build" names the mechanism. If a sentence could appear unchanged in another
   project's docs, it says nothing about this one. Cut it.
4. **Generic conclusions and summaries.** Closing sentences that restate the page or assert vague
   value ("This keeps things flexible"). End on a specific fact, or cut the closing entirely.

### Language

5. **Imprecise wording.** Name the change or result when a term such as "enhance", "robust", or
   "seamless" leaves it vague. Keep ordinary words where their meaning is exact.
6. **Fancy ways to say "is".** "serves as", "stands as", "boasts", "features". Say "is" or "has".
7. **"Not X" contrasts.** "Not just X, but Y", "not X, it's Y", "Y, not X", and "Rather than X, Y"
   where no reader proposed X. State the rule, then decide what the negated half is doing:
   - If no reader would do X, delete it: "Assert on the returned value, not only that the call did
     not throw" becomes "Assert on the returned value."
   - If readers do X, name the consequence in its own sentence: "Assert on the returned value. A test
     that only checks the call did not throw passes when the query returns the wrong rows."
   - If it separates two similar things, define the one you mean with an example: "`apiFamily` names
     the wire protocol, such as `openai-compatible`."
8. **Rule of three.** Forcing items into groups of three. Use the natural number.
9. **Synonym cycling.** Persona, character, bot identity, and avatar for one thing in one paragraph.
   Pick the product term and repeat it.
10. **False ranges.** "from X to Y" where X and Y are not on a scale. List the items.
11. **Plain words.** utilize, leverage, facilitate, numerous, in the event that: use, use, help,
    many, if.
12. **Abstract metaphor nouns.** substrate, wedge, vector, locus, nexus, paradigm, north star,
    flywheel, gold-plating, endgame. Established technical terms are fine where they are literal: a
    test harness, an attack surface, an API.

### Style

13. **Dashes.** Follow the repository dash rule: replace a prose em dash, en dash, or spaced double
    hyphen with the punctuation that names the relationship (colon, `, so`, parentheses, period,
    semicolon). In `ja`, use `：`, `。`, `（）`.
14. **Dramatic colons.** A colon used as a drumroll before a reveal. A colon before a list, an example,
    or an explanation of the first half is correct.
15. **Bold and code spans.** Write a label the user sees on screen as a code span: a button, select
    option, modal field, or Discord setting (`Finish Setup`, `Manage Server`). In a translated page,
    the span holds that locale's UI text. Use formatting to help the reader scan, for example
    bold lead-in labels in a list. Follow the panel layout policy for formatting inside panels.
16. **Inline-header lists.** A bold label and colon that restates the line ("**Performance:**
    Performance improved"). Write the line as prose. A bold lead-in that names the item and is followed
    by new detail is fine.
17. **Title case headings.** Use sentence case: capitalize the first word and proper nouns only.
18. **Decorative emojis.** Remove from headings and bullets.
19. **Curly quotes.** Use straight quotes in English and code-adjacent text.

### Filler

20. **Filler phrases.** "In order to" becomes "To". "Due to the fact that" becomes "Because". "It is
    important to note that" is deleted.
21. **Excessive hedging.** "could potentially possibly" becomes "may". A disclaimer about how to read
    a claim ("should be treated as an estimate rather than a measurement", "does not by itself
    establish") stays only where a reader would otherwise act on the wrong reading; state the limit
    as a fact.
22. **Adverb props.** "significantly improves" becomes the measured delta; "runs quickly" becomes the
    number.

### Readability

23. **Dense sentences.** Split sentences where a reader would have to backtrack.
24. **Passive voice.** Name the actor: "the loader parses the file". Passive is fine when the actor is
    unknown or irrelevant.
25. **Figurative descriptions of technical behavior.** Phrases that attribute action or state to
    an abstraction ("the plan holds it", "rides along with the request") hide the real mechanism.
    Rewrite so the sentence names what actually happens.
26. **Over-compression.** Dropped articles, verbless fragments, arrows, and private abbreviations.
    "Parser rejects bad date → exit 2" becomes "The parser rejects a bad date and exits with code 2."
    Tables and checklists may stay terse; running prose may not.

### Plain description

27. **Indirect labels for direct things.** If a term is a borrowed metaphor or jargon name for
    something that has a plain description, use the plain description. "North star" becomes "the
    goal this feature optimizes for". "Deep dive" becomes "detailed explanation". "Happy path"
    becomes "the case where every step succeeds".
28. **Category words instead of specific ones.** Terms like "hook", "boundary", or "layer" stand
    in for something concrete. Name the actual thing: the function Discord calls when a message
    arrives, the point in the call chain where user input is validated, the set of middleware that
    runs before the handler. Don't use a category word where a precise noun fits.
29. **Setup sentences.** Don't announce what you are about to say before saying it. "This section
    explains the caching model" before explaining the caching model is wasted. State the thing,
    then the reason if the reason adds something the thing alone does not.
30. **Project-internal terms.** A term that only makes sense after reading other pages is not
    self-contained. On first use in a page, define it in plain language or link the page that
    defines it.

### Information budget

Every sentence has to tell the reader something they could not get from the label, the screen, or
common sense. Test each one: if the reader would act the same way without it, cut it.

31. **Obvious statements.** A sentence a reader already assumes from a name or a label. "Press
    `Save` to save your changes" and "The `Language` option sets the language" say nothing. Keep a
    sentence about a control only when it adds a consequence, a prerequisite, or a surprise: "`Save`
    applies to every channel in the server, including ones Tomori cannot see."
32. **Restating the panel.** Docs and guides that transcribe what a panel already shows: its title,
    its description text, each button label, or the options in a select menu. The reader will have
    the panel open. Name the command or panel that does the job, then document only what the panel
    cannot show: who may use it, limits, what changes elsewhere after a choice, and choices whose
    effect is not clear from the label. The same applies inside a panel: a description line that
    repeats the buttons below it or a field that repeats the title above it is cut.
33. **Exhaustive walkthroughs.** Step lists and option tables that cover every control, including
    the self-explanatory ones. List only the steps where a reader could go wrong and the options that
    need a sentence of explanation. A complete reference belongs in the UI itself, where it stays
    current.
34. **Unrequested internals.** Implementation detail on a page whose reader cannot act on it: cache
    timings, table names, or retry logic on a user-facing feature page. Move it to the architecture
    page that owns it, or cut it.

### Leftovers

35. **Chat interface artifacts.** Text copied from a chatbot can carry tracking parameters
    (`utm_source=chatgpt.com`), citation markers (`contentReference[oaicite:0]`, `turn0search0`,
    `【4†source】`), and unfilled placeholders (`2026-XX-XX`, `INSERT_URL_HERE`). Remove them. For a
    link, keep the URL without the parameter.

### Commit messages and pull requests

36. **Edit-summary narration.** Say what changed and why. Do not list what stayed the same ("while
    preserving existing behavior"), assert compliance ("for clarity", "per the style guide"), or
    report that review feedback was addressed. Name the defect the feedback found instead.
