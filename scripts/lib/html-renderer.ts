import type { ChatMessage, ChatMember, ChatSpace } from './types.js';
import { pseudonymFor } from './pseudonym.js';

export interface HtmlRenderOptions {
  attachmentLinks?: Map<string, string>;
}

interface MemberLookup {
  byUserName: Map<string, { displayName?: string; type: string }>;
}

// Strings of the form `users/<id>` or `spaces/<id>/...` are resource names, not display names —
// surfacing them defeats anonymization, so we coerce them away.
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

function resolveUserName(userResourceName: string | undefined, lookup: MemberLookup): string {
  if (!userResourceName) return '익명';
  const fromLookup = lookup.byUserName.get(userResourceName);
  if (fromLookup?.displayName) return fromLookup.displayName;
  return pseudonymFor(userResourceName);
}

function senderLabel(message: ChatMessage, lookup: MemberLookup): { display: string; isBot: boolean } {
  const userName = message.sender?.name;
  const fromLookup = userName ? lookup.byUserName.get(userName) : undefined;
  const display = fromLookup?.displayName
    ?? safeName(message.sender?.displayName)
    ?? (userName ? pseudonymFor(userName) : 'Unknown');
  const type = fromLookup?.type ?? message.sender?.type;
  return { display, isBot: type === 'BOT' };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(s: string): string {
  return escapeHtml(s);
}

interface CodeRegion {
  start: number;
  end: number;
  inner: string;
  block: boolean;
}

function findCodeRegions(text: string): CodeRegion[] {
  const regions: CodeRegion[] = [];
  // Triple-backtick block (across newlines, lazy) | single-backtick inline (no newline)
  const re = /```([\s\S]*?)```|`([^`\n]+)`/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== undefined) {
      regions.push({ start: m.index, end: m.index + m[0].length, inner: m[1], block: true });
    } else if (m[2] !== undefined) {
      regions.push({ start: m.index, end: m.index + m[0].length, inner: m[2], block: false });
    }
  }
  return regions;
}

interface Replacement {
  start: number;
  end: number;
  html: string;
  block?: boolean;
}

function quoteSnippet(msg: ChatMessage, max = 240): string {
  if (msg.deletionMetadata) return '[삭제된 메시지]';
  let text = msg.formattedText ?? msg.text ?? '';
  // Three angle-bracket user forms collapsed in one pass: bare `<users/<id>>`,
  // embedded-name `<users/<id>|Name>`, and reply-marker `<users/<id> rs/<id>>` (the rs portion
  // is consumed without leaking the raw id into the preview).
  text = text.replace(
    /<users\/[A-Za-z0-9_-]+(?:\|([^>]+)|\s+rs\/[A-Za-z0-9_-]+)?>/g,
    (_m, name?: string) => (name ? `@${name}` : '@…'),
  );
  text = text.replace(/@users\/[A-Za-z0-9_-]+/g, '@…');
  text = text.replace(/<(?:https?:\/\/|mailto:|ftp:\/\/|tel:)[^|>]+(?:\|([^>]+))?>/g, (_m, label?: string) => label ?? '');
  text = text.replace(/```[\s\S]*?```/g, '[code]');
  text = text.replace(/`([^`\n]+)`/g, '$1');
  text = text.trim();
  if (text.length === 0) {
    if ((msg.attachment ?? []).length > 0) return '📎 첨부파일';
    return '(내용 없음)';
  }
  if (text.length > max) text = text.slice(0, max - 1) + '…';
  return text;
}

function messageDomId(msg: ChatMessage): string {
  const last = msg.name?.split('/').pop() ?? '';
  return 'msg-' + last.replace(/[^A-Za-z0-9_-]/g, '_');
}

function renderQuoteCard(referenced: ChatMessage, lookup: MemberLookup): string {
  const { display } = senderLabel(referenced, lookup);
  const snippet = quoteSnippet(referenced);
  const targetId = messageDomId(referenced);
  // Snippet is plain text — keep newlines so the visual fade truncates naturally; pre-line preserves them.
  return `<a class="quote-card" href="#${escapeAttr(targetId)}" data-quote-target="${escapeAttr(targetId)}">`
    + `<div class="quote-author">@${escapeHtml(display)}</div>`
    + `<div class="quote-text"><span class="quote-text-inner">${escapeHtml(snippet)}</span></div>`
    + `</a>`;
}

function collectReplacements(
  text: string,
  message: ChatMessage,
  lookup: MemberLookup,
  codeRegions: CodeRegion[],
  messageById?: Map<string, ChatMessage>,
): Replacement[] {
  const out: Replacement[] = [];
  const inCode = (pos: number) => codeRegions.some((r) => pos >= r.start && pos < r.end);
  const overlaps = (s: number, e: number) => out.some((r) => r.start < e && r.end > s);

  // 0. Reply-quote markers: `<users/<id> rs/<id>>`. Google Chat encodes a quoted reply by
  // wrapping the recipient and the source-message ids in a single angle-bracket pair. If
  // we let annotations or individual user/ref regexes handle it, the `rs/<id>>` tail leaks
  // into the rendered output as noise (the quote target is already implicit in the thread
  // layout). Process this combined form FIRST so it claims the whole range and shorter
  // patterns can't fragment it.
  const replyMarkerRe = /<users\/(\d+|[A-Za-z][A-Za-z0-9_-]*)\s+rs\/[A-Za-z0-9_-]+>/g;
  let m: RegExpExecArray | null;
  while ((m = replyMarkerRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    const userId = m[1]!;
    const fromLookup = lookup.byUserName.get(`users/${userId}`);
    const display = fromLookup?.displayName ?? pseudonymFor(`users/${userId}`);
    out.push({ start: s, end: e, html: `<span class="mention">@${escapeHtml(display)}</span>` });
  }

  // 1. Annotation-based USER_MENTION (most authoritative — keeps Google's displayName when present).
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
      ?? (userName ? pseudonymFor(userName) : '익명');
    out.push({ start: s, end: e, html: `<span class="mention">@${escapeHtml(display)}</span>` });
  }

  // 2. Plain-text @users/<id> — when the body contains the raw resource ref without an annotation.
  // The id alternation matters: `\d+` first stops at non-digits so `@users/123rs/456` cleanly
  // splits into a `@users/123` mention and a separate `rs/456` reference; the alphabetic
  // alternative covers test fixtures and any non-numeric ids.
  const userRe = /@users\/(\d+|[A-Za-z][A-Za-z0-9_-]*)/g;
  while ((m = userRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const id = m[1]!;
    const display = resolveUserName(`users/${id}`, lookup);
    out.push({ start: s, end: e, html: `<span class="mention">@${escapeHtml(display)}</span>` });
  }

  // 2b. formattedText angle-bracket form: <users/<id>> or <users/<id>|displayName>.
  // Google Chat's formattedText encodes mentions in this shape; un-annotated occurrences would
  // otherwise leak the raw id.
  const angleUserRe = /<users\/(\d+|[A-Za-z][A-Za-z0-9_-]*)(?:\|([^>]+))?>/g;
  while ((m = angleUserRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const id = m[1]!;
    const embeddedName = safeName(m[2]);
    const fromLookup = lookup.byUserName.get(`users/${id}`);
    // Prefer member lookup, then the name that came embedded in the markup, then a deterministic
    // pseudonym so the raw id never reaches the rendered output.
    const display = fromLookup?.displayName ?? embeddedName ?? pseudonymFor(`users/${id}`);
    out.push({ start: s, end: e, html: `<span class="mention">@${escapeHtml(display)}</span>` });
  }

  // 3. Hyperlinks: <URL> or <URL|label>. The scheme allowlist excludes javascript:
  // and other unsafe schemes by construction.
  const linkRe = /<((?:https?:\/\/|mailto:|ftp:\/\/|tel:)[^\s|>]+)(?:\|([^>]+))?>/g;
  while ((m = linkRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const url = m[1]!;
    const label = m[2] ?? url;
    out.push({
      start: s,
      end: e,
      html: `<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`,
    });
  }

  // 4. Resource references — message ids and full message resource names.
  // Both bare and angle-bracket forms are handled. If the referenced message is in this export,
  // render a clickable quote-card with a snippet; otherwise fall back to a small pill badge.
  // The (?<![A-Za-z]) lookbehind prevents the bare-form alternatives from latching onto the
  // tail of an unrelated word — without it, "use\\xa0rs/..." inside `users/...` would mis-match.
  // Angle-bracket alternatives also cover bare `<rs/<id>>` / `<messages/<id>>` forms that
  // appear in formattedText alongside the more verbose `<spaces/.../messages/...>` form.
  const refRe = /<((?:spaces\/[A-Za-z0-9_-]+\/messages\/[A-Za-z0-9_-]+|messages\/[A-Za-z0-9_-]+|rs\/[A-Za-z0-9_-]+))>|(?<![A-Za-z])(spaces\/[A-Za-z0-9_-]+\/messages\/[A-Za-z0-9_-]+|messages\/[A-Za-z0-9_-]+|rs\/[A-Za-z0-9_-]+)/g;
  while ((m = refRe.exec(text)) !== null) {
    const s = m.index;
    const e = s + m[0].length;
    if (inCode(s)) continue;
    if (overlaps(s, e)) continue;
    const refText = m[1] ?? m[2]!;
    const lastSegment = refText.split('/').pop() ?? '';
    const referenced = messageById?.get(lastSegment);
    if (referenced) {
      out.push({ start: s, end: e, html: renderQuoteCard(referenced, lookup), block: true });
    } else {
      out.push({ start: s, end: e, html: `<span class="ref" title="message reference">${escapeHtml(refText)}</span>` });
    }
  }

  out.sort((a, b) => a.start - b.start);
  return out;
}

function renderTextBlock(
  message: ChatMessage,
  lookup: MemberLookup,
  messageById?: Map<string, ChatMessage>,
): string {
  if (message.deletionMetadata) return '<p class="deleted">[deleted message]</p>';
  const text = message.formattedText ?? message.text ?? '';
  if (!text) return '<p class="empty">(no text)</p>';

  const codeRegions = findCodeRegions(text);
  const replacements = collectReplacements(text, message, lookup, codeRegions, messageById);

  type Event = { start: number; end: number; html: string; block: boolean };
  const events: Event[] = [
    ...codeRegions.map((c) => {
      const trimmed = c.inner.replace(/^\n/, '').replace(/\n$/, '');
      const html = c.block
        ? `<pre class="codeblock"><code>${escapeHtml(trimmed)}</code></pre>`
        : `<code class="inline-code">${escapeHtml(c.inner)}</code>`;
      return { start: c.start, end: c.end, html, block: c.block };
    }),
    ...replacements.map((r) => ({ start: r.start, end: r.end, html: r.html, block: r.block ?? false })),
  ];
  events.sort((a, b) => a.start - b.start);

  // Drop any event covered by a preceding one (annotations vs plain regex can collide).
  const filtered: Event[] = [];
  let prevEnd = 0;
  for (const ev of events) {
    if (ev.start < prevEnd) continue;
    filtered.push(ev);
    prevEnd = ev.end;
  }

  const out: string[] = [];
  let cursor = 0;
  let inParagraph = false;
  const startP = (): void => { if (!inParagraph) { out.push('<p>'); inParagraph = true; } };
  const endP = (): void => { if (inParagraph) { out.push('</p>'); inParagraph = false; } };

  function emitPlain(seg: string): void {
    if (seg.length === 0) return;
    if (seg.trim().length === 0) return;
    startP();
    out.push(escapeHtml(seg).split('\n').join('<br>'));
  }

  for (const ev of filtered) {
    if (ev.start > cursor) emitPlain(text.slice(cursor, ev.start));
    if (ev.block) {
      endP();
      out.push(ev.html);
    } else {
      startP();
      out.push(ev.html);
    }
    cursor = ev.end;
  }
  if (cursor < text.length) emitPlain(text.slice(cursor));
  endP();

  const result = out.join('');
  return result || '<p class="empty">(no text)</p>';
}

function renderReactions(message: ChatMessage): string {
  const summaries = message.emojiReactionSummaries ?? [];
  if (summaries.length === 0) return '';
  const items = summaries.map((s) => {
    const e = s.emoji?.unicode ?? ':custom:';
    const n = s.reactionCount ?? 0;
    return `<span class="reaction">${escapeHtml(e)} <span class="count">${n}</span></span>`;
  });
  return `<div class="reactions">${items.join('')}</div>`;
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
  const items = atts.map((a, i) => {
    const name = a.contentName ?? a.name ?? `attachment-${i}`;
    const linkKey = `${message.name}:${i}`;
    const link = links?.get(linkKey) ?? a.downloadUri;
    if (!link) {
      return `<li>📎 ${escapeHtml(name)} <em>(not downloaded)</em></li>`;
    }
    if (isImageAttachment(a, name) || isImageAttachment(a, link)) {
      return `<li class="att-image-item"><a href="${escapeAttr(link)}" target="_blank" rel="noopener noreferrer"><img src="${escapeAttr(link)}" alt="${escapeAttr(name)}" class="att-image" loading="lazy"></a></li>`;
    }
    return `<li><a href="${escapeAttr(link)}">📎 ${escapeHtml(name)}</a></li>`;
  });
  return `<ul class="attachments">${items.join('')}</ul>`;
}

function formatTimestamp(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

function avatarInitial(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return '?';
  const codePoint = trimmed.codePointAt(0);
  return codePoint == null ? '?' : String.fromCodePoint(codePoint).toUpperCase();
}

function avatarColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue}deg 55% 55%)`;
}

interface Thread {
  key: string;
  root: ChatMessage;
  replies: ChatMessage[];
}

function groupByThread(messages: ChatMessage[]): Thread[] {
  const sorted = [...messages].sort((a, b) => {
    const at = Date.parse(a.createTime ?? '');
    const bt = Date.parse(b.createTime ?? '');
    return at - bt;
  });

  const byThreadName = new Map<string, ChatMessage[]>();
  const order: string[] = [];
  for (const m of sorted) {
    const tn = m.thread?.name ?? m.name;
    if (!byThreadName.has(tn)) {
      byThreadName.set(tn, []);
      order.push(tn);
    }
    byThreadName.get(tn)!.push(m);
  }

  return order.map((tn, i) => {
    const msgs = byThreadName.get(tn)!;
    return { key: `t${i}`, root: msgs[0]!, replies: msgs.slice(1) };
  });
}

function previewText(msg: ChatMessage, max = 60): string {
  if (msg.deletionMetadata) return '[삭제된 메시지]';
  let text = msg.formattedText ?? msg.text ?? '';
  // Strip markup for a clean snippet.
  // Three angle-bracket user forms collapsed in one pass: bare `<users/<id>>`,
  // embedded-name `<users/<id>|Name>`, and reply-marker `<users/<id> rs/<id>>` (the rs portion
  // is consumed without leaking the raw id into the preview).
  text = text.replace(
    /<users\/[A-Za-z0-9_-]+(?:\|([^>]+)|\s+rs\/[A-Za-z0-9_-]+)?>/g,
    (_m, name?: string) => (name ? `@${name}` : '@…'),
  );
  text = text.replace(/@users\/[A-Za-z0-9_-]+/g, '@…');
  text = text.replace(/<(?:https?:\/\/|mailto:|ftp:\/\/|tel:)[^|>]+(?:\|([^>]+))?>/g, (_m, label?: string) => label ?? '');
  text = text.replace(/```[\s\S]*?```/g, '[code]');
  text = text.replace(/`([^`\n]+)`/g, '$1');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length === 0) {
    if ((msg.attachment ?? []).length > 0) return '📎 첨부파일';
    if ((msg.emojiReactionSummaries ?? []).length > 0) return '(반응만)';
    return '(내용 없음)';
  }
  if (text.length > max) return text.slice(0, max - 1) + '…';
  return text;
}

function renderMessageArticle(
  msg: ChatMessage,
  lookup: MemberLookup,
  options: HtmlRenderOptions,
  messageById?: Map<string, ChatMessage>,
): string {
  const { display, isBot } = senderLabel(msg, lookup);
  const ts = formatTimestamp(msg.createTime);
  const initial = avatarInitial(display);
  const color = avatarColor(display);
  const domId = messageDomId(msg);

  const parts: string[] = [];
  parts.push(`<article id="${escapeAttr(domId)}" class="message${isBot ? ' bot' : ''}">`);
  parts.push(`<div class="avatar" style="background:${color}">${escapeHtml(initial)}</div>`);
  parts.push('<div class="body">');
  parts.push('<div class="message-head">');
  parts.push(`<span class="author">${escapeHtml(display)}</span>`);
  if (isBot) parts.push('<span class="bot-tag">App</span>');
  if (ts) parts.push(`<span class="timestamp">${escapeHtml(ts)}</span>`);
  parts.push('</div>');
  parts.push('<div class="bubble">');
  parts.push(renderTextBlock(msg, lookup, messageById));
  parts.push(renderAttachments(msg, options.attachmentLinks));
  parts.push(renderReactions(msg));
  parts.push('</div>');
  parts.push('</div>');
  parts.push('</article>');
  return parts.join('');
}

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #fafafa;
  --fg: #1f2328;
  --muted: #6b7280;
  --bubble: #ffffff;
  --bubble-bot: #f1f5f9;
  --border: #e5e7eb;
  --thread: #cbd5e1;
  --mention-bg: #eef2ff;
  --mention-fg: #3730a3;
  --reaction-bg: #f3f4f6;
  --code-bg: #f3f4f6;
  --code-fg: #111827;
  --ref-bg: #fef3c7;
  --ref-fg: #92400e;
  --link: #2563eb;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0b0c0f;
    --fg: #e5e7eb;
    --muted: #9ca3af;
    --bubble: #16181d;
    --bubble-bot: #1e2129;
    --border: #2a2d34;
    --thread: #3a3f4b;
    --mention-bg: #1e1b4b;
    --mention-fg: #c7d2fe;
    --reaction-bg: #1f2937;
    --code-bg: #0f1115;
    --code-fg: #e5e7eb;
    --ref-bg: #422006;
    --ref-fg: #fcd34d;
    --link: #93c5fd;
  }
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  background: var(--bg);
  color: var(--fg);
  font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
}
.container { max-width: 1200px; margin: 0 auto; padding: 24px 20px 80px; }
header.space { padding-bottom: 16px; border-bottom: 1px solid var(--border); margin-bottom: 24px; }
header.space h1 { margin: 0 0 4px; font-size: 22px; }
header.space .meta { color: var(--muted); font-size: 12px; }
header.space .meta code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.layout { display: flex; gap: 20px; align-items: flex-start; }
.thread-list {
  width: 340px; flex-shrink: 0;
  border: 1px solid var(--border); border-radius: 10px;
  background: var(--bubble);
  position: sticky; top: 16px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
}
.thread-list-heading {
  font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--muted); padding: 12px 14px 8px;
}
.thread-list-item {
  display: flex; gap: 10px; width: 100%;
  padding: 10px 14px; border: 0;
  border-top: 1px solid var(--border);
  background: transparent; color: inherit;
  text-align: left; cursor: pointer; font: inherit;
}
.thread-list-item:hover { background: var(--reaction-bg); }
.thread-list-item.active { background: var(--mention-bg); }
.avatar-sm { flex: 0 0 28px; width: 28px; height: 28px; font-size: 12px; }
.thread-list-body { flex: 1 1 auto; min-width: 0; }
.thread-list-head {
  display: flex; gap: 8px; align-items: baseline; justify-content: space-between;
}
.thread-list-head .author { font-weight: 600; font-size: 13px; }
.thread-list-head .timestamp { font-size: 11px; flex-shrink: 0; }
.thread-preview {
  color: var(--muted); font-size: 12px; margin-top: 2px;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.thread-replies {
  display: inline-block; margin-top: 6px;
  font-size: 11px; color: var(--mention-fg);
  background: var(--mention-bg); padding: 1px 8px; border-radius: 999px;
}
.thread-detail { flex: 1 1 auto; min-width: 0; }
.thread {
  margin-bottom: 24px; padding-bottom: 16px;
  border-bottom: 1px solid var(--border);
}
.thread:last-child { border-bottom: 0; }
/* When JS toggles single-thread mode, only the active thread is visible. */
.js-loaded .thread { display: none; margin-bottom: 0; padding-bottom: 0; border-bottom: 0; }
.js-loaded .thread.active { display: block; }
@media (max-width: 800px) {
  .layout { flex-direction: column; }
  .thread-list {
    width: 100%; max-height: 320px; position: static;
  }
}
.message { display: flex; gap: 12px; margin: 14px 0; }
.avatar {
  flex: 0 0 36px; width: 36px; height: 36px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  color: white; font-weight: 600; font-size: 14px; user-select: none;
}
.body { flex: 1 1 auto; min-width: 0; }
.message-head { display: flex; align-items: baseline; gap: 8px; margin-bottom: 2px; }
.author { font-weight: 600; }
.bot-tag {
  font-size: 11px; padding: 1px 6px; border: 1px solid var(--border);
  border-radius: 999px; color: var(--muted);
}
.timestamp { color: var(--muted); font-size: 12px; }
.bubble {
  background: var(--bubble);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 8px 12px;
  word-break: break-word;
}
.message.bot .bubble { background: var(--bubble-bot); }
.bubble p { margin: 0; }
.bubble p + p { margin-top: 8px; }
.bubble p + .codeblock,
.bubble .codeblock + p,
.bubble .codeblock + .codeblock { margin-top: 8px; }
.bubble p.deleted, .bubble p.empty { color: var(--muted); font-style: italic; }
.bubble a { color: var(--link); text-decoration: none; }
.bubble a:hover { text-decoration: underline; }
.mention {
  background: var(--mention-bg); color: var(--mention-fg);
  padding: 0 4px; border-radius: 4px; font-weight: 500;
}
.ref {
  background: var(--ref-bg); color: var(--ref-fg);
  padding: 0 6px; border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.quote-card {
  display: block;
  background: var(--reaction-bg);
  border-left: 3px solid var(--ref-fg);
  border-radius: 6px;
  padding: 8px 12px;
  margin: 6px 0;
  text-decoration: none;
  color: inherit;
  cursor: pointer;
  transition: background 0.15s;
}
.quote-card:hover { background: var(--mention-bg); }
.quote-author {
  font-size: 12px; font-weight: 600;
  color: var(--mention-fg);
  margin-bottom: 4px;
}
.quote-text {
  position: relative;
  max-height: 4.5em;
  overflow: hidden;
  font-size: 13px;
  color: var(--muted);
  white-space: pre-line;
}
.quote-text::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    transparent 55%,
    var(--reaction-bg) 100%
  );
  pointer-events: none;
}
.quote-card:hover .quote-text::after {
  background: linear-gradient(
    to bottom,
    transparent 0%,
    transparent 55%,
    var(--mention-bg) 100%
  );
}
@keyframes msg-pulse {
  0%   { box-shadow: 0 0 0 4px var(--mention-bg); }
  100% { box-shadow: 0 0 0 0 transparent; }
}
.message.highlight .bubble { animation: msg-pulse 1.6s ease-out; }
.codeblock {
  background: var(--code-bg);
  color: var(--code-fg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 10px 12px;
  margin: 0;
  overflow-x: auto;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.5;
}
.codeblock code {
  font-family: inherit;
  background: transparent;
  padding: 0;
  white-space: pre;
}
.inline-code {
  background: var(--code-bg);
  color: var(--code-fg);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 1px 5px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.attachments { list-style: none; margin: 8px 0 0; padding: 0; }
.attachments li { font-size: 13px; padding: 2px 0; }
.att-image-item { padding: 6px 0 !important; }
.att-image-item a { display: inline-block; cursor: zoom-in; }
.att-image {
  max-width: 100%; max-height: 480px;
  border-radius: 8px; display: block;
  border: 1px solid var(--border);
  background: var(--code-bg);
}
.reactions { margin-top: 6px; display: flex; flex-wrap: wrap; gap: 6px; }
.reaction {
  background: var(--reaction-bg); border: 1px solid var(--border);
  border-radius: 999px; padding: 2px 8px; font-size: 12px;
}
.reaction .count { color: var(--muted); margin-left: 4px; }
`.trim();

const SWITCH_SCRIPT = `
(function () {
  var items = document.querySelectorAll('.thread-list-item');
  var sections = document.querySelectorAll('.thread-detail .thread');
  function activate(key) {
    items.forEach(function (i) { i.classList.toggle('active', i.dataset.thread === key); });
    sections.forEach(function (s) { s.classList.toggle('active', s.dataset.thread === key); });
  }
  items.forEach(function (i) {
    i.addEventListener('click', function () { activate(i.dataset.thread); });
  });
  document.body.classList.add('js-loaded');
  if (items[0]) activate(items[0].dataset.thread);

  function jumpTo(targetId) {
    var target = document.getElementById(targetId);
    if (!target) return false;
    var section = target.closest('.thread');
    if (section && section.dataset.thread) activate(section.dataset.thread);
    requestAnimationFrame(function () {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('highlight');
      setTimeout(function () { target.classList.remove('highlight'); }, 1800);
    });
    return true;
  }

  document.querySelectorAll('.quote-card').forEach(function (card) {
    card.addEventListener('click', function (e) {
      var targetId = card.dataset.quoteTarget;
      if (!targetId) return;
      if (jumpTo(targetId)) e.preventDefault();
    });
  });
})();
`.trim();

export function renderConversationHtml(
  messages: ChatMessage[],
  members: ChatMember[],
  space: ChatSpace,
  options: HtmlRenderOptions = {}
): string {
  const lookup = buildMemberLookup(members);
  const title = space.displayName ?? space.name ?? 'Google Chat conversation';
  const threads = groupByThread(messages);

  // Build a lookup so plain-text refs (rs/<id>, messages/<id>, spaces/.../messages/<id>) can
  // resolve to the actual message object and render as a clickable quote-card.
  const messageById = new Map<string, ChatMessage>();
  for (const msg of messages) {
    if (!msg.name) continue;
    const id = msg.name.split('/').pop();
    if (id) messageById.set(id, msg);
  }

  const out: string[] = [];
  out.push('<!doctype html>');
  out.push('<html lang="ko">');
  out.push('<head>');
  out.push('<meta charset="utf-8">');
  out.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  out.push(`<title>${escapeHtml(title)}</title>`);
  out.push(`<style>${STYLE}</style>`);
  out.push('</head>');
  out.push('<body>');
  out.push('<div class="container">');
  out.push('<header class="space">');
  out.push(`<h1>${escapeHtml(title)}</h1>`);
  const metaBits: string[] = [];
  if (space.name) metaBits.push(`<code>${escapeHtml(space.name)}</code>`);
  if (space.createTime) metaBits.push(`Created ${escapeHtml(formatTimestamp(space.createTime))}`);
  metaBits.push(`${messages.length} messages · ${threads.length} threads`);
  out.push(`<div class="meta">${metaBits.join(' · ')}</div>`);
  out.push('</header>');

  out.push('<div class="layout">');

  // Left pane — thread list (root messages only).
  out.push('<aside class="thread-list" aria-label="Threads">');
  out.push('<div class="thread-list-heading">Threads</div>');
  for (const t of threads) {
    const { display, isBot } = senderLabel(t.root, lookup);
    const ts = formatTimestamp(t.root.createTime);
    const initial = avatarInitial(display);
    const color = avatarColor(display);
    const preview = previewText(t.root);
    out.push(`<button class="thread-list-item" data-thread="${escapeAttr(t.key)}" type="button">`);
    out.push(`<div class="avatar avatar-sm" style="background:${color}">${escapeHtml(initial)}</div>`);
    out.push('<div class="thread-list-body">');
    out.push('<div class="thread-list-head">');
    out.push(`<span class="author">${escapeHtml(display)}${isBot ? ' <span class="bot-tag">App</span>' : ''}</span>`);
    if (ts) out.push(`<span class="timestamp">${escapeHtml(ts)}</span>`);
    out.push('</div>');
    out.push(`<div class="thread-preview">${escapeHtml(preview)}</div>`);
    if (t.replies.length > 0) {
      out.push(`<div class="thread-replies">답장 ${t.replies.length}개</div>`);
    }
    out.push('</div>');
    out.push('</button>');
  }
  out.push('</aside>');

  // Right pane — full thread details.
  out.push('<main class="thread-detail">');
  for (const t of threads) {
    out.push(`<section class="thread" data-thread="${escapeAttr(t.key)}">`);
    out.push(renderMessageArticle(t.root, lookup, options, messageById));
    for (const r of t.replies) {
      out.push(renderMessageArticle(r, lookup, options, messageById));
    }
    out.push('</section>');
  }
  out.push('</main>');

  out.push('</div>'); // /.layout
  out.push('</div>'); // /.container

  out.push(`<script>${SWITCH_SCRIPT}</script>`);
  out.push('</body>');
  out.push('</html>');
  return out.join('\n');
}
