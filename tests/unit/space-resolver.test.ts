import { describe, it, expect } from 'vitest';
import { parseSpaceId } from '../../scripts/lib/space-resolver.js';

describe('parseSpaceId', () => {
  it('parses room URL', () => {
    expect(parseSpaceId('https://chat.google.com/room/AAQAGxSn-Ys?cls=7'))
      .toBe('spaces/AAQAGxSn-Ys');
  });

  it('parses room URL without query', () => {
    expect(parseSpaceId('https://chat.google.com/room/AAQAGxSn-Ys'))
      .toBe('spaces/AAQAGxSn-Ys');
  });

  it('parses dm URL', () => {
    expect(parseSpaceId('https://chat.google.com/dm/abc123'))
      .toBe('spaces/abc123');
  });

  it('parses space URL', () => {
    expect(parseSpaceId('https://chat.google.com/space/xyz789'))
      .toBe('spaces/xyz789');
  });

  it('parses /u/<n>/app/chat/<id> URL', () => {
    expect(parseSpaceId('https://chat.google.com/u/1/app/chat/AAQAs0baabM'))
      .toBe('spaces/AAQAs0baabM');
  });

  it('parses /app/chat/<id> URL without account prefix', () => {
    expect(parseSpaceId('https://chat.google.com/app/chat/abc123'))
      .toBe('spaces/abc123');
  });

  it('parses /u/<n>/room/<id> URL with account prefix', () => {
    expect(parseSpaceId('https://chat.google.com/u/0/room/AAQAGxSn-Ys'))
      .toBe('spaces/AAQAGxSn-Ys');
  });

  it('ignores trailing path segments after the space id', () => {
    expect(parseSpaceId('https://chat.google.com/u/1/app/chat/AAQAs0baabM/threads/foo?cls=7'))
      .toBe('spaces/AAQAs0baabM');
  });

  it('accepts already-prefixed canonical form', () => {
    expect(parseSpaceId('spaces/AAQAGxSn-Ys')).toBe('spaces/AAQAGxSn-Ys');
  });

  it('accepts raw spaceId', () => {
    expect(parseSpaceId('AAQAGxSn-Ys')).toBe('spaces/AAQAGxSn-Ys');
  });

  it('trims whitespace', () => {
    expect(parseSpaceId('  AAQAGxSn-Ys  ')).toBe('spaces/AAQAGxSn-Ys');
  });

  it('throws on empty string', () => {
    expect(() => parseSpaceId('')).toThrow(/empty/i);
  });

  it('throws on URL without recognizable space segment', () => {
    expect(() => parseSpaceId('https://chat.google.com/'))
      .toThrow(/could not extract space id/i);
  });

  it('throws on input with invalid characters', () => {
    expect(() => parseSpaceId('bad id with spaces'))
      .toThrow(/invalid/i);
  });
});
