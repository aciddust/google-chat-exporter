export interface OAuthClientSecret {
  installed?: {
    client_id: string;
    client_secret: string;
    redirect_uris: string[];
  };
  web?: {
    client_id: string;
    client_secret: string;
    redirect_uris: string[];
  };
}

export interface StoredToken {
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  expiry_date?: number;
}

export interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
  createTime?: string;
  [key: string]: unknown;
}

export interface ChatMember {
  name: string;
  member?: { name?: string; type?: string; displayName?: string };
  role?: string;
  state?: string;
  createTime?: string;
  [key: string]: unknown;
}

export interface ChatAttachment {
  name?: string;
  contentName?: string;
  contentType?: string;
  attachmentDataRef?: { resourceName?: string; attachmentUploadToken?: string };
  driveDataRef?: { driveFileId?: string };
  thumbnailUri?: string;
  downloadUri?: string;
  source?: string;
  [key: string]: unknown;
}

export interface ChatAnnotation {
  type?: string;
  startIndex?: number;
  length?: number;
  userMention?: { user?: { name?: string; displayName?: string }; type?: string };
  slashCommand?: { commandName?: string };
  richLinkMetadata?: unknown;
  [key: string]: unknown;
}

export interface ChatEmoji {
  unicode?: string;
  customEmoji?: { uid?: string };
}

export interface ChatReaction {
  name?: string;
  user?: { name?: string };
  emoji?: ChatEmoji;
}

export interface ChatMessage {
  name: string;
  sender?: { name?: string; displayName?: string; type?: string };
  createTime?: string;
  lastUpdateTime?: string;
  text?: string;
  formattedText?: string;
  thread?: { name?: string };
  attachment?: ChatAttachment[];
  annotations?: ChatAnnotation[];
  emojiReactionSummaries?: Array<{ emoji?: ChatEmoji; reactionCount?: number }>;
  deletionMetadata?: { deletionType?: string };
  attachment_download_errors?: Array<{ index: number; reason: string }>;
  [key: string]: unknown;
}

export interface ExportSummary {
  spaceId: string;
  spaceName: string | undefined;
  outputDir: string;
  messageCount: number;
  attachmentCount: number;
  attachmentErrors: number;
  // Files we deliberately did not download locally (Google Workspace docs/sheets/slides);
  // the attachment link points at the original Drive URL instead.
  attachmentLinked: number;
}
