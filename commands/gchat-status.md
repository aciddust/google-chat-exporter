---
description: Show OAuth token status (existence, expiry, scopes)
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx *)
---

User's preferred response language: !`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/language.ts --read`

Reply to the user in that language for the rest of this command.

Run the status script and report what it prints.

!`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/status.ts`
