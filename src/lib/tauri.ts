import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  AppInfo,
  CaptureTarget,
  Reference,
  AppSettings,
  AttachmentInfo,
  AutoBackupConfig,
  ExportResult,
  ImportResult,
  Note,
  NoteFilter,
  NoteLinkStatus,
  NoteRevision,
  NotesChangedEvent,
  NoteSummary,
  OcrResult,
  OrphanAttachmentReport,
  PinnedWindowState,
  SavedFilter,
  SearchResult,
  SidebarCounts,
  TagCount,
  UserTemplate,
  WorkspacePrefs,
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
  listNotes: ({ after, ...filter }: NoteFilter) =>
    invoke<NoteSummary[]>("list_notes", { filter, after: after ?? null }),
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
  getRevisionContent: (noteId: string, revisionId: number) =>
    invoke<string>("get_revision_content", { noteId, revisionId }),
  restoreNoteRevision: (noteId: string, revisionId: number, expectedContentHash: string) =>
    invoke<Note>("restore_note_revision", { noteId, revisionId, expectedContentHash }),
  saveImageAttachment: (bytes: Uint8Array | ArrayBuffer, mimeType: string) =>
    invoke<AttachmentInfo>("save_image_attachment", bytes, {
      headers: { "x-mime-type": mimeType },
    }),
  scanOrphanAttachments: () => invoke<OrphanAttachmentReport>("scan_orphan_attachments"),
  cleanupOrphanAttachments: () => invoke<OrphanAttachmentReport>("cleanup_orphan_attachments"),
  toggleOpenTask: (
    noteId: string,
    ordinal: number,
    expectedOpenCount: number,
    expectedContentHash: string,
  ) =>
    invoke<Note>("toggle_open_task", {
      noteId,
      ordinal,
      expectedOpenCount,
      expectedContentHash,
    }),
  checkNoteLinks: (noteIds: string[]) =>
    invoke<Record<string, NoteLinkStatus>>("check_note_links", { noteIds }),
  getWorkspacePrefs: () => invoke<WorkspacePrefs>("get_workspace_prefs"),
  saveTemplates: (templates: UserTemplate[]) => invoke<void>("save_templates", { templates }),
  saveSavedFilters: (filters: SavedFilter[]) => invoke<void>("save_saved_filters", { filters }),
  saveFoldedHeadings: (noteId: string, headings: number[]) =>
    invoke<void>("save_folded_headings", { noteId, headings }),
  saveAutoBackupConfig: (config: AutoBackupConfig) =>
    invoke<void>("save_auto_backup_config", { config }),
  savePinnedWindowState: (noteId: string, state: PinnedWindowState) =>
    invoke<void>("save_pinned_window_state", { noteId, state }),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  recognizeAttachmentOcr: (filename: string) =>
    invoke<OcrResult>("recognize_attachment_ocr", { filename }),
  saveOriginal: async (filename: string) => {
    const dest = await saveDialog({ defaultPath: filename,
      filters: [{ name: "Image", extensions: [filename.split(".").pop()!] }] });
    if (!dest) return false;
    await invoke<void>("save_original_image", { filename, dest });
    return true;
  },
  readAttachmentDataUrl: (filename: string) =>
    invoke<string>("read_attachment_data_url", { filename }),
  references: (target: string | null, offset: number) =>
    invoke<Reference[]>("note_references", { target, offset }),
  commitQuickCapture: (requestId: string, content: string, target?: CaptureTarget) =>
    invoke<string>("commit_quick_capture", { requestId, content, target: target ?? null }),
  getSettings: () => invoke<AppSettings>("get_settings"),
  updateSettings: (settings: AppSettings) => invoke<AppSettings>("update_settings", { settings }),
  getDraft: () => invoke<string>("get_draft"),
  saveDraft: (content: string) => invoke<void>("save_draft", { content }),
  toggleQuickCapture: () => invoke<void>("toggle_quick_capture"),
  hideQuickCapture: (restoreFocus = true) =>
    invoke<void>("hide_quick_capture", { restoreFocus }),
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
  pickDirectory: (title: string) => openDialog({ directory: true, multiple: false, title }),
  createBackup: (parent: string, automatic = false, keepCount = 0) =>
    invoke<ExportResult>("create_backup", { parent, automatic, keepCount }),
  restoreBackupCopy: (source: string, parent: string) =>
    invoke<ExportResult>("restore_backup_copy", { source, parent }),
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
  onCloseRequest: (cb: () => void) => listen("fleeting://request-close", cb),
  onExitBlocked: (cb: () => void) => listen("fleeting://exit-blocked", cb),
  onQuickCaptureOpened: (cb: () => void): Promise<UnlistenFn> =>
    listen("fleeting://quick-capture-opened", () => cb()),
  onSelectNote: (cb: (noteId: string) => void): Promise<UnlistenFn> =>
    listen<string>("fleeting://select-note", (e) => cb(e.payload)),
  onWindowVisibility: (cb: (visible: boolean) => void): Promise<UnlistenFn> =>
    listen<boolean>("fleeting://window-visibility", (e) => cb(e.payload)),
  onWorkspacePrefsChanged: (cb: (section: string) => void): Promise<UnlistenFn> =>
    listen<string>("fleeting://workspace-prefs-changed", (e) => cb(e.payload)),
};
