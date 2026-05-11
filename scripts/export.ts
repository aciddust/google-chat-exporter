import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OAuth2Client } from 'google-auth-library';
import { createOAuth2Client } from './lib/auth.js';
import { parseSpaceId } from './lib/space-resolver.js';
import { getSpace, listAllMembers, listAllMessages } from './lib/chat-client.js';
import {
  downloadDriveFile,
  downloadChatAttachment,
  getDriveMetadata,
  isWorkspaceMimeType,
} from './lib/drive-client.js';
import { renderConversation } from './lib/markdown-renderer.js';
import { renderConversationHtml } from './lib/html-renderer.js';
import { sanitizeFilename, truncateForWindowsPath } from './lib/paths.js';
import type { ChatMessage, ExportSummary } from './lib/types.js';

const MAX_DIR_NAME = 100;

function spaceIdFromCanonical(canonical: string): string {
  return canonical.startsWith('spaces/') ? canonical.slice('spaces/'.length) : canonical;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function prepareOutputDir(outputRoot: string, spaceCanonical: string, displayName: string | undefined): Promise<string> {
  const idPart = spaceIdFromCanonical(spaceCanonical);
  const namePart = displayName ? `-${sanitizeFilename(displayName)}` : '';
  const dirName = truncateForWindowsPath(`${idPart}${namePart}`, MAX_DIR_NAME);
  const target = path.join(outputRoot, dirName);

  if (await pathExists(target)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = `${target}.bak.${stamp}`;
    await fs.rename(target, backup);
    console.error(`[info] existing output renamed to ${backup}`);
  }
  await fs.mkdir(target, { recursive: true });
  return target;
}

export interface RunExportOptions {
  spaceInput: string;
  outputRoot: string;
  authClient?: OAuth2Client;
}

export async function runExport(opts: RunExportOptions): Promise<ExportSummary> {
  const auth = opts.authClient ?? (await createOAuth2Client());
  const spaceCanonical = parseSpaceId(opts.spaceInput);

  console.error(`[info] fetching space metadata: ${spaceCanonical}`);
  const space = await getSpace(auth, spaceCanonical);

  const exportDir = await prepareOutputDir(opts.outputRoot, spaceCanonical, space.displayName);
  await fs.writeFile(path.join(exportDir, 'space.json'), JSON.stringify(space, null, 2));

  console.error('[info] fetching members...');
  const members = await listAllMembers(auth, spaceCanonical);
  await fs.writeFile(path.join(exportDir, 'members.json'), JSON.stringify(members, null, 2));
  console.error(`[info] ${members.length} members`);

  console.error('[info] fetching messages...');
  const allMessages: ChatMessage[] = [];
  for await (const page of listAllMessages(auth, spaceCanonical)) {
    allMessages.push(...page);
    process.stderr.write(`\r[info] ${allMessages.length} messages fetched...`);
  }
  process.stderr.write('\n');
  await fs.writeFile(path.join(exportDir, 'messages.json'), JSON.stringify(allMessages, null, 2));

  console.error('[info] downloading attachments...');
  const attachmentsDir = path.join(exportDir, 'attachments');
  let attachmentCount = 0;
  let attachmentLinked = 0;
  let attachmentErrors = 0;
  const attachmentLinks = new Map<string, string>();

  for (const msg of allMessages) {
    const atts = msg.attachment ?? [];
    if (atts.length === 0) continue;
    await fs.mkdir(attachmentsDir, { recursive: true });

    for (let i = 0; i < atts.length; i += 1) {
      const att = atts[i]!;
      const fileName = sanitizeFilename(att.contentName ?? `attachment-${i}`);
      const messageIdShort = (msg.name?.split('/').pop() ?? 'msg');
      const dest = path.join(attachmentsDir, `${messageIdShort}-${fileName}`);
      try {
        let actualDest: string | undefined;
        if (att.driveDataRef?.driveFileId) {
          // Probe metadata first — Google Workspace files (Docs/Sheets/Slides/etc.) have no
          // binary form, so we keep their Drive URL as the link instead of downloading.
          const meta = await getDriveMetadata(auth, att.driveDataRef.driveFileId);
          if (isWorkspaceMimeType(meta.mimeType)) {
            const link = meta.webViewLink
              ?? `https://drive.google.com/file/d/${att.driveDataRef.driveFileId}/view`;
            attachmentLinks.set(`${msg.name}:${i}`, link);
            attachmentLinked += 1;
            console.error(`[link] ${fileName} → ${meta.webViewLink ? 'Drive' : 'Drive (fallback URL)'}`);
            continue;
          }
          actualDest = await downloadDriveFile(auth, att.driveDataRef.driveFileId, dest);
        } else if (att.attachmentDataRef?.resourceName) {
          actualDest = await downloadChatAttachment(auth, att.attachmentDataRef.resourceName, dest);
        } else {
          // External link or unknown shape — skip.
          continue;
        }
        attachmentCount += 1;
        attachmentLinks.set(`${msg.name}:${i}`, `attachments/${path.basename(actualDest)}`);
      } catch (err: unknown) {
        attachmentErrors += 1;
        const reason = err instanceof Error ? err.message : String(err);
        msg.attachment_download_errors = msg.attachment_download_errors ?? [];
        msg.attachment_download_errors.push({ index: i, reason });
        console.error(`[warn] attachment failed (msg=${msg.name} idx=${i}): ${reason}`);
      }
    }
  }

  if (attachmentErrors > 0) {
    await fs.writeFile(path.join(exportDir, 'messages.json'), JSON.stringify(allMessages, null, 2));
  }

  console.error('[info] rendering Markdown...');
  const md = renderConversation(allMessages, members, space, { attachmentLinks });
  await fs.writeFile(path.join(exportDir, 'conversation.md'), md);

  console.error('[info] rendering HTML...');
  const html = renderConversationHtml(allMessages, members, space, { attachmentLinks });
  await fs.writeFile(path.join(exportDir, 'conversation.html'), html);

  return {
    spaceId: spaceCanonical,
    spaceName: space.displayName,
    outputDir: exportDir,
    messageCount: allMessages.length,
    attachmentCount,
    attachmentErrors,
    attachmentLinked,
  };
}

function parseArgs(argv: string[]): { spaceInput: string; outputRoot: string } {
  // Slash command may pass empty strings for unprovided positional args ("$1" "$2" ...).
  const args = argv.slice(2).filter((a) => a.length > 0);
  if (args.length === 0) {
    throw new Error('Usage: gchat-export <room-url-or-spaceId> [--out <path>]');
  }
  let spaceInput: string | undefined;
  let outputRoot = path.join(os.homedir(), 'google-chat-export');
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === '--out') {
      const v = args[i + 1];
      if (!v) throw new Error('--out requires a path');
      outputRoot = path.resolve(v);
      i += 1;
    } else if (!spaceInput) {
      spaceInput = a;
    } else {
      throw new Error(`Unexpected argument: ${a}`);
    }
  }
  if (!spaceInput) throw new Error('Missing room URL or spaceId');
  return { spaceInput, outputRoot };
}

async function main() {
  const { spaceInput, outputRoot } = parseArgs(process.argv);
  await fs.mkdir(outputRoot, { recursive: true });
  const summary = await runExport({ spaceInput, outputRoot });
  console.log('');
  console.log(`Export complete`);
  console.log(`   space:        ${summary.spaceId}${summary.spaceName ? ' (' + summary.spaceName + ')' : ''}`);
  console.log(`   messages:     ${summary.messageCount}`);
  const linkedNote = summary.attachmentLinked ? ` + ${summary.attachmentLinked} linked (Workspace)` : '';
  const errNote = summary.attachmentErrors ? ` (${summary.attachmentErrors} failed)` : '';
  console.log(`   attachments:  ${summary.attachmentCount}${linkedNote}${errNote}`);
  console.log(`   output:       ${summary.outputDir}`);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
const isMain = entry === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error('Export failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
