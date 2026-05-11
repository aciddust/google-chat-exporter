import type { ChatMessage, ChatMember, ChatSpace } from './types.js';
import { pseudonymFor } from './pseudonym.js';

export interface RenderOptions {
  // Map "messageName:attachmentIndex" → relative path stored on disk.
  attachmentLinks?: Map<string, string>;
}

interface MemberLookup {
  byUserName: Map<string, { displayName?: string; type: string }>;
}

function safeName(s: string | undefined): string | undefined {
  if (!s) return undefined;
  if (/^(users|spaces)\//.test(s)) return undefined;
  return s;
}

function buildMemberLookup(members: ChatMember[]): MemberLookup {
  const byUserName = new Map<string, { displayName?: string; type: string }>();
  for (const m of members) {
    const user = m.member;
    if (!user?.name) continue;
    byUserName.set(user.name, {
      displayName: safeName(user.displayName),
      type: user.type ?? 'HUMAN',
    });
  }
  return { byUserName };
}

function senderLabel(message: ChatMessage, lookup: MemberLookup): string {
  const userName = message.sender?.name;
  const fromLookup = userName ? lookup.byUserName.get(userName) : undefined;
  const display = fromLookup?.displayName
    ?? safeName(message.sender?.displayName)
    ?? (userName ? pseudonymFor(userName) : 'Unknown');
  const type = fromLookup?.type ?? message.sender?.type;
  return type === 'BOT' ? `[App] ${display}` : display;
}

interface CodeRegion { start: number; end: number; }

function findCodeRegions(text: string): CodeRegion[] {
  const regions: CodeRegion[] = [];
  const re = /```([\s\S]*?)```|`([^`\n]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    regions.push({ start: m.index, end: m.index + m[0].length });
  }
  return regions;
}

function applyMentions(text: string, message: ChatMessage, lookup: MemberLookup): string {
  const codeRegions = findCodeRegions(text);
  const inCode = (pos: number): boolean => codeRegions.some((r) => pos >= r.start && pos < r.end);

  type Replacement = { start: number; end: number; replacement: string };
  const replacements: Replacement[] = [];
  const overlaps = (s: number, e: number): boolean =>
    replacements.some((r) => r.start < e && r.end > s);

  // 0. Reply-quote markers `<users/<id> rs/<id>>` — see html-renderer for rationale.
  // The thread layout already conveys reply context; the trailing rs/<id>> is just noise.
  const replyMarkerRe = /<users\/(\d+|[A-Za-z][A-Za-z0-9_-]*)\s+rs\/[A-Za-z0-9_-]+>/g;
  let m: RegExpExecArray | null;
  while ((m = replyMarkerRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    const userId = m[1]!;
    const fromLookup = lookup.byUserName.get(`users/${userId}`);
    const display = fromLookup?.displayName ?? pseudonymFor(`users/${userId}`);
    replacements.push({ start: s, end: e, replacement: `@${display}` });
  }

  // 1. Annotation-based USER_MENTION
  for (const ann of message.annotations ?? []) {
    if (ann.type !== 'USER_MENTION') continue;
    if (typeof ann.startIndex !== 'number' || typeof ann.length !== 'number') continue;
    const s = ann.startIndex;
    const e = s + ann.length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const userName = ann.userMention?.user?.name;
    const fromLookup = userName ? lookup.byUserName.get(userName) : undefined;
    const display = fromLookup?.displayName
      ?? safeName(ann.userMention?.user?.displayName)
      ?? (userName ? pseudonymFor(userName) : 'unknown');
    replacements.push({ start: s, end: e, replacement: `@${display}` });
  }

  // 2. Plain @users/<id>
  const userRe = /@users\/(\d+|[A-Za-z][A-Za-z0-9_-]*)/g;
  while ((m = userRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const id = m[1]!;
    const fromLookup = lookup.byUserName.get(`users/${id}`);
    const display = fromLookup?.displayName ?? pseudonymFor(`users/${id}`);
    replacements.push({ start: s, end: e, replacement: `@${display}` });
  }

  // 3. Angle-bracket form: <users/<id>> or <users/<id>|displayName>
  const angleRe = /<users\/(\d+|[A-Za-z][A-Za-z0-9_-]*)(?:\|([^>]+))?>/g;
  while ((m = angleRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const id = m[1]!;
    const embeddedName = safeName(m[2]);
    const fromLookup = lookup.byUserName.get(`users/${id}`);
    const display = fromLookup?.displayName ?? embeddedName ?? pseudonymFor(`users/${id}`);
    replacements.push({ start: s, end: e, replacement: `@${display}` });
  }

  // 4. Hyperlinks: <URL> or <URL|label>. Render as standard Markdown link syntax.
  const linkRe = /<((?:https?:\/\/|mailto:|ftp:\/\/|tel:)[^\s|>]+)(?:\|([^>]+))?>/g;
  while ((m = linkRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const url = m[1]!;
    const label = m[2];
    // Escape `]` in label to keep markdown anchor syntax intact; angle brackets close the autolink.
    const replacement = label
      ? `[${label.replace(/\]/g, '\\]')}](${url})`
      : `<${url}>`;
    replacements.push({ start: s, end: e, replacement });
  }

  // Apply in reverse position so earlier indices stay valid.
  replacements.sort((a, b) => b.start - a.start);
  let out = text;
  for (const r of replacements) {
    out = out.slice(0, r.start) + r.replacement + out.slice(r.end);
  }
  return out;
}

function renderReactions(message: ChatMessage): string {
  const summaries = message.emojiReactionSummaries ?? [];
  if (summaries.length === 0) return '';
  const parts = summaries.map((s) => {
    const e = s.emoji?.unicode ?? ':custom:';
    const n = s.reactionCount ?? 0;
    return `${e} ${n}`;
  });
  return ` _${parts.join('  ')}_`;
}

const IMAGE_MIME = new Set([
  'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp',
  'image/svg+xml', 'image/bmp', 'image/tiff', 'image/heic', 'image/heif', 'image/avif',
]);
const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.tiff', '.tif', '.heic', '.heif', '.avif'];

function isImageAttachment(att: { contentType?: string }, nameOrLink: string | undefined): boolean {
  const ct = att.contentType?.toLowerCase();
  if (ct && IMAGE_MIME.has(ct)) return true;
  if (!nameOrLink) return false;
  const lower = nameOrLink.toLowerCase();
  return IMAGE_EXT.some((ext) => lower.endsWith(ext));
}

function renderAttachments(
  message: ChatMessage,
  links: Map<string, string> | undefined
): string {
  const atts = message.attachment ?? [];
  if (atts.length === 0) return '';
  const lines: string[] = [];
  atts.forEach((a, i) => {
    const name = a.contentName ?? a.name ?? `attachment-${i}`;
    const linkKey = `${message.name}:${i}`;
    const link = links?.get(linkKey) ?? a.downloadUri;
    if (!link) {
      lines.push(`  - 📎 ${name} _(not downloaded)_`);
      return;
    }
    if (isImageAttachment(a, name) || isImageAttachment(a, link)) {
      // GitHub / common Markdown viewers render this inline.
      lines.push(`  - ![${name}](${link})`);
      return;
    }
    lines.push(`  - [📎 ${name}](${link})`);
  });
  return '\n' + lines.join('\n');
}

function formatTimestamp(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

export function renderConversation(
  messages: ChatMessage[],
  members: ChatMember[],
  space: ChatSpace,
  options: RenderOptions = {}
): string {
  const lookup = buildMemberLookup(members);
  const title = space.displayName ?? space.name;
  const lines: string[] = [`# ${title}`, ''];
  if (space.name) lines.push(`_Space:_ \`${space.name}\``);
  if (space.createTime) lines.push(`_Created:_ ${formatTimestamp(space.createTime)}`);
  lines.push('', '---', '');

  const sorted = [...messages].sort((a, b) => {
    const at = Date.parse(a.createTime ?? '');
    const bt = Date.parse(b.createTime ?? '');
    return at - bt;
  });

  let lastThread: string | undefined;
  for (const msg of sorted) {
    const thread = msg.thread?.name;
    if (lastThread && thread !== lastThread) lines.push('---', '');
    lastThread = thread;

    const author = senderLabel(msg, lookup);
    const ts = formatTimestamp(msg.createTime);
    lines.push(`**${author}** · ${ts}`);

    if (msg.deletionMetadata) {
      lines.push('', '_[deleted message]_');
    } else {
      const rawText = msg.formattedText ?? msg.text ?? '';
      const withMentions = applyMentions(rawText, msg, lookup);
      lines.push('', withMentions || '_(no text)_');
    }

    const reactions = renderReactions(msg);
    if (reactions) lines.push(reactions.trim());

    const attachmentBlock = renderAttachments(msg, options.attachmentLinks);
    if (attachmentBlock) lines.push(attachmentBlock.trimStart());

    lines.push('');
  }

  return lines.join('\n');
}
