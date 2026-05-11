import os from 'node:os';
import path from 'node:path';

export function getConfigDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA;
    if (appData) return path.win32.join(appData, 'gchat-exporter');
    return path.win32.join(os.homedir(), 'AppData', 'Roaming', 'gchat-exporter');
  }
  return path.posix.join(os.homedir(), '.config', 'gchat-exporter');
}

const WINDOWS_FORBIDDEN = /[<>:"/\\|?*\x00-\x1f]/g;

export function sanitizeFilename(name: string): string {
  const replaced = name.replace(WINDOWS_FORBIDDEN, '_');
  const stripped = replaced.replace(/[. ]+$/, '');
  return stripped.length === 0 ? '_' : stripped;
}

export function truncateForWindowsPath(name: string, maxLen: number): string {
  if (name.length <= maxLen) return name;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  const baseMax = Math.max(0, maxLen - ext.length);
  return base.slice(0, baseMax) + ext;
}
