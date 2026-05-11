const URL_PATTERN = /chat\.google\.com(?:\/u\/\d+)?\/(?:room|dm|space|app\/chat)\/([A-Za-z0-9_-]+)/;
const VALID_ID = /^[A-Za-z0-9_-]+$/;

export function parseSpaceId(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new Error('Space input is empty');
  }

  if (trimmed.startsWith('spaces/')) {
    const id = trimmed.slice('spaces/'.length);
    if (!VALID_ID.test(id)) {
      throw new Error(`Invalid space id in canonical form: ${trimmed}`);
    }
    return `spaces/${id}`;
  }

  if (trimmed.includes('chat.google.com')) {
    const match = trimmed.match(URL_PATTERN);
    if (!match) {
      throw new Error(
        `Could not extract space id from URL. Expected /room/<id>, /dm/<id>, /space/<id>, or /app/chat/<id> (optionally with /u/<n> account prefix): ${trimmed}`
      );
    }
    return `spaces/${match[1]}`;
  }

  if (!VALID_ID.test(trimmed)) {
    throw new Error(
      `Invalid space id: ${trimmed}. Expected URL or alphanumeric id (with - or _).`
    );
  }
  return `spaces/${trimmed}`;
}
