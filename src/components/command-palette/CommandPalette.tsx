import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Archive,
  FilePlus2,
  FileText,
  Globe,
  Keyboard,
  Maximize2,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  SunMoon,
} from "lucide-react";
import { api, isTauriRuntime } from "@/lib/tauri";
import { formatAccelerator, formatRelativeTime } from "@/lib/platform";
import { useModalDialog } from "@/lib/dialogDismiss";
import { translate } from "@/i18n";
import type { LanguageCode, SearchResult } from "@/types";

export interface CommandActions {
  find: () => void;
  newNote: () => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  toggleList: () => void;
  toggleFocus: () => void;
  toggleTheme: () => void;
  toggleLang: () => void;
  openSettings: () => void;
  openShortcuts: () => void;
  exportAllZip: () => void;
}

interface RecentNoteItem {
  id: string;
  title: string;
  updatedAt?: number;
}

interface CommandPaletteProps {
  open: boolean;
  language: LanguageCode;
  recentNotes?: RecentNoteItem[];
  onClose: () => void;
  onSelectNote: (noteId: string, query: string) => void;
  actions: CommandActions;
}

type PaletteItem =
  | { kind: "note"; note: SearchResult }
  | { kind: "recent"; id: string; title: string; updatedAt?: number }
  | { kind: "action"; id: string; label: string; shortcut?: string; icon: React.ReactNode; run: () => void };

export function CommandPalette({
  open,
  language,
  recentNotes = [],
  onClose,
  onSelectNote,
  actions,
}: CommandPaletteProps) {
  const t = useCallback((k: string) => translate(language, k), [language]);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [composing, setComposing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [noteResults, setNoteResults] = useState<SearchResult[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useModalDialog(dialogRef, open, onClose);

  useEffect(() => {
    if (open) {
      setQuery("");
      setComposing(false);
      setFailed(false);
      setSelectedIndex(0);
      setNoteResults([]);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const isCommandOnly = query.trimStart().startsWith(">");
  const cleanQuery = isCommandOnly ? query.trimStart().slice(1).trim() : query.trim();

  useEffect(() => {
    if (!open || composing || isCommandOnly || !cleanQuery) {
      setNoteResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      if (!isTauriRuntime()) return;
      try {
        const res = await api.searchNotes(cleanQuery, 20);
        if (!cancelled) {
          setNoteResults(res);
          setSelectedIndex(0);
        }
      } catch (e) {
        if (!cancelled) setFailed(true);
      }
    }, 90);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, composing, isCommandOnly, cleanQuery]);

  const allActions: PaletteItem[] = useMemo(
    () => [
      {
        kind: "action",
        id: "new",
        label: t("command.actionNewNote"),
        shortcut: formatAccelerator("CmdOrCtrl+N"),
        icon: <FilePlus2 size={14} />,
        run: actions.newNote,
      },
      {
        kind: "action",
        id: "find",
        label: t("write.find"),
        shortcut: formatAccelerator("CmdOrCtrl+Shift+F"),
        icon: <Search size={14} />,
        run: actions.find,
      },
      {
        kind: "action",
        id: "left",
        label: t("command.actionToggleLeft"),
        shortcut: formatAccelerator("CmdOrCtrl+B"),
        icon: <PanelLeft size={14} />,
        run: actions.toggleLeft,
      },
      {
        kind: "action",
        id: "right",
        label: t("command.actionToggleRight"),
        shortcut: formatAccelerator("Alt+CmdOrCtrl+B"),
        icon: <PanelRight size={14} />,
        run: actions.toggleRight,
      },
      {
        kind: "action",
        id: "list",
        label: t("command.actionToggleList"),
        shortcut: formatAccelerator("CmdOrCtrl+Shift+L"),
        icon: <PanelLeft size={14} />,
        run: actions.toggleList,
      },
      {
        kind: "action",
        id: "focus",
        label: t("command.actionFocusMode"),
        shortcut: formatAccelerator("CmdOrCtrl+\\"),
        icon: <Maximize2 size={14} />,
        run: actions.toggleFocus,
      },
      {
        kind: "action",
        id: "theme",
        label: t("command.actionToggleTheme"),
        icon: <SunMoon size={14} />,
        run: actions.toggleTheme,
      },
      {
        kind: "action",
        id: "lang",
        label: t("command.actionToggleLang"),
        icon: <Globe size={14} />,
        run: actions.toggleLang,
      },
      {
        kind: "action",
        id: "shortcuts",
        label: t("command.actionOpenShortcuts"),
        shortcut: formatAccelerator("CmdOrCtrl+/"),
        icon: <Keyboard size={14} />,
        run: actions.openShortcuts,
      },
      {
        kind: "action",
        id: "export",
        label: t("command.actionExportAll"),
        icon: <Archive size={14} />,
        run: actions.exportAllZip,
      },
      {
        kind: "action",
        id: "settings",
        label: t("command.actionOpenSettings"),
        shortcut: formatAccelerator("CmdOrCtrl+,"),
        icon: <Settings size={14} />,
        run: actions.openSettings,
      },
    ],
    [t, actions]
  );

  const items: PaletteItem[] = useMemo(() => {
    const q = cleanQuery.toLowerCase();
    const matchedActions = allActions.filter(
      (a) => a.kind === "action" && (!q || a.label.toLowerCase().includes(q))
    );
    if (isCommandOnly) return matchedActions;

    const noteItems: PaletteItem[] = noteResults.map((note) => ({ kind: "note", note }));
    if (!q) {
      const recentItems: PaletteItem[] = recentNotes
        .slice(0, 6)
        .map((n) => ({ kind: "recent", id: n.id, title: n.title, updatedAt: n.updatedAt }));
      return [...recentItems, ...matchedActions];
    }
    return [...noteItems, ...matchedActions];
  }, [allActions, cleanQuery, isCommandOnly, noteResults, recentNotes]);

  useEffect(() => {
    dialogRef.current?.querySelectorAll("[data-palette-result]")[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, items]);

  const executeItem = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      dialogRef.current?.close();
      if (item.kind === "note") {
        onSelectNote(item.note.id, cleanQuery);
      } else if (item.kind === "recent") {
        onSelectNote(item.id, "");
      } else {
        item.run();
      }
    },
    [onSelectNote, cleanQuery]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (composing || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      executeItem(items[selectedIndex]);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-label={t("command.placeholder")}
      className="w-[560px] overflow-hidden"
    >
      <div className="flex flex-col">
        <div
          className="flex items-center gap-2.5 border-b px-4 py-3"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <Search size={16} style={{ color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(e) => {
              setFailed(false);
              if (e.target.value.trim() !== query.trim()) setNoteResults([]);
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t("command.placeholder")}
            className="min-w-0 flex-1 bg-transparent text-[14px] outline-none placeholder:text-[var(--text-muted)]"
            style={{ color: "var(--text-primary)" }}
          />
          <button type="button" aria-label={t("common.close")} data-tooltip={t("common.close")} onClick={onClose}
            className="kbd-pill min-h-7 px-2 hover:bg-[var(--bg-hover)]">Esc</button>
        </div>

        <div className="fleeting-scroll max-h-[380px] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-[13px]" style={{ color: "var(--text-muted)" }}>
              {t(failed ? "list.failed" : "command.noResults")}
            </div>
          ) : (
            <div className="space-y-0.5">
              {items.map((item, idx) => {
                const selected = idx === selectedIndex;
                const prev = items[idx - 1];
                const showRecentHeader = !cleanQuery && !isCommandOnly && item.kind === "recent" && idx === 0;
                const showActionsHeader =
                  !cleanQuery &&
                  !isCommandOnly &&
                  item.kind === "action" &&
                  prev?.kind === "recent";
                if (item.kind === "recent") {
                  return (
                    <div key={`r-${item.id}`}>
                      {showRecentHeader && (
                        <div className="px-3 pb-1 pt-1 text-[10.5px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
                          {t("command.recentGroup")}
                        </div>
                      )}
                      <button
                        type="button"
                        data-palette-result=""
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => executeItem(item)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors"
                        style={{
                          background: selected ? "var(--accent-soft)" : "transparent",
                          color: selected ? "var(--accent)" : "var(--text-primary)",
                        }}
                      >
                        <span className="flex min-w-0 items-center gap-2.5 text-[13px] font-medium">
                          <FileText size={14} style={{ color: selected ? "var(--accent)" : "var(--text-muted)" }} />
                          <span className="truncate">{item.title || t("list.untitled")}</span>
                        </span>
                        {item.updatedAt && (
                          <span className="shrink-0 text-[11px]" style={{ color: "var(--text-muted)" }}>
                            {formatRelativeTime(item.updatedAt, language)}
                          </span>
                        )}
                      </button>
                    </div>
                  );
                }
                if (item.kind === "note") {
                  return (
                    <button
                      key={`n-${item.note.id}`}
                      type="button"
                      data-palette-result="" onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => executeItem(item)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors"
                      style={{
                        background: selected ? "var(--accent-soft)" : "transparent",
                      }}
                    >
                      <div className="flex min-w-0 items-start gap-2.5">
                        <FileText
                          size={14}
                          className="mt-0.5 shrink-0"
                          style={{ color: selected ? "var(--accent)" : "var(--text-muted)" }}
                        />
                        <div className="min-w-0">
                          <div
                            className="truncate text-[13.5px] font-medium"
                            style={{ color: selected ? "var(--accent)" : "var(--text-primary)" }}
                          >
                            {item.note.title || t("list.untitled")}
                          </div>
                          {item.note.excerpt && (
                            <div
                              className="truncate text-[11.5px]"
                              style={{ color: "var(--text-secondary)" }}
                            >
                              {item.note.excerpt}
                            </div>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px]" style={{ color: "var(--text-muted)" }}>
                        {formatRelativeTime(item.note.updatedAt, language)}
                      </span>
                    </button>
                  );
                }

                return (
                  <div key={`a-${item.id}`}>
                    {showActionsHeader && (
                      <div className="mt-1 border-t border-[var(--border-subtle)] px-3 pb-1 pt-2 text-[10.5px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
                        {t("command.actionsGroup")}
                      </div>
                    )}
                    <button
                      type="button"
                      data-palette-result="" onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => executeItem(item)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors"
                      style={{
                        background: selected ? "var(--accent-soft)" : "transparent",
                        color: selected ? "var(--accent)" : "var(--text-primary)",
                      }}
                    >
                      <span className="flex items-center gap-2.5 text-[13px] font-medium">
                        <span style={{ color: selected ? "var(--accent)" : "var(--text-secondary)" }}>
                          {item.icon}
                        </span>
                        <span>{item.label}</span>
                      </span>
                      {item.shortcut && <span className="kbd-pill">{item.shortcut}</span>}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}
