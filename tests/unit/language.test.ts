import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_LANGUAGE,
  PRESETS,
  describeLanguage,
  loadLanguage,
  saveLanguage,
} from '../../scripts/lib/language.js';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-language-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('loadLanguage', () => {
  it('returns default when file missing', async () => {
    const file = path.join(tmpDir, 'language.txt');
    expect(await loadLanguage(file)).toBe(DEFAULT_LANGUAGE);
  });

  it('returns default when file contains only whitespace', async () => {
    const file = path.join(tmpDir, 'language.txt');
    await fs.writeFile(file, '   \n');
    expect(await loadLanguage(file)).toBe(DEFAULT_LANGUAGE);
  });

  it('returns trimmed file contents', async () => {
    const file = path.join(tmpDir, 'language.txt');
    await fs.writeFile(file, '  ko\n');
    expect(await loadLanguage(file)).toBe('ko');
  });

  it('returns custom multi-word values verbatim', async () => {
    const file = path.join(tmpDir, 'language.txt');
    await fs.writeFile(file, 'Português brasileiro');
    expect(await loadLanguage(file)).toBe('Português brasileiro');
  });
});

describe('saveLanguage', () => {
  it('creates parent directory and writes value', async () => {
    const file = path.join(tmpDir, 'nested', 'language.txt');
    await saveLanguage('ja', file);
    expect(await fs.readFile(file, 'utf8')).toBe('ja');
  });

  it('overwrites previous value', async () => {
    const file = path.join(tmpDir, 'language.txt');
    await saveLanguage('en', file);
    await saveLanguage('ko', file);
    expect(await loadLanguage(file)).toBe('ko');
  });

  it('rejects empty input', async () => {
    const file = path.join(tmpDir, 'language.txt');
    await expect(saveLanguage('   ', file)).rejects.toThrow(/empty/i);
  });
});

describe('describeLanguage', () => {
  it('expands known preset codes', () => {
    expect(describeLanguage('en')).toBe(PRESETS.en);
    expect(describeLanguage('ko')).toBe(PRESETS.ko);
    expect(describeLanguage('ja')).toBe(PRESETS.ja);
  });

  it('returns custom values unchanged', () => {
    expect(describeLanguage('Português brasileiro')).toBe('Português brasileiro');
  });
});
