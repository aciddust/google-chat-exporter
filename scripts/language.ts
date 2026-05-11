import {
  LANGUAGE_FILE,
  PRESETS,
  describeLanguage,
  loadLanguage,
  saveLanguage,
} from './lib/language.js';

function printUsage(): void {
  const presetList = Object.entries(PRESETS)
    .map(([code, label]) => `  ${code.padEnd(6)} ${label}`)
    .join('\n');
  console.log('Usage:');
  console.log('  /google-chat-exporter:gchat-language              # show current');
  console.log('  /google-chat-exporter:gchat-language <code>       # set preset (en, ko, ja)');
  console.log('  /google-chat-exporter:gchat-language "<custom>"   # set arbitrary language label');
  console.log('');
  console.log('Presets:');
  console.log(presetList);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);

  if (args.length === 0 || args[0] === '--read') {
    const current = await loadLanguage();
    if (args[0] === '--read') {
      // Used by other slash commands; keep the output a single line.
      console.log(describeLanguage(current));
      return;
    }
    console.log(`Current language: ${describeLanguage(current)}`);
    console.log(`Stored at: ${LANGUAGE_FILE}`);
    console.log('');
    printUsage();
    return;
  }

  if (args[0] === '--help' || args[0] === '-h') {
    printUsage();
    return;
  }

  const value = args.join(' ').trim();
  await saveLanguage(value);
  console.log(`✅ Language preference saved: ${describeLanguage(value)}`);
  console.log(`Stored at: ${LANGUAGE_FILE}`);
}

main().catch((err) => {
  console.error('Language config failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
