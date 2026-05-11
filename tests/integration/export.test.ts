import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runExport } from '../../scripts/export.js';
import { google } from 'googleapis';

let tmpOut: string;
let tmpConfig: string;

beforeEach(async () => {
  tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-out-'));
  tmpConfig = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-cfg-'));
  nock.cleanAll();
});

afterEach(async () => {
  await fs.rm(tmpOut, { recursive: true, force: true });
  await fs.rm(tmpConfig, { recursive: true, force: true });
  nock.cleanAll();
});

function fakeAuthClient() {
  const c = new google.auth.OAuth2('cid', 'csecret', 'http://localhost');
  c.setCredentials({ access_token: 'fake', expiry_date: Date.now() + 3_600_000 });
  return c;
}

describe('runExport', () => {
  it('writes space.json, members.json, messages.json, conversation.md, and attachments', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc')
      .reply(200, { name: 'spaces/abc', displayName: 'Test Room', createTime: '2026-01-01T00:00:00Z' });

    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/members')
      .query(true)
      .reply(200, {
        memberships: [
          { name: 'spaces/abc/members/u1', member: { name: 'users/alice', displayName: 'Alice', type: 'HUMAN' } },
        ],
      });

    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/messages')
      .query(true)
      .reply(200, {
        messages: [
          {
            name: 'spaces/abc/messages/m1',
            sender: { name: 'users/alice', type: 'HUMAN' },
            createTime: '2026-04-20T09:00:00Z',
            text: 'hello',
            thread: { name: 'spaces/abc/threads/t1' },
            attachment: [
              {
                contentName: 'report.pdf',
                driveDataRef: { driveFileId: 'file123' },
              },
            ],
          },
        ],
      });

    nock('https://www.googleapis.com')
      .get('/drive/v3/files/file123')
      .query({ fields: 'mimeType,name,size,webViewLink' })
      .reply(200, { mimeType: 'application/pdf', name: 'report.pdf' });

    nock('https://www.googleapis.com')
      .get('/drive/v3/files/file123')
      .query({ alt: 'media' })
      .reply(200, 'PDF-CONTENT');

    const summary = await runExport({
      spaceInput: 'https://chat.google.com/room/abc',
      outputRoot: tmpOut,
      authClient: fakeAuthClient(),
    });

    expect(summary.spaceId).toBe('spaces/abc');
    expect(summary.messageCount).toBe(1);
    expect(summary.attachmentCount).toBe(1);
    expect(summary.attachmentErrors).toBe(0);

    const dirEntries = await fs.readdir(tmpOut);
    expect(dirEntries).toHaveLength(1);
    const exportDir = path.join(tmpOut, dirEntries[0]!);

    expect(JSON.parse(await fs.readFile(path.join(exportDir, 'space.json'), 'utf8')).displayName)
      .toBe('Test Room');
    expect(JSON.parse(await fs.readFile(path.join(exportDir, 'members.json'), 'utf8')))
      .toHaveLength(1);
    expect(JSON.parse(await fs.readFile(path.join(exportDir, 'messages.json'), 'utf8')))
      .toHaveLength(1);

    const md = await fs.readFile(path.join(exportDir, 'conversation.md'), 'utf8');
    expect(md).toContain('Test Room');
    expect(md).toContain('hello');
    expect(md).toContain('Alice');

    const html = await fs.readFile(path.join(exportDir, 'conversation.html'), 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Test Room</title>');
    expect(html).toContain('hello');
    expect(html).toContain('Alice');

    const attDir = path.join(exportDir, 'attachments');
    const attFiles = await fs.readdir(attDir);
    expect(attFiles).toHaveLength(1);
    expect(attFiles[0]).toContain('report.pdf');
    expect(await fs.readFile(path.join(attDir, attFiles[0]!), 'utf8')).toBe('PDF-CONTENT');
  });

  it('continues when an attachment download fails and records the error', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc')
      .reply(200, { name: 'spaces/abc', displayName: 'Test Room' });
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/members')
      .query(true)
      .reply(200, { memberships: [] });
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/messages')
      .query(true)
      .reply(200, {
        messages: [
          {
            name: 'spaces/abc/messages/m1',
            createTime: '2026-04-20T09:00:00Z',
            attachment: [{ contentName: 'forbidden.pdf', driveDataRef: { driveFileId: 'fileX' } }],
          },
        ],
      });
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/fileX')
      .query({ fields: 'mimeType,name,size,webViewLink' })
      .reply(403, { error: { message: 'forbidden' } });

    const summary = await runExport({
      spaceInput: 'spaces/abc',
      outputRoot: tmpOut,
      authClient: fakeAuthClient(),
    });

    expect(summary.attachmentErrors).toBe(1);
    expect(summary.attachmentCount).toBe(0);

    const dirEntries = await fs.readdir(tmpOut);
    const exportDir = path.join(tmpOut, dirEntries[0]!);
    const messages = JSON.parse(await fs.readFile(path.join(exportDir, 'messages.json'), 'utf8'));
    expect(messages[0].attachment_download_errors).toBeDefined();
    expect(messages[0].attachment_download_errors[0].index).toBe(0);
  });

  it('links Google Workspace attachments to their Drive URL instead of downloading', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc')
      .reply(200, { name: 'spaces/abc', displayName: 'Room' });
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/members')
      .query(true)
      .reply(200, { memberships: [] });
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/messages')
      .query(true)
      .reply(200, {
        messages: [
          {
            name: 'spaces/abc/messages/m1',
            createTime: '2026-04-20T09:00:00Z',
            attachment: [
              { contentName: 'binary.pdf', driveDataRef: { driveFileId: 'bin' } },
              { contentName: 'Spec', driveDataRef: { driveFileId: 'doc' } },
            ],
          },
        ],
      });

    // Regular binary: downloaded
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/bin')
      .query({ fields: 'mimeType,name,size,webViewLink' })
      .reply(200, {
        mimeType: 'application/pdf',
        name: 'binary.pdf',
        size: '100',
        webViewLink: 'https://drive.google.com/file/d/bin/view',
      });
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/bin')
      .query({ alt: 'media' })
      .reply(200, 'PDF');

    // Workspace doc: linked, no download endpoint hit
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/doc')
      .query({ fields: 'mimeType,name,size,webViewLink' })
      .reply(200, {
        mimeType: 'application/vnd.google-apps.document',
        name: 'Spec',
        webViewLink: 'https://docs.google.com/document/d/doc/edit',
      });

    const summary = await runExport({
      spaceInput: 'spaces/abc',
      outputRoot: tmpOut,
      authClient: fakeAuthClient(),
    });

    expect(summary.attachmentCount).toBe(1);
    expect(summary.attachmentLinked).toBe(1);
    expect(summary.attachmentErrors).toBe(0);

    const exportDir = path.join(tmpOut, (await fs.readdir(tmpOut))[0]!);
    const md = await fs.readFile(path.join(exportDir, 'conversation.md'), 'utf8');
    // The Workspace doc renders as a link to its Drive URL
    expect(md).toContain('https://docs.google.com/document/d/doc/edit');
    // The binary file renders as a relative path inside attachments/
    const attDir = path.join(exportDir, 'attachments');
    const attFiles = await fs.readdir(attDir);
    expect(attFiles).toHaveLength(1);
    expect(attFiles[0]).toContain('binary.pdf');
    // No pending-attachments.json should be written
    await expect(fs.access(path.join(exportDir, 'pending-attachments.json'))).rejects.toThrow();
  });

  it('renames existing output dir to .bak.<timestamp>', async () => {
    nock('https://chat.googleapis.com').get('/v1/spaces/abc').reply(200, { name: 'spaces/abc', displayName: 'Room' });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/members').query(true).reply(200, { memberships: [] });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/messages').query(true).reply(200, { messages: [] });

    // First run
    await runExport({ spaceInput: 'spaces/abc', outputRoot: tmpOut, authClient: fakeAuthClient() });

    nock('https://chat.googleapis.com').get('/v1/spaces/abc').reply(200, { name: 'spaces/abc', displayName: 'Room' });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/members').query(true).reply(200, { memberships: [] });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/messages').query(true).reply(200, { messages: [] });

    // Small delay to ensure different timestamp
    await new Promise((r) => setTimeout(r, 5));

    // Second run
    await runExport({ spaceInput: 'spaces/abc', outputRoot: tmpOut, authClient: fakeAuthClient() });

    const entries = await fs.readdir(tmpOut);
    expect(entries.length).toBe(2);
    const bakCount = entries.filter((e) => e.includes('.bak.')).length;
    expect(bakCount).toBe(1);
  });
});
