---
title: "02.1: Prompt Items"
aiGenerated: true
---

Prompt items form the top of the context list, establishing the LLM's identity framing and behavioral rules.

## Flow and ownership

The contributor `buildPromptContextItems` in `src/utils/text/context/templates.ts` emits up to four `system`-role items depending on channel configuration and impersonation status:

1. **System prompt slot (`SYSTEM_HUMANIZER_RULES`)**:
   - In standard turns, this slot contains the server's configured `system_prompt` or the built-in `DEFAULT_SYSTEM_PROMPT`.
   - When the active channel has a prompt override configured in `replace` mode, the channel prompt replaces this slot's content.
   - When a SillyTavern preset is active, `presetOwnsSystemPrompt` skips both the configured `system_prompt` and the default, so the preset's system blocks control the prompt. A `replace`-mode channel prompt still fills the slot.
   - During user impersonation, this slot instead holds `impersonatedUserPrompt`.
2. **Channel prompt block (`SYSTEM_CHANNEL_PROMPT`)**:
   - When the active channel has a prompt override configured in `append` mode, the channel prompt is emitted as a distinct block immediately after the system prompt. Under SillyTavern preset reassembly, this block accompanies the `main` marker so it remains adjacent to the system prompt.
3. **Persona prompt block (`SYSTEM_PERSONA_PROMPT`)**:
   - Emits the persona's distinctive prompt instructions (`personaPrompt`). Omitted during user impersonation.
4. **Personality attributes (`SYSTEM_PERSONALITY`)**:
   - Emits the persona's personality traits (`tomoriAttributes`, joined by newlines). Omitted during user impersonation.

## Transforms and expansion

`toolPromptMacroResolver.expand` selects [conditional branches](/features/prompt-macros/#conditional-prompt-blocks)
before expanding tool names. The builder skips items whose text is then blank.

- **Time ranges** use one server clock reading for native prompts and SillyTavern preset nodes,
  so a minute change during assembly cannot select conflicting branches. With time awareness off,
  the offset is null and even inverted ranges take the false branch.
- **Tool conditions and names** use the provider's capabilities and the turn's Deliberate Tool Mode
  allowlist. Static macros for unavailable tools expand to "an unavailable tool" because models
  may write a call to a named tool as chat text. Seeded prompts guard these macros with `{{if tool:...}}`.
- **Mention normalization** passes the fixed name `"User"` to `convertMentions` for the `{user}` macro in shared instructions. In template mode, `{@id}` resolves using the active persona's lineage and the referenced user's personalization settings. It has a separate memo because ordinary Discord mentions use a different naming order.

## Constraints and rationale

- **Impersonation isolation**: Impersonation turns emit only the impersonated user prompt. Persona prompts, attributes, and default humanizer rules are suppressed so the model adheres strictly to the target identity.
- **Channel override scope**: Channel overrides alter only the system prompt slot. They never alter or overwrite persona prompts or personality attributes.
- **Prompt tag stability**: Distinct metadata tags (`SYSTEM_HUMANIZER_RULES`, `SYSTEM_CHANNEL_PROMPT`, `SYSTEM_PERSONA_PROMPT`, `SYSTEM_PERSONALITY`) allow SillyTavern preset reassembly to map each block to its corresponding preset marker (`main`, `charDescription`, `charPersonality`).

## Source pointers

- `src/utils/text/context/templates.ts`: `buildPromptContextItems` and `DEFAULT_SYSTEM_PROMPT`.
- `src/utils/cache/channelPromptCache.ts`: `getCachedChannelPrompt` channel override lookup.
- `src/utils/tools/toolPromptMacros.ts`: `toolPromptMacroResolver` conditional and macro evaluation.
- `src/utils/text/context/mentionNormalizer.ts`: `convertMentions` mention conversion.
