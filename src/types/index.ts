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

export type SmartView = "all" | "pinned" | "todos" | "trash";
export type SortBy = "updated" | "created";
export type ThemePreference = "system" | "light" | "dark" | "prism" | "sakura" | "sonar" | "eclipse";
export type LanguageCode = "zh-CN" | "en-US";

export interface NoteFilter {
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
  name: string;
  count: number;
}

export interface SidebarCounts {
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
}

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
  noteIds: string[];
}

export interface NotesChangedEvent {
  kind: string;
  noteId: string | null;
  sourceWindow: string | null;
}
