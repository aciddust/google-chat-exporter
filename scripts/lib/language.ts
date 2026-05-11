import fs from 'node:fs/promises';
import path from 'node:path';
import { getConfigDir } from './paths.js';

export const LANGUAGE_FILE = path.join(getConfigDir(), 'language.txt');

export const PRESETS: Record<string, string> = {
  en: 'English',
  ko: '한국어 (Korean)',
  ja: '日本語 (Japanese)',
};

export const DEFAULT_LANGUAGE = 'en';

export function describeLanguage(value: string): string {
  return PRESETS[value] ?? value;
}

export async function loadLanguage(file: string = LANGUAGE_FILE): Promise<string> {
  try {
    const raw = await fs.readFile(file, 'utf8');
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : DEFAULT_LANGUAGE;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return DEFAULT_LANGUAGE;
    throw err;
  }
}

export async function saveLanguage(value: string, file: string = LANGUAGE_FILE): Promise<void> {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error('Language value is empty');
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, trimmed, 'utf8');
}
