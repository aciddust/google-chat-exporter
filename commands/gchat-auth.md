---
description: One-time OAuth setup for Google Chat Exporter
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx *)
---

User's preferred response language: !`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/language.ts --read`

Reply to the user in that language for the rest of this command.

Run the auth script. Report the result and the token file location to the user.

!`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/auth.ts`
