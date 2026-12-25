export interface Note {
  id: string;
  title: string;
  contentMd: string;
  plainText: string;
  excerpt: string;
  isPinned: boolean;
  isArchived: boolean;
  todoTotal: number;
  todoDone: number;
  wordCount: number;
  hasImage: boolean;
  tags: string[];
  contentHash: string;
  syncVersion: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface NoteSummary {
  id: string;
  title: string;
  excerpt: string;
  isPinned: boolean;
  todoTotal: number;
  todoDone: number;
  wordCount: number;
  hasImage: boolean;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export type SmartView = "all" | "pinned" | "todos" | "untagged" | "trash";
export type SortBy = "updated" | "created";
export type ThemePreference = "system" | "light" | "dark" | "prism" | "sakura" | "sonar" | "eclipse";
export type LanguageCode = "zh-CN" | "en-US";

export type CaptureTarget = { kind: "daily" } | { kind: "append"; id: string; hash: string };
export interface Reference { id: string; title: string; hash: string; tasks: string[] }
export interface NoteFilter {
  since?: number;
  after?: { pinned: boolean; time: number; id: string };
  view?: SmartView;
  tag?: string | null;
  sortBy?: SortBy;
  query?: string;
}

export interface SearchResult {
  id: string;
  title: string;
  excerpt: string;
  tags: string[];
  isPinned: boolean;
  updatedAt: number;
  score: number;
}

export interface TagCount {
  totalCount?: number;
  name: string;
  count: number;
}

export interface SidebarCounts {
  untagged: number;
  all: number;
  pinned: number;
  todos: number;
  trash: number;
}

export interface NoteRevision {
  id: number;
  noteId: string;
  contentMd: string;
  contentHash: string;
  createdAt: number;
}

export interface AppSettings {
  theme: ThemePreference;
  themeMotion: boolean;
  language: LanguageCode;
  fontSize: number;
  quickCaptureShortcut: string;
  mainWindowShortcut: string;
  autostart: boolean;
  leftSidebarOpen: boolean;
  listPaneOpen: boolean;
  rightSidebarOpen: boolean;
  leftSidebarWidth: number;
  listPaneWidth: number;
  highlightBold: boolean;
}

export interface UserTemplate {
  name: string;
  body: string;
}

export interface SavedFilter {
  name: string;
  view: SmartView;
  selectedTag: string | null;
  sortBy: SortBy;
  searchQuery: string;
  days: number;
}

export interface AutoBackupConfig {
  parent: string;
  days: number;
  keepCount: number;
  last: number;
}

export interface PinnedWindowState {
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

export interface WorkspacePrefs {
  templates: UserTemplate[];
  savedFilters: SavedFilter[];
  foldedHeadings: Record<string, number[]>;
  autoBackup: AutoBackupConfig;
  pinnedWindows: Record<string, PinnedWindowState>;
}

export interface OrphanAttachmentReport {
  count: number;
  totalBytes: number;
}

export interface OcrResult {
  text: string;
  warning: string | null;
}

export type NoteLinkStatus = "active" | "trashed" | "missing";

export interface AttachmentInfo {
  id: string;
  filename: string;
  assetUri: string;
  filePath: string;
  mimeType: string;
  byteSize: number;
}

export interface AppInfo {
  version: string;
  needsOnboarding: boolean;
  dataDir: string;
  attachmentsDir: string;
  platform: string;
}

export interface ExportResult {
  path: string;
  noteCount: number;
  attachmentCount: number;
}

export interface ImportResult {
  importedCount: number;
  skippedCount: number;
  missingImages: number;
  noteIds: string[];
}

export interface NotesChangedEvent {
  kind: string;
  noteId: string | null;
  sourceWindow: string | null;
}
