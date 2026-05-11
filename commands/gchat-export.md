---
description: Export a Google Chat room to JSON + Markdown with attachments
argument-hint: <room-url-or-spaceId> [--out <path>]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx *)
---

User's preferred response language: !`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/language.ts --read`

Reply to the user in that language for the rest of this command.

Run the export script with the user's arguments. Report the output directory and counts back to the user.

!`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/export.ts "$0" "$1" "$2" "$3"`
