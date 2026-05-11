---
description: Generate a timeline-based summary (markdown + html) of an exported Google Chat conversation
argument-hint: <path-to-export-dir>
allowed-tools: Read Write Bash(${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx *)
---

User's preferred response language: !`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/language.ts --read`

Reply to the user — and write the generated summary contents — in that language.

Generate a timeline-based summary of the Google Chat export at: $0

If $0 is empty or the path does not exist, respond with usage instructions and stop. Otherwise:

1. Read `$0/messages.json` and `$0/members.json`.
2. Build a chronological timeline grouped by date — day-by-day if the conversation spans less than 30 days, week-by-week otherwise.
3. For each time bucket include:
   - Date or date range
   - Key topics, decisions, and action items
   - Participants by displayName (resolve through `members.json`; never use raw resource names like `users/...`)
4. Stay factually grounded — only describe what actually appears in the messages. Do not invent context.
5. Write two files in the same directory:
   - `$0/summary.md` — Markdown
   - `$0/summary.html` — Self-contained HTML with an embedded `<style>` block. Use a max-width container (around 880px), system font stack, and light/dark colors via `prefers-color-scheme`.
6. Report the absolute paths of both files to the user.
