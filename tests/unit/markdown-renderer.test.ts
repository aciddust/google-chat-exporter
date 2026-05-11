import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderConversation } from '../../scripts/lib/markdown-renderer.js';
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

describe('renderConversation', () => {
  const md = renderConversation(messages, members, space, {
    attachmentLinks: new Map([['spaces/abc/messages/m2:0', 'attachments/m2-report.pdf']]),
  });

  it('includes a title with the space displayName', () => {
    expect(md).toMatch(/^# Test Room$/m);
  });

  it('shows author display names instead of user resource ids', () => {
    expect(md).toContain('Alice');
    expect(md).toContain('Bob');
    expect(md).not.toContain('users/alice');
  });

  it('includes timestamps', () => {
    expect(md).toContain('2026-04-20');
  });

  it('renders @mentions using displayName', () => {
    expect(md).toContain('@Alice');
  });

  it('renders attachments with relative links', () => {
    expect(md).toContain('[📎 report.pdf](attachments/m2-report.pdf)');
  });

  it('renders reactions inline', () => {
    expect(md).toMatch(/👍\s*2/);
  });

  it('marks deleted messages with a placeholder', () => {
    expect(md).toContain('_[deleted message]_');
  });

  it('marks bot messages with [App] prefix', () => {
    expect(md).toMatch(/\[App\] Helper Bot/);
  });

  it('groups messages by thread', () => {
    const t1Index = md.indexOf('Hello team');
    const t1ReplyIndex = md.indexOf('see attached');
    const t2Index = md.indexOf('[deleted message]');
    expect(t1Index).toBeLessThan(t1ReplyIndex);
    expect(t1ReplyIndex).toBeLessThan(t2Index);
  });
});

describe('renderConversation — angle-bracket mentions, code-block respect', () => {
  function render(text: string): string {
    const msg: ChatMessage = {
      name: 'spaces/abc/messages/x',
      sender: { name: 'users/alice', type: 'HUMAN' },
      createTime: '2026-04-25T12:00:00Z',
      thread: { name: 'spaces/abc/threads/x' },
      text,
    };
    return renderConversation([msg], members, space);
  }

  it('rewrites plain @users/<id> outside code blocks', () => {
    const md = render('cc @users/991122334455667788123 please');
    expect(md).not.toContain('991122334455667788123');
    expect(md).toMatch(/@[가-힣 A-Za-z]+/);
  });

  it('rewrites <users/<id>> formattedText form', () => {
    const md = render('Hi <users/991122334455667788123>!');
    expect(md).not.toContain('991122334455667788123');
    expect(md).not.toContain('<users/');
  });

  it('uses embedded name for <users/<id>|Name>', () => {
    const md = render('Hi <users/77889900112233445566|Jane>');
    expect(md).toContain('@Jane');
    expect(md).not.toContain('77889900112233445566');
  });

  it('does NOT substitute mentions inside triple-backtick code blocks', () => {
    const md = render('Code:\n```\n@users/9999\n<users/8888>\n```\n— see above');
    // Raw forms preserved inside the code block
    expect(md).toContain('@users/9999');
    expect(md).toContain('<users/8888>');
  });

  it('does NOT substitute mentions inside inline backticks', () => {
    const md = render('Use `@users/9999` literally as documentation');
    expect(md).toContain('`@users/9999`');
  });

  it('renders <URL|label> as a Markdown link', () => {
    const md = render('see <https://example.com/page|Example Page>');
    expect(md).toContain('[Example Page](https://example.com/page)');
  });

  it('renders bare <URL> as a Markdown autolink', () => {
    const md = render('see <https://example.com/page>');
    expect(md).toContain('<https://example.com/page>');
    // Should not be a `[label](url)` since no label was provided
    expect(md).not.toContain('](https://example.com/page)');
  });

  it('does NOT convert javascript: schemes', () => {
    const md = render('try <javascript:alert(1)|click>');
    expect(md).toContain('<javascript:alert(1)|click>');
    expect(md).not.toContain('[click]');
  });

  it('strips trailing rs/<id>> from combined <users/<id> rs/<id>> reply markers', () => {
    const md = render('<users/991122334455667788123 rs/113959846375314226612> 본문');
    expect(md).toMatch(/@[가-힣 A-Za-z]+/);
    expect(md).not.toContain('113959846375314226612');
    expect(md).not.toMatch(/rs\/\d+>/);
    expect(md).toContain('본문');
  });

  it('does NOT convert links inside triple-backtick code blocks', () => {
    const md = render('```\n<https://example.com|test>\n```');
    expect(md).toContain('<https://example.com|test>');
    expect(md).not.toContain('[test]');
  });
});

describe('renderConversation — inline image attachments', () => {
  function makeMessageWithAttachment(att: ChatMessage['attachment']): ChatMessage[] {
    return [{
      name: 'spaces/abc/messages/m1',
      sender: { name: 'users/alice', type: 'HUMAN' },
      createTime: '2026-04-08T07:00:00Z',
      text: '',
      thread: { name: 'spaces/abc/threads/t1' },
      attachment: att,
    }];
  }

  it('uses Markdown image syntax ![alt](url) for image attachments', () => {
    const md = renderConversation(
      makeMessageWithAttachment([{ contentName: 'pic.png', driveDataRef: { driveFileId: 'f1' } }]),
      members, space,
      { attachmentLinks: new Map([['spaces/abc/messages/m1:0', 'attachments/m1-pic.png']]) },
    );
    expect(md).toContain('![pic.png](attachments/m1-pic.png)');
    expect(md).not.toContain('[📎 pic.png]');
  });

  it('keeps the 📎 link form for non-image attachments', () => {
    const md = renderConversation(
      makeMessageWithAttachment([{ contentName: 'spec.docx', driveDataRef: { driveFileId: 'f2' } }]),
      members, space,
      { attachmentLinks: new Map([['spaces/abc/messages/m1:0', 'attachments/m1-spec.docx']]) },
    );
    expect(md).toContain('[📎 spec.docx](attachments/m1-spec.docx)');
    expect(md).not.toContain('![spec.docx]');
  });

  it('detects images by contentType when extension is absent', () => {
    const md = renderConversation(
      makeMessageWithAttachment([{ contentName: 'pasted', contentType: 'image/png', driveDataRef: { driveFileId: 'f3' } }]),
      members, space,
      { attachmentLinks: new Map([['spaces/abc/messages/m1:0', 'attachments/m1-pasted']]) },
    );
    expect(md).toContain('![pasted](attachments/m1-pasted)');
  });
});
