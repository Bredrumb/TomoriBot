---
title: Privacy Policy
description: What the official hosted TomoriBot reads, shares, and keeps, and how to delete your data.
---

Last updated: 2026-12-10

When TomoriBot replies in a Discord channel, it may read your recent messages even if you never use a command or pay for a subscription. Server managers must tell members about the bot and this policy. Self-hosters control their own installations.

For privacy requests, email the operator at `privacy@tomoribot.app`.

## What the bot reads and keeps

To reply, TomoriBot reads recent messages, relevant media, server and channel details, and available Discord activity. It does not keep a complete chat history. The following information can remain after a reply.

- **Settings and memories.** We save Discord IDs, profiles, preferences, reminders, personal and server memories, persona settings, and files people add, including searchable documents, images, voice samples and transcripts. Optional short-term memory saves summaries. The bot or another member can save sensitive information about you in a long-term memory.
- **Personalization.** We keep search information derived from memories and when they were recalled. It is removed with the memory. Unused memories can expire to make room. Memories members add or edit themselves are kept until deleted. When a persona starts a conversation, we record the persona, channel, member pinged, its goal (which can mention that member), and whether anyone replied. When persona pings are enabled, recent interactions help determine which member the persona contacts.
- **Usage and errors.** We keep usage totals and count actions in settings by account, server, and day. These action counts identify the control used and omit the value entered. Error records can contain IDs, commands, timings, and part of a failed request. Logs can include prompts, recent messages, and memories. To refer back to generated media, the bot saves image and video prompts and unposted voice transcripts with the corresponding message IDs.
- **Accounts and payments.** We keep credentials and service addresses you supply, channel connections, and subscription credentials we manage. Stored credentials are encrypted. For Patreon benefits, we link your Discord and membership IDs and keep your tier, payment status, dates, sponsorships, allowance, spending, and request details such as model, time, and cost. Patreon handles payment details. We do not keep your Patreon sign-in token after linking.

## Who receives your data and why

The providers you or your server select receive the messages, persona details, files, or voice audio needed for the request. A web search provider can receive queries and context. The provider that searches saved memories or documents can receive their text and the latest message, even when a different provider writes the reply. Before a persona pings someone, the server's model can receive that member's name, activity, and recent personal memories, subject to their privacy settings.

Discord delivers messages. Members allowed to export a persona can post its voice sample and transcript as part of a public persona bundle. A connected Matrix room shares messages with its linked Discord channel. Patreon confirms membership. OpenRouter and its model providers process subscription requests, and we check spending with OpenRouter. Hosting and storage providers hold the data needed to run the bot. We do not sell personal data.

The service runs in Finland, keeps recovery backups in Germany, and is accessed by its operator in the Philippines. Discord, membership, and AI providers may process data in the US or other countries. Email us for the safeguards that apply to a transfer and how to obtain a copy.

We use data to provide requested features and paid benefits under our agreement with you. Our legitimate interests are providing server conversations, securing the service, preventing abuse and duplicate allowance grants, fixing failures, and understanding which controls people struggle with. You may object by email. A manager enabling the bot does not give consent on behalf of every member.

## How long data stays

| Records | When we remove them |
|---|---|
| Saved settings, files, memories, and account-linked counts | When the associated data is erased, subject to the memory rules above. Short-term summaries expire after 90 days of inactivity by default. |
| Provider and optional-service keys you supply | After 90 days without an authenticated request attempt. Failed responses count as activity. For unused keys, time runs from when you add or replace them. Existing keys get 90 days from the start of tracking. Removal here does not revoke the key at its provider. |
| Performance records, bot message IDs, generated media prompts and voice text | Within 30 days. Error logs are kept for 90 days. |
| Conversations personas start | 30 days for activity records and up to 90 days for the persona's goal. The latest entry per channel stays until replaced, without the pinged member or topic. |
| Patreon sign-in and membership updates | Completed or expired sign-ins become eligible for deletion after one hour by default. Updates expire after 30 days by default. |
| Subscriptions | Links, sponsorships, access, and managed keys stay while linked. Detailed usage stays for 90 days or through the current paid period if later. After unlinking, limited membership IDs and totals stay for 90 days from the last of unlinking, the paid period ending, and managed-key deletion. Records needed for a specific dispute or legal duty can stay longer. |
| Backups | Recovery backups normally rotate out within about four weeks. A failed backup or verification can leave older copies in place. Copies in a hosting provider's snapshots may remain until those snapshots expire or are deleted. Manual recovery or migration copies are removed when the work ends. |

## Your choices and rights

- Use `/personal config` for message visibility, memory use, and persona pings. Review or remove memories with `/personal memories` or `/memories`. Use `/personal export` for settings and memories.
- `/personal nuke` erases personal settings, memories, keys, usage counts, and reminders for or by you. Privacy opt-outs survive. Turn off persona pings again if desired. Shared memories and documents stay with authorship removed. **If someone else saved information about you, you can email us directly to request removal**, even if you never used the bot.
- Server managers can run `/nuke` before removing the bot. Removing it alone keeps server data for a future invitation. Email us to access, unlink, or erase subscription records separately. Unlinking ends access and sponsorships, removes detailed local usage, and requests deletion of the managed key. Cancel billing through Patreon.
- Depending on the law that applies to you, including in the EEA, UK, or Switzerland, you can request access, correction, erasure, restriction, or a portable copy, object to processing, or complain to your local authority. See the [EEA authority directory](https://www.edpb.europa.eu/about-edpb/our-members_en), [UK Information Commissioner's Office](https://ico.org.uk/make-a-complaint/), or [Philippine National Privacy Commission](https://privacy.gov.ph/file-a-complaint/).

The service is for people who meet Discord's minimum age in their country (at least 13). Some features require a higher age. Email us if we hold data about someone below the minimum and we will delete it. We announce material changes in the [support Discord](https://discord.gg/bjCfHm9QsB) or project repository and update the date above. See the [Terms of Service](/legal/terms-of-service/).
