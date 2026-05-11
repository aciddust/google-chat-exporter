import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderConversationHtml } from '../../scripts/lib/html-renderer.js';
import type { ChatMessage, ChatMember, ChatSpace } from '../../scripts/lib/types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, '..', 'fixtures');

const messages = JSON.parse(
  fs.readFileSync(path.join(fixtures, 'messages.json'), 'utf8')
) as ChatMessage[];
const members = JSON.parse(
  fs.readFileSync(path.join(fixtures, 'members.json'), 'utf8')
) as ChatMember[];
const space: ChatSpace = { name: 'spaces/abc', displayName: 'Test Room' };

describe('renderConversationHtml', () => {
  const html = renderConversationHtml(messages, members, space, {
    attachmentLinks: new Map([['spaces/abc/messages/m2:0', 'attachments/m2-report.pdf']]),
  });

  it('emits a complete HTML document', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html');
    expect(html).toContain('</html>');
    expect(html).toContain('<title>Test Room</title>');
  });

  it('includes inline CSS for offline viewing', () => {
    expect(html).toMatch(/<style>[\s\S]*\.bubble[\s\S]*<\/style>/);
  });

  it('shows author display names instead of user resource ids', () => {
    expect(html).toContain('Alice');
    expect(html).toContain('Bob');
    expect(html).not.toContain('users/alice');
  });

  it('renders @mentions as styled spans using displayName', () => {
    expect(html).toContain('<span class="mention">@Alice</span>');
  });

  it('renders attachments as anchor tags pointing at the local file', () => {
    expect(html).toContain('<a href="attachments/m2-report.pdf">📎 report.pdf</a>');
  });

  it('renders reactions inline with counts', () => {
    expect(html).toMatch(/<span class="reaction">👍 <span class="count">2<\/span><\/span>/);
  });

  it('marks deleted messages with a placeholder', () => {
    expect(html).toContain('<p class="deleted">[deleted message]</p>');
  });

  it('marks bot messages with App tag and bot class', () => {
    expect(html).toContain('class="message bot"');
    expect(html).toContain('<span class="bot-tag">App</span>');
  });

  it('escapes HTML special characters in user content', () => {
    const evil: ChatMessage[] = [
      {
        name: 'spaces/abc/messages/x',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-20T10:00:00Z',
        text: '<script>alert(1)</script> & "quotes"',
        thread: { name: 'spaces/abc/threads/t-evil' },
      },
    ];
    const out = renderConversationHtml(evil, members, space);
    expect(out).not.toContain('<script>alert(1)</script>');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(out).toContain('&amp; &quot;quotes&quot;');
  });

  it('orders messages chronologically across threads', () => {
    const t1 = html.indexOf('Hello team');
    const t2 = html.indexOf('see attached');
    const t3 = html.indexOf('[deleted message]');
    expect(t1).toBeGreaterThan(-1);
    expect(t1).toBeLessThan(t2);
    expect(t2).toBeLessThan(t3);
  });
});

describe('renderConversationHtml — code blocks, plain mentions, refs', () => {
  function render(text: string, extra?: Partial<ChatMessage>): string {
    const msg: ChatMessage = {
      name: 'spaces/abc/messages/x',
      sender: { name: 'users/alice', type: 'HUMAN' },
      createTime: '2026-04-25T12:00:00Z',
      thread: { name: 'spaces/abc/threads/x' },
      text,
      ...extra,
    };
    return renderConversationHtml([msg], members, space);
  }

  it('renders triple-backtick code blocks as <pre><code>', () => {
    const html = render('Look at this:\n```\nfunction foo() {\n  return 1;\n}\n```\nNice.');
    expect(html).toMatch(/<pre class="codeblock"><code>function foo\(\) \{\n  return 1;\n\}<\/code><\/pre>/);
  });

  it('renders inline backtick code as <code>', () => {
    const html = render('Use `npm install` to start.');
    expect(html).toContain('<code class="inline-code">npm install</code>');
  });

  it('escapes HTML special characters inside code blocks', () => {
    const html = render('```\n<script>alert(1)</script>\n```');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('does NOT convert @users/<id> patterns inside code blocks', () => {
    const html = render('Code: ```\n@users/999999999\n``` — that is just sample data.');
    // Code block content stays as raw text, not as a mention span
    expect(html).toContain('@users/999999999</code>');
    // But there should be no mention span ABOUT users/999999999
    const mentionForId = /<span class="mention">@[^<]*<\/span>[\s\S]*?@users\/999999999/;
    expect(mentionForId.test(html)).toBe(false);
  });

  it('renders plain-text @users/<id> using the member lookup when available', () => {
    const html = render('cc @users/alice please');
    expect(html).toContain('<span class="mention">@Alice</span>');
  });

  it('falls back to a deterministic pseudonym for unknown user ids', () => {
    const html1 = render('cc @users/99887766554433221100');
    const html2 = render('cc @users/99887766554433221100');
    // Both renders use the same pseudonym for the same id.
    const m1 = html1.match(/<span class="mention">@([^<]+)<\/span>/);
    const m2 = html2.match(/<span class="mention">@([^<]+)<\/span>/);
    expect(m1).not.toBeNull();
    expect(m2).not.toBeNull();
    expect(m1![1]).toBe(m2![1]);
    // And it does NOT leak the raw numeric id.
    expect(html1).not.toContain('99887766554433221100');
    // And it should NOT show the bare resource form
    expect(html1).not.toMatch(/@users\/\d+/);
  });

  it('renders message reference patterns as ref spans', () => {
    const a = render('see messages/12345');
    expect(a).toContain('<span class="ref" title="message reference">messages/12345</span>');

    const b = render('see rs/67890');
    expect(b).toContain('<span class="ref" title="message reference">rs/67890</span>');

    const c = render('see spaces/abc-def_GHI/messages/m_42');
    expect(c).toContain('<span class="ref" title="message reference">spaces/abc-def_GHI/messages/m_42</span>');
  });

  it('does NOT render reference patterns inside code blocks', () => {
    const html = render('```\nmessages/12345 and rs/67890\n```');
    expect(html).not.toContain('<span class="ref"');
    expect(html).toContain('messages/12345 and rs/67890</code>');
  });

  it('handles concatenated mention + reference like "@users/<id>rs/<id>"', () => {
    // Real Google Chat ids are either pure numeric or pure alphanumeric — they don't switch
    // character classes mid-token, so the user-mention pattern (numeric-id alternative) and the
    // ref pattern stay disjoint.
    const html = render('see @users/99887766554433221100rs/77665544332211009988');
    expect(html).not.toContain('99887766554433221100');
    expect(html).toMatch(/<span class="mention">@[^<]+<\/span>/);
    // No quote-card here (the ref id isn't in the export), so the pill fallback is used.
    expect(html).toContain('<span class="ref" title="message reference">rs/77665544332211009988</span>');
  });

  it('renders Google Chat formattedText angle-bracket mentions <users/<id>>', () => {
    const html = render('Hi <users/991122334455667788123>, please review.');
    expect(html).not.toContain('991122334455667788123');
    expect(html).toMatch(/<span class="mention">@[^<]+<\/span>/);
  });

  it('uses the embedded display name for <users/<id>|Name> form', () => {
    const html = render('Hi <users/77889900112233445566|John Doe>!');
    expect(html).toContain('<span class="mention">@John Doe</span>');
    expect(html).not.toContain('77889900112233445566');
  });

  it('renders angle-bracket message references', () => {
    const html = render('see <spaces/abc-DEF/messages/m_42>');
    expect(html).toContain('<span class="ref" title="message reference">spaces/abc-DEF/messages/m_42</span>');
  });

  it('does NOT convert angle-bracket mentions inside code blocks', () => {
    const html = render('```\n<users/123456789>\n```');
    // Raw id stays inside the code block as literal text
    expect(html).toContain('&lt;users/123456789&gt;</code>');
    // No mention span produced for that range
    expect(html).not.toMatch(/<span class="mention">@[^<]*<\/span>[\s\S]*<users\/123456789>/);
  });

  it('renders <URL|label> as an anchor with the label text', () => {
    const url = 'https://various.foodsafetykorea.go.kr/nutrient/general/down/historyList.do';
    const label = '식품의약품안전처 식품영양성분 데이터베이스';
    const html = render(`참고: <${url}|${label}>`);
    expect(html).toContain(
      `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`,
    );
  });

  it('renders bare <URL> as an anchor with the URL as label', () => {
    const html = render('see <https://example.com/page>');
    expect(html).toContain(
      '<a href="https://example.com/page" target="_blank" rel="noopener noreferrer">https://example.com/page</a>',
    );
  });

  it('renders mailto: angle-bracket links', () => {
    const html = render('contact <mailto:foo@example.com|Email Foo>');
    expect(html).toContain(
      '<a href="mailto:foo@example.com" target="_blank" rel="noopener noreferrer">Email Foo</a>',
    );
  });

  it('does NOT convert javascript: schemes (security)', () => {
    const html = render('try <javascript:alert(1)|click>');
    expect(html).not.toContain('<a ');
    // Stays as plain (escaped) text
    expect(html).toContain('&lt;javascript:alert(1)|click&gt;');
  });

  it('does NOT convert links inside code blocks', () => {
    const html = render('```\n<https://example.com|test>\n```');
    expect(html).not.toContain('<a href="https://example.com"');
    expect(html).toContain('&lt;https://example.com|test&gt;</code>');
  });

  it('uses pseudonym when the member entry has no displayName', () => {
    const onlyId: ChatMember[] = [
      {
        name: 'spaces/x/members/u1',
        member: { name: 'users/112829549139786113973', type: 'HUMAN' },
        // displayName intentionally missing — Google returns this for external/deleted accounts
      },
    ];
    const messages: ChatMessage[] = [
      {
        name: 'spaces/x/messages/m1',
        sender: { name: 'users/112829549139786113973', type: 'HUMAN' },
        createTime: '2026-04-08T07:01:45Z',
        text: '안녕하세요',
        thread: { name: 'spaces/x/threads/t1' },
      },
    ];
    const html = renderConversationHtml(messages, onlyId, { name: 'spaces/x', displayName: 'Test Room' });
    expect(html).not.toContain('users/112829549139786113973');
    // Author label is a pseudonym, not the raw resource id
    const author = html.match(/<span class="author">([^<]+)<\/span>/);
    expect(author).not.toBeNull();
    expect(author![1]).not.toMatch(/^users\//);
    expect(author![1]!.length).toBeGreaterThan(0);
  });

  it('treats a sender.displayName that is a resource name as missing', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/x/messages/m1',
        sender: {
          name: 'users/77889900112233445566',
          // Google sometimes echoes the resource id into displayName for unresolved users.
          displayName: 'users/77889900112233445566',
          type: 'HUMAN',
        },
        createTime: '2026-04-08T07:01:45Z',
        text: 'hi',
        thread: { name: 'spaces/x/threads/t1' },
      },
    ];
    const html = renderConversationHtml(messages, [], { name: 'spaces/x' });
    expect(html).not.toContain('users/77889900112233445566');
  });

  it('produces different pseudonyms for different unresolved senders', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/x/messages/m1',
        sender: { name: 'users/112829549139786113973', type: 'HUMAN' },
        createTime: '2026-04-08T07:01:45Z',
        text: '첫번째',
        thread: { name: 'spaces/x/threads/t1' },
      },
      {
        name: 'spaces/x/messages/m2',
        sender: { name: 'users/113959846375314226612', type: 'HUMAN' },
        createTime: '2026-04-08T07:04:20Z',
        text: '두번째',
        thread: { name: 'spaces/x/threads/t2' },
      },
    ];
    const html = renderConversationHtml(messages, [], { name: 'spaces/x' });
    // Each thread root appears in both the left list and the right detail panel,
    // so the two distinct pseudonyms occur multiple times — assert distinctness.
    const authors = [...html.matchAll(/<span class="author">([^<]+)<\/span>/g)].map((m) => m[1]);
    const unique = new Set(authors);
    expect(unique.size).toBe(2);
  });
});

describe('renderConversationHtml — two-pane thread layout', () => {
  function buildMessages(): ChatMessage[] {
    return [
      {
        name: 'spaces/abc/messages/r1',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T09:00:00Z',
        text: '루트1',
        thread: { name: 'spaces/abc/threads/t1' },
      },
      {
        name: 'spaces/abc/messages/r1c1',
        sender: { name: 'users/bob', type: 'HUMAN' },
        createTime: '2026-04-08T09:05:00Z',
        text: '답장1-1',
        thread: { name: 'spaces/abc/threads/t1' },
      },
      {
        name: 'spaces/abc/messages/r1c2',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T09:10:00Z',
        text: '답장1-2',
        thread: { name: 'spaces/abc/threads/t1' },
      },
      {
        name: 'spaces/abc/messages/r2',
        sender: { name: 'users/bob', type: 'HUMAN' },
        createTime: '2026-04-08T09:08:00Z', // earlier than r1c2 — exercises chronological interleave
        text: '루트2',
        thread: { name: 'spaces/abc/threads/t2' },
      },
    ];
  }

  it('emits a sticky thread list on the left and one section per thread on the right', () => {
    const html = renderConversationHtml(buildMessages(), members, space);
    expect(html).toContain('class="thread-list"');
    expect(html).toContain('class="thread-detail"');
    // Two threads → two list items
    const items = html.match(/<button class="thread-list-item"[^>]*>/g) ?? [];
    expect(items.length).toBe(2);
    // Two threads → two detail sections
    const sections = html.match(/<section class="thread"[^>]*>/g) ?? [];
    expect(sections.length).toBe(2);
  });

  it('shows the reply count on threads with replies', () => {
    const html = renderConversationHtml(buildMessages(), members, space);
    // t1 has 2 replies, t2 has 0. Only t1 should display the count badge.
    const replyBadges = html.match(/class="thread-replies"/g) ?? [];
    expect(replyBadges.length).toBe(1);
    expect(html).toContain('답장 2개');
  });

  it('keeps replies grouped under their root, not interleaved with other roots', () => {
    const html = renderConversationHtml(buildMessages(), members, space);
    // Within the t1 detail section, the reply 답장1-2 (09:10) should appear before t2's section
    // even though chronologically 루트2 (09:08) is earlier.
    const reply12Idx = html.indexOf('답장1-2');
    const root2Idx = html.lastIndexOf('루트2'); // last occurrence is in the right pane detail
    expect(reply12Idx).toBeGreaterThan(-1);
    expect(root2Idx).toBeGreaterThan(-1);
    expect(reply12Idx).toBeLessThan(root2Idx);
  });

  it('orders threads in the left list by root createTime', () => {
    const html = renderConversationHtml(buildMessages(), members, space);
    const list = html.match(/<aside class="thread-list"[\s\S]*?<\/aside>/);
    expect(list).not.toBeNull();
    const t1Idx = list![0].indexOf('루트1');
    const t2Idx = list![0].indexOf('루트2');
    expect(t1Idx).toBeGreaterThan(-1);
    expect(t2Idx).toBeGreaterThan(-1);
    expect(t1Idx).toBeLessThan(t2Idx);
  });

  it('inlines a switch script that activates a thread on click', () => {
    const html = renderConversationHtml(buildMessages(), members, space);
    expect(html).toContain('<script>');
    expect(html).toContain("classList.toggle('active'");
    expect(html).toContain("classList.add('js-loaded')");
  });
});

describe('renderConversationHtml — message-reference quote cards', () => {
  it('resolves rs/<id> to a clickable quote-card when the message exists in this export', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/abc/messages/AAAA1234567890',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T07:01:45Z',
        text: '안녕하세요. 영양소 정보 정리해서 공유드립니다.',
        thread: { name: 'spaces/abc/threads/t1' },
      },
      {
        name: 'spaces/abc/messages/BBBB9876543210',
        sender: { name: 'users/bob', type: 'HUMAN' },
        createTime: '2026-04-08T07:10:00Z',
        text: 'rs/AAAA1234567890 잘 받았습니다',
        thread: { name: 'spaces/abc/threads/t2' },
      },
    ];
    const html = renderConversationHtml(messages, members, space);
    expect(html).toContain('class="quote-card"');
    expect(html).toContain('data-quote-target="msg-AAAA1234567890"');
    // The quote-card shows the referenced message's snippet, not the raw rs/<id>.
    expect(html).toMatch(/<div class="quote-text"><span[^>]*>안녕하세요\. 영양소 정보/);
    // Original ref id (rs/...) is NOT visible to the user as a pill any more.
    const pillRefs = html.match(/<span class="ref"[^>]*>rs\/AAAA1234567890<\/span>/g) ?? [];
    expect(pillRefs.length).toBe(0);
  });

  it('falls back to a pill badge when the reference cannot be resolved', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/abc/messages/m1',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T07:01:45Z',
        text: 'see rs/UNKNOWN_MISSING_ID for details',
        thread: { name: 'spaces/abc/threads/t1' },
      },
    ];
    const html = renderConversationHtml(messages, members, space);
    expect(html).not.toContain('class="quote-card"');
    expect(html).toContain('<span class="ref" title="message reference">rs/UNKNOWN_MISSING_ID</span>');
  });

  it('gives every message an id="msg-<sanitized-id>" anchor for ref jumps', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/abc/messages/AAAA1234567890',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T07:01:45Z',
        text: 'hi',
        thread: { name: 'spaces/abc/threads/t1' },
      },
    ];
    const html = renderConversationHtml(messages, members, space);
    expect(html).toContain('id="msg-AAAA1234567890"');
  });

  it('renders quote-card as a block element so it breaks out of <p>', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/abc/messages/TARGET_001',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T07:00:00Z',
        text: 'original message',
        thread: { name: 'spaces/abc/threads/t1' },
      },
      {
        name: 'spaces/abc/messages/REPLY_001',
        sender: { name: 'users/bob', type: 'HUMAN' },
        createTime: '2026-04-08T07:05:00Z',
        text: 'rs/TARGET_001\n응답 본문입니다',
        thread: { name: 'spaces/abc/threads/t2' },
      },
    ];
    const html = renderConversationHtml(messages, members, space);
    // Quote-card should appear as a sibling of <p>, not nested inside one.
    expect(html).not.toMatch(/<p>[^<]*<a class="quote-card"/);
  });

  it('inlines a script handler that activates the target thread and scrolls', () => {
    const messages: ChatMessage[] = [
      {
        name: 'spaces/abc/messages/A',
        sender: { name: 'users/alice', type: 'HUMAN' },
        createTime: '2026-04-08T07:00:00Z',
        text: 'first',
        thread: { name: 'spaces/abc/threads/t1' },
      },
      {
        name: 'spaces/abc/messages/B',
        sender: { name: 'users/bob', type: 'HUMAN' },
        createTime: '2026-04-08T07:05:00Z',
        text: 'rs/A',
        thread: { name: 'spaces/abc/threads/t2' },
      },
    ];
    const html = renderConversationHtml(messages, members, space);
    expect(html).toContain('quoteTarget');
    expect(html).toContain('scrollIntoView');
    expect(html).toContain("classList.add('highlight')");
  });
});

describe('renderConversationHtml — inline image attachments', () => {
  function withAtt(att: ChatMessage['attachment']): ChatMessage[] {
    return [{
      name: 'spaces/abc/messages/m1',
      sender: { name: 'users/alice', type: 'HUMAN' },
      createTime: '2026-04-08T07:00:00Z',
      text: '',
      thread: { name: 'spaces/abc/threads/t1' },
      attachment: att,
    }];
  }

  it('renders an image attachment as inline <img> with thumbnail-friendly link', () => {
    const html = renderConversationHtml(
      withAtt([{ contentName: 'screenshot.png', driveDataRef: { driveFileId: 'f1' } }]),
      members, space,
      { attachmentLinks: new Map([['spaces/abc/messages/m1:0', 'attachments/m1-screenshot.png']]) },
    );
    expect(html).toContain('<img src="attachments/m1-screenshot.png"');
    expect(html).toContain('alt="screenshot.png"');
    expect(html).toContain('class="att-image"');
    expect(html).toContain('loading="lazy"');
    // Wrapped in an anchor so users can click to open full-size in a new tab
    expect(html).toMatch(/<a href="attachments\/m1-screenshot\.png"[^>]*target="_blank"[^>]*>\s*<img/);
  });

  it('detects images by contentType when filename has no extension', () => {
    const html = renderConversationHtml(
      withAtt([{ contentName: 'pasted', contentType: 'image/jpeg', driveDataRef: { driveFileId: 'f2' } }]),
      members, space,
      { attachmentLinks: new Map([['spaces/abc/messages/m1:0', 'attachments/m1-pasted']]) },
    );
    expect(html).toContain('<img src="attachments/m1-pasted"');
  });

  it('keeps non-image attachments rendered as 📎 link list items', () => {
    const html = renderConversationHtml(
      withAtt([{ contentName: 'report.pdf', driveDataRef: { driveFileId: 'f3' } }]),
      members, space,
      { attachmentLinks: new Map([['spaces/abc/messages/m1:0', 'attachments/m1-report.pdf']]) },
    );
    expect(html).toContain('<a href="attachments/m1-report.pdf">📎 report.pdf</a>');
    expect(html).not.toContain('<img');
  });

  it('strips the trailing rs/<id>> from a combined <users/<id> rs/<id>> reply marker', () => {
    const messages: ChatMessage[] = [{
      name: 'spaces/abc/messages/m1',
      sender: { name: 'users/alice', type: 'HUMAN' },
      createTime: '2026-04-22T01:06:41Z',
      text: '<users/991122334455667788123 rs/113959846375314226612> 안녕하세요 본문',
      thread: { name: 'spaces/abc/threads/t1' },
    }];
    const html = renderConversationHtml(messages, [], { name: 'spaces/abc' });
    // Mention is rendered (pseudonym since not in members)
    expect(html).toMatch(/<span class="mention">@[^<]+<\/span>/);
    // The trailing rs/<id>> is gone — neither the raw id, the rs/ prefix, nor the dangling > leak
    expect(html).not.toContain('113959846375314226612');
    expect(html).not.toMatch(/rs\/\d+>/);
    // Body still rendered
    expect(html).toContain('안녕하세요 본문');
  });

  it('handles mixed image + non-image in the same message', () => {
    const html = renderConversationHtml(
      withAtt([
        { contentName: 'pic.gif', driveDataRef: { driveFileId: 'a' } },
        { contentName: 'spec.docx', driveDataRef: { driveFileId: 'b' } },
      ]),
      members, space,
      {
        attachmentLinks: new Map([
          ['spaces/abc/messages/m1:0', 'attachments/m1-pic.gif'],
          ['spaces/abc/messages/m1:1', 'attachments/m1-spec.docx'],
        ]),
      },
    );
    expect(html).toContain('<img src="attachments/m1-pic.gif"');
    expect(html).toContain('<a href="attachments/m1-spec.docx">📎 spec.docx</a>');
  });
});
