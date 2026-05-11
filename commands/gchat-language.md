---
description: Set response language for Google Chat Exporter (en, ko, ja, or custom)
argument-hint: [en|ko|ja|<custom label>]
allowed-tools: Bash(${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx *)
---

Run the language preference script with the user's argument. After it runs, confirm the saved language to the user IN that language. If no argument was provided, summarize the current setting and the available presets.

!`${CLAUDE_PLUGIN_ROOT}/node_modules/.bin/tsx ${CLAUDE_PLUGIN_ROOT}/scripts/language.ts $ARGUMENTS`
