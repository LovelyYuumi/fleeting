import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppInfo,
  AppSettings,
  AttachmentInfo,
  ExportResult,
  ImportResult,
  Note,
  NoteFilter,
  NoteRevision,
  NotesChangedEvent,
  NoteSummary,
  SearchResult,
  SidebarCounts,
  TagCount,
} from "@/types";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function currentWindowLabel(): string | null {
  return isTauriRuntime() ? getCurrentWindow().label : null;
}

export function disposeTauriListeners(...subscriptions: Promise<UnlistenFn>[]): () => void {
  for (const subscription of subscriptions) {
    void subscription.catch((error) => console.error("Failed to subscribe to Tauri events:", error));
  }
  return () => {
    for (const subscription of subscriptions) void subscription.then((unlisten) => unlisten(), () => {});
  };
}

let cachedAttachmentsDir = "";

export function setAttachmentsDir(dir: string) {
  cachedAttachmentsDir = dir;
}

export function getAttachmentsDir(): string {
  return cachedAttachmentsDir;
}

function joinPath(dir: string, filename: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  const cleanDir = dir.replace(/[\\/]+$/, "");
  return `${cleanDir}${sep}${filename}`;
}

/**
 * Resolves `fleeting-asset://<filename>` to a Tauri asset URL for display in `<img>`.
 */
export function resolveAssetUrl(uri: string, attachmentsDir = cachedAttachmentsDir): string {
  const match = uri.match(/^fleeting-asset:\/\/(?:localhost\/)?([A-Za-z0-9._-]+)$/);
  if (!match) return uri;
  const filename = match[1];
  if (!attachmentsDir || !isTauriRuntime()) return uri;
  return convertFileSrc(joinPath(attachmentsDir, filename));
}

/**
 * Rewrites `fleeting-asset://<filename>` inside Markdown to displayable Tauri asset URLs
 * before loading into Tiptap.
 */
export function hydrateMarkdownAssets(md: string, attachmentsDir = cachedAttachmentsDir): string {
  if (!attachmentsDir || !isTauriRuntime()) return md;
  return md.replace(
    /fleeting-asset:\/\/(?:localhost\/)?([A-Za-z0-9._-]+)/g,
    (_full, filename: string) => convertFileSrc(joinPath(attachmentsDir, filename))
  );
}

/**
 * Rewrites Tauri `asset://` / `http://asset.localhost/` attachment URLs back to portable
 * `fleeting-asset://<filename>` before saving Markdown to SQLite.
 */
export function dehydrateMarkdownAssets(md: string): string {
  return md.replace(
    /(?:https?:\/\/asset\.localhost|asset:\/\/localhost)\/[^)\s"']+?([a-f0-9]{16}\.(?:png|jpg|jpeg|webp|gif|svg|avif))/gi,
    (_full, filename: string) => `fleeting-asset://${filename}`
  );
}

export const api = {
  getAppInfo: () => invoke<AppInfo>("get_app_info"),
  setOnboardingPending: (pending: boolean) => invoke<void>("set_onboarding_pending", { pending }),
  writeEditorClipboard: (text: string, html: string | null) =>
    invoke<void>("write_editor_clipboard", { text, html }),
  createNote: (contentMd: string) => invoke<Note>("create_note", { contentMd }),
  getNote: (noteId: string) => invoke<Note>("get_note", { noteId }),
  updateNote: (noteId: string, contentMd: string, expectedContentHash: string) =>
    invoke<Note>("update_note", { noteId, contentMd, expectedContentHash }),
  listNotes: (filter: NoteFilter) => invoke<NoteSummary[]>("list_notes", { filter }),
  getSidebarCounts: () => invoke<SidebarCounts>("get_sidebar_counts"),
  togglePinNote: (noteId: string) => invoke<Note>("toggle_pin_note", { noteId }),
  softDeleteNote: (noteId: string) => invoke<void>("soft_delete_note", { noteId }),
  restoreNote: (noteId: string) => invoke<Note>("restore_note", { noteId }),
  permanentDeleteNote: (noteId: string) => invoke<void>("permanent_delete_note", { noteId }),
  emptyTrash: () => invoke<number>("empty_trash"),
  searchNotes: (query: string, limit = 40) =>
    invoke<SearchResult[]>("search_notes", { query, limit }),
  listTagsWithCounts: () => invoke<TagCount[]>("list_tags_with_counts"),
  renameTag: (oldName: string, newName: string) =>
    invoke<number>("rename_tag", { oldName, newName }),
  listNoteRevisions: (noteId: string) =>
    invoke<NoteRevision[]>("list_note_revisions", { noteId }),
  restoreNoteRevision: (noteId: string, revisionId: number, expectedContentHash: string) =>
    invoke<Note>("restore_note_revision", { noteId, revisionId, expectedContentHash }),
  saveImageAttachment: (bytes: number[], mimeType: string) =>
    invoke<AttachmentInfo>("save_image_attachment", { bytes, mimeType }),
  readAttachmentDataUrl: (filename: string) =>
    invoke<string>("read_attachment_data_url", { filename }),
  cleanupOrphanAttachments: () => invoke<number>("cleanup_orphan_attachments"),
  getSettings: () => invoke<AppSettings>("get_settings"),
  updateSettings: (settings: AppSettings) => invoke<AppSettings>("update_settings", { settings }),
  getDraft: () => invoke<string>("get_draft"),
  saveDraft: (content: string) => invoke<void>("save_draft", { content }),
  toggleQuickCapture: () => invoke<void>("toggle_quick_capture"),
  hideQuickCapture: () => invoke<void>("hide_quick_capture"),
  toggleMainWindow: () => invoke<void>("toggle_main_window"),
  openMainWindow: (noteId?: string) => invoke<void>("open_main_window", { noteId: noteId ?? null }),
  openPinnedNote: (noteId: string) => invoke<void>("open_pinned_note", { noteId }),
  closePinnedNote: (noteId: string) => invoke<void>("close_pinned_note", { noteId }),
  exportNoteMarkdown: (noteId: string, destPath: string) =>
    invoke<ExportResult>("export_note_markdown", { noteId, destPath }),
  exportAllMarkdownZip: (destPath: string) =>
    invoke<ExportResult>("export_all_markdown_zip", { destPath }),
  importMarkdownFiles: (paths: string[]) =>
    invoke<ImportResult>("import_markdown_files", { paths }),
  openDataFolder: () => invoke<void>("open_data_folder"),

  // Dialog helpers
  pickSaveMarkdownPath: (defaultName: string) =>
    saveDialog({
      defaultPath: `${defaultName}.md`,
      filters: [{ name: "Markdown", extensions: ["md"] }],
    }),
  pickSaveZipPath: () => {
    const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    return saveDialog({
      defaultPath: `fleeting-archive-${today}.zip`,
      filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
    });
  },
  pickImportMarkdownFiles: () =>
    openDialog({
      multiple: true,
      filters: [{ name: "Markdown", extensions: ["md", "markdown"] }],
    }),

  // Event subscriptions
  onNotesChanged: (cb: (payload: NotesChangedEvent) => void): Promise<UnlistenFn> =>
    listen<NotesChangedEvent>("fleeting://notes-changed", (e) => cb(e.payload)),
  onSettingsChanged: (cb: (settings: AppSettings) => void): Promise<UnlistenFn> =>
    listen<AppSettings>("fleeting://settings-changed", (e) => cb(e.payload)),
  onQuickCaptureOpened: (cb: () => void): Promise<UnlistenFn> =>
    listen("fleeting://quick-capture-opened", () => cb()),
  onSelectNote: (cb: (noteId: string) => void): Promise<UnlistenFn> =>
    listen<string>("fleeting://select-note", (e) => cb(e.payload)),
};
