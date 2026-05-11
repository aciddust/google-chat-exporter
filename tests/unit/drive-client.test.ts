import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { google } from 'googleapis';
import {
  downloadDriveFile,
  downloadChatAttachment,
  getDriveMetadata,
  isWorkspaceMimeType,
} from '../../scripts/lib/drive-client.js';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-drive-'));
  nock.cleanAll();
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
  nock.cleanAll();
});

function fakeAuthClient() {
  const c = new google.auth.OAuth2('cid', 'csecret', 'http://localhost');
  c.setCredentials({ access_token: 'fake', expiry_date: Date.now() + 3_600_000 });
  return c;
}

describe('getDriveMetadata', () => {
  it('returns mimeType, name, size, and webViewLink', async () => {
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/file1')
      .query({ fields: 'mimeType,name,size,webViewLink' })
      .reply(200, {
        mimeType: 'application/pdf',
        name: 'report.pdf',
        size: '4242',
        webViewLink: 'https://drive.google.com/file/d/file1/view',
      });

    const meta = await getDriveMetadata(fakeAuthClient(), 'file1');
    expect(meta.mimeType).toBe('application/pdf');
    expect(meta.name).toBe('report.pdf');
    expect(meta.size).toBe(4242);
    expect(meta.webViewLink).toBe('https://drive.google.com/file/d/file1/view');
  });

  it('returns nulls when fields are missing', async () => {
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/sparse')
      .query({ fields: 'mimeType,name,size,webViewLink' })
      .reply(200, {});

    const meta = await getDriveMetadata(fakeAuthClient(), 'sparse');
    expect(meta.mimeType).toBeNull();
    expect(meta.name).toBeNull();
    expect(meta.size).toBeNull();
    expect(meta.webViewLink).toBeNull();
  });
});

describe('isWorkspaceMimeType', () => {
  it('recognizes Google Workspace native types', () => {
    expect(isWorkspaceMimeType('application/vnd.google-apps.document')).toBe(true);
    expect(isWorkspaceMimeType('application/vnd.google-apps.spreadsheet')).toBe(true);
    expect(isWorkspaceMimeType('application/vnd.google-apps.presentation')).toBe(true);
    expect(isWorkspaceMimeType('application/vnd.google-apps.drawing')).toBe(true);
    expect(isWorkspaceMimeType('application/vnd.google-apps.form')).toBe(true);
  });

  it('returns false for regular binary types and nullish input', () => {
    expect(isWorkspaceMimeType('application/pdf')).toBe(false);
    expect(isWorkspaceMimeType('image/png')).toBe(false);
    expect(isWorkspaceMimeType('video/mp4')).toBe(false);
    expect(isWorkspaceMimeType(null)).toBe(false);
    expect(isWorkspaceMimeType(undefined)).toBe(false);
  });
});

describe('downloadDriveFile', () => {
  it('streams a Drive file via the media endpoint', async () => {
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/file123')
      .query({ alt: 'media' })
      .reply(200, 'hello-bytes');

    const dest = path.join(tmpDir, 'out.bin');
    const actual = await downloadDriveFile(fakeAuthClient(), 'file123', dest);
    expect(actual).toBe(dest);
    expect(await fs.readFile(dest, 'utf8')).toBe('hello-bytes');
  });
});

describe('downloadChatAttachment', () => {
  it('downloads a Chat-uploaded attachment via media.download', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/media/spaces/abc/messages/m1/attachments/foo')
      .query({ alt: 'media' })
      .reply(200, 'attachment-bytes');

    const dest = path.join(tmpDir, 'out.bin');
    await downloadChatAttachment(
      fakeAuthClient(),
      'spaces/abc/messages/m1/attachments/foo',
      dest,
    );
    expect(await fs.readFile(dest, 'utf8')).toBe('attachment-bytes');
  });
});
