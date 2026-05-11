import { describe, it, expect, vi, afterEach } from 'vitest';
import { getConfigDir, sanitizeFilename, truncateForWindowsPath } from '../../scripts/lib/paths.js';
import os from 'node:os';

describe('getConfigDir', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('returns ~/.config/gchat-exporter on darwin', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/Users/test');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    expect(getConfigDir()).toBe('/Users/test/.config/gchat-exporter');
  });

  it('returns ~/.config/gchat-exporter on linux', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/test');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    expect(getConfigDir()).toBe('/home/test/.config/gchat-exporter');
  });

  it('returns %APPDATA%/gchat-exporter on win32', () => {
    vi.stubEnv('APPDATA', 'C:\\Users\\test\\AppData\\Roaming');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    expect(getConfigDir()).toBe('C:\\Users\\test\\AppData\\Roaming\\gchat-exporter');
  });

  it('falls back to homedir/AppData/Roaming on win32 if APPDATA unset', () => {
    vi.stubEnv('APPDATA', '');
    vi.spyOn(os, 'homedir').mockReturnValue('C:\\Users\\test');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    expect(getConfigDir()).toBe('C:\\Users\\test\\AppData\\Roaming\\gchat-exporter');
  });
});

describe('sanitizeFilename', () => {
  it('replaces Windows forbidden chars with underscore', () => {
    expect(sanitizeFilename('a<b>c:d"e/f\\g|h?i*j')).toBe('a_b_c_d_e_f_g_h_i_j');
  });

  it('replaces ASCII control chars with underscore', () => {
    expect(sanitizeFilename('a\x00b\x1fc')).toBe('a_b_c');
  });

  it('strips trailing dots and spaces (Windows)', () => {
    expect(sanitizeFilename('name.   ')).toBe('name');
    expect(sanitizeFilename('name...')).toBe('name');
  });

  it('preserves normal filenames', () => {
    expect(sanitizeFilename('report-2026.pdf')).toBe('report-2026.pdf');
  });

  it('returns underscore for empty string', () => {
    expect(sanitizeFilename('')).toBe('_');
  });

  it('returns underscore for whitespace-only', () => {
    expect(sanitizeFilename('   ')).toBe('_');
  });
});

describe('truncateForWindowsPath', () => {
  it('returns name unchanged when under limit', () => {
    expect(truncateForWindowsPath('short.txt', 100)).toBe('short.txt');
  });

  it('truncates long names preserving extension', () => {
    const long = 'a'.repeat(50) + '.pdf';
    expect(truncateForWindowsPath(long, 20)).toBe('aaaaaaaaaaaaaaaa.pdf');
  });

  it('truncates names without extension', () => {
    expect(truncateForWindowsPath('a'.repeat(50), 10)).toBe('aaaaaaaaaa');
  });
});
