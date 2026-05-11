import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import { withBackoff } from './chat-client.js';
import type { BackoffOptions } from './chat-client.js';

async function streamToFile(stream: NodeJS.ReadableStream, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    stream.on('error', reject);
    out.on('error', reject);
    out.on('finish', () => resolve());
    stream.pipe(out);
  });
}

export interface DriveMetadata {
  mimeType: string | null;
  name: string | null;
  size: number | null;
  // Canonical "open in Drive" URL. Used as the attachment link for files we don't download
  // locally (Google Workspace types — Docs/Sheets/Slides — that have no binary form).
  webViewLink: string | null;
}

export async function getDriveMetadata(
  auth: OAuth2Client,
  fileId: string,
  backoff: BackoffOptions = {},
): Promise<DriveMetadata> {
  const drive = google.drive({ version: 'v3', auth });
  const res = await withBackoff(
    () => drive.files.get({ fileId, fields: 'mimeType,name,size,webViewLink' }),
    backoff,
  );
  return {
    mimeType: res.data.mimeType ?? null,
    name: res.data.name ?? null,
    size: res.data.size != null ? Number(res.data.size) : null,
    webViewLink: res.data.webViewLink ?? null,
  };
}

export function isWorkspaceMimeType(mimeType: string | null | undefined): boolean {
  return mimeType != null && mimeType.startsWith('application/vnd.google-apps.');
}

export async function downloadDriveFile(
  auth: OAuth2Client,
  fileId: string,
  dest: string,
  backoff: BackoffOptions = {},
): Promise<string> {
  const drive = google.drive({ version: 'v3', auth });
  await withBackoff(async () => {
    const res = await drive.files.get(
      { fileId, alt: 'media' },
      { responseType: 'stream' },
    );
    await streamToFile(res.data, dest);
  }, backoff);
  return dest;
}

export async function downloadChatAttachment(
  auth: OAuth2Client,
  resourceName: string,
  dest: string,
  backoff: BackoffOptions = {},
): Promise<string> {
  const chat = google.chat({ version: 'v1', auth });
  await withBackoff(async () => {
    const res = await chat.media.download(
      { resourceName, alt: 'media' },
      { responseType: 'stream' },
    );
    await streamToFile(res.data, dest);
  }, backoff);
  return dest;
}
