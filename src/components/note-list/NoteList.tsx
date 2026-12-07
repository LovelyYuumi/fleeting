import { forwardRef } from "react";
import {
  ArrowDownUp,
  CheckSquare,
  Download,
  ExternalLink,
  Image as ImageIcon,
  Pin,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { formatAccelerator, formatRelativeTime } from "@/lib/platform";
import { translate } from "@/i18n";
import type { LanguageCode, NoteSummary, SmartView, SortBy } from "@/types";

interface NoteListProps {
  width: number;
  notes: NoteSummary[];
  selectedNoteId: string | null;
  view: SmartView;
  selectedTag: string | null;
  sortBy: SortBy;
  searchQuery: string;
  language: LanguageCode;
  onSelectNote: (id: string) => void;
  onSelectTag: (tag: string) => void;
  onChangeSort: (sort: SortBy) => void;
  onChangeSearch: (query: string) => void;
  onTogglePin: (id: string) => void;
  onPinToDesktop: (id: string) => void;
  onExportNote: (id: string) => void;
  onSoftDelete: (id: string) => void;
  onRestore: (id: string) => void;
  onPermanentDelete: (id: string) => void;
  onEmptyTrash: () => void;
}

export const NoteList = forwardRef<HTMLInputElement, NoteListProps>(function NoteList(
  {
    width,
    notes,
    selectedNoteId,
    view,
    selectedTag,
    sortBy,
    searchQuery,
    language,
    onSelectNote,
    onSelectTag,
    onChangeSort,
    onChangeSearch,
    onTogglePin,
    onPinToDesktop,
    onExportNote,
    onSoftDelete,
    onRestore,
    onPermanentDelete,
    onEmptyTrash,
  },
  searchInputRef
) {
  const t = (k: string) => translate(language, k);

  const headerTitle = selectedTag
    ? `#${selectedTag}`
    : view === "pinned"
      ? t("sidebar.pinned")
      : view === "todos"
        ? t("sidebar.todos")
        : view === "trash"
          ? t("sidebar.trash")
          : t("sidebar.all");

  const emptyMessage = searchQuery.trim()
    ? t("list.emptySearch")
    : view === "pinned"
      ? t("list.emptyPinned")
      : view === "todos"
        ? t("list.emptyTodos")
        : view === "trash"
          ? t("list.emptyTrash")
          : t("list.emptyAll");

  return (
    <section
      aria-label={headerTitle}
      className="flex h-full shrink-0 flex-col border-r"
      style={{
        width: `${width}px`,
        background: "var(--bg-list)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {/* List Header & Inline Search */}
      <div
        className="space-y-2 border-b px-3 py-2.5"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <h2
              className="truncate text-[13.5px] font-semibold"
              style={{ color: "var(--text-primary)" }}
            >
              {headerTitle}
            </h2>
            <span className="text-[11.5px] tabular-nums" style={{ color: "var(--text-muted)" }}>
              {notes.length}
            </span>
          </div>

          {view === "trash" ? (
            notes.length > 0 && (
              <button
                type="button"
                onClick={onEmptyTrash}
                className="rounded-md px-2 py-0.5 text-[11.5px] font-medium transition-colors"
                style={{
                  background: "var(--danger-soft)",
                  color: "var(--danger)",
                }}
              >
                {t("list.emptyTrashBtn")}
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => onChangeSort(sortBy === "updated" ? "created" : "updated")}
              title={sortBy === "updated" ? t("list.sortUpdated") : t("list.sortCreated")}
              className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--text-secondary)" }}
            >
              <ArrowDownUp size={12} />
              <span>{sortBy === "updated" ? t("list.sortUpdated") : t("list.sortCreated")}</span>
            </button>
          )}
        </div>

        {/* Inline search input */}
        <div
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5"
          style={{
            background: "var(--bg-elevated)",
            borderColor: "var(--border-subtle)",
          }}
        >
          <Search size={13} style={{ color: "var(--text-muted)" }} className="shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder={t("list.searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-[var(--text-muted)]"
            style={{ color: "var(--text-primary)" }}
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onChangeSearch("")}
              style={{ color: "var(--text-muted)" }}
            >
              <X size={13} />
            </button>
          ) : (
            <span className="kbd-pill text-[10px] opacity-70">
              {formatAccelerator("CmdOrCtrl+F")}
            </span>
          )}
        </div>
      </div>

      {/* Note Cards */}
      <div className="fleeting-scroll flex-1 overflow-y-auto p-2 space-y-1.5">
        {notes.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center px-6 text-center">
            <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
              {emptyMessage}
            </p>
          </div>
        ) : (
          notes.map((note) => {
            const isSelected = note.id === selectedNoteId;
            const isTrashed = note.deletedAt !== null;

            return (
              <div
                key={note.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectNote(note.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectNote(note.id);
                  }
                }}
                className={`group relative cursor-pointer rounded-xl border px-3 py-2.5 transition-all ${
                  isSelected ? "" : "hover:bg-[var(--bg-hover)]"
                }`}
                style={{
                  background: isSelected ? "var(--bg-elevated)" : undefined,
                  borderColor: isSelected ? "var(--accent-ring)" : "transparent",
                  boxShadow: isSelected ? "var(--shadow-card)" : "none",
                }}
              >
                {/* Title row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {note.isPinned && !isTrashed && (
                      <Pin
                        size={12}
                        className="shrink-0"
                        style={{ color: "var(--accent)" }}
                      />
                    )}
                    <h3
                      className="truncate text-[13.5px] font-semibold leading-snug"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {note.title || t("list.untitled")}
                    </h3>
                  </div>

                  {/* Quick Hover Actions */}
                  <div
                    className="hidden shrink-0 items-center gap-0.5 rounded-md px-0.5 group-hover:flex"
                    style={{ background: isSelected ? "var(--bg-elevated)" : "var(--bg-list)" }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {isTrashed ? (
                      <>
                        <IconAction
                          title={t("list.restore")}
                          onClick={() => onRestore(note.id)}
                        >
                          <RotateCcw size={12} />
                        </IconAction>
                        <IconAction
                          title={t("list.deletePermanently")}
                          danger
                          onClick={() => onPermanentDelete(note.id)}
                        >
                          <Trash2 size={12} />
                        </IconAction>
                      </>
                    ) : (
                      <>
                        <IconAction
                          title={note.isPinned ? t("list.unpinFromTop") : t("list.pinToTop")}
                          active={note.isPinned}
                          onClick={() => onTogglePin(note.id)}
                        >
                          <Pin size={12} />
                        </IconAction>
                        <IconAction
                          title={t("list.pinToDesktop")}
                          onClick={() => onPinToDesktop(note.id)}
                        >
                          <ExternalLink size={12} />
                        </IconAction>
                        <IconAction
                          title={t("list.exportMd")}
                          onClick={() => onExportNote(note.id)}
                        >
                          <Download size={12} />
                        </IconAction>
                        <IconAction
                          title={t("list.moveToTrash")}
                          danger
                          onClick={() => onSoftDelete(note.id)}
                        >
                          <Trash2 size={12} />
                        </IconAction>
                      </>
                    )}
                  </div>
                </div>

                {/* Excerpt */}
                {note.excerpt && (
                  <p
                    className="mt-1 line-clamp-2 text-[12px] leading-relaxed"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {note.excerpt}
                  </p>
                )}

                {/* Meta row: tags, todos, image badge, relative time */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <div className="flex min-w-0 flex-wrap items-center gap-1">
                    {note.todoTotal > 0 && (
                      <span
                        className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-medium"
                        style={{
                          background:
                            note.todoDone === note.todoTotal
                              ? "light-dark(rgba(59,122,87,0.12), rgba(104,176,135,0.16))"
                              : "var(--bg-active)",
                          color:
                            note.todoDone === note.todoTotal
                              ? "var(--success)"
                              : "var(--text-secondary)",
                        }}
                      >
                        <CheckSquare size={10} />
                        {note.todoDone}/{note.todoTotal}
                      </span>
                    )}
                    {note.hasImage && (
                      <span
                        className="inline-flex items-center rounded-full px-1.5 py-0.5"
                        style={{ background: "var(--bg-active)", color: "var(--text-secondary)" }}
                      >
                        <ImageIcon size={10} />
                      </span>
                    )}
                    {note.tags.slice(0, 2).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTag(tag);
                        }}
                        className="max-w-[110px] truncate rounded-full px-1.5 py-0.5 font-medium transition-opacity hover:opacity-80"
                        style={{
                          background: "var(--accent-soft)",
                          color: "var(--accent)",
                        }}
                      >
                        #{tag}
                      </button>
                    ))}
                    {note.tags.length > 2 && (
                      <span style={{ color: "var(--text-muted)" }}>+{note.tags.length - 2}</span>
                    )}
                  </div>

                  <span className="shrink-0 tabular-nums" style={{ color: "var(--text-muted)" }}>
                    {formatRelativeTime(
                      sortBy === "created" ? note.createdAt : note.updatedAt,
                      language
                    )}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
});

function IconAction({
  title,
  active,
  danger,
  onClick,
  children,
}: {
  title: string;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className="flex h-6 w-6 items-center justify-center rounded transition-colors hover:bg-[var(--bg-hover)]"
      style={{
        color: danger
          ? "var(--danger)"
          : active
            ? "var(--accent)"
            : "var(--text-secondary)",
      }}
    >
      {children}
    </button>
  );
}
