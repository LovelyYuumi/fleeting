import { useMemo, useState } from "react";
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Edit3,
  FileText,
  Hash,
  Inbox,
  Keyboard,
  Pin,
  Settings,
  Trash2,
} from "lucide-react";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { ThemePopover } from "@/components/appearance/ThemePopover";
import { buildTagTree, type TagTreeNode } from "@/lib/tagTree";
import { formatAccelerator } from "@/lib/platform";
import { translate } from "@/i18n";
import type { LanguageCode, SidebarCounts, SmartView, TagCount, ThemePreference } from "@/types";

interface SidebarProps {
  width: number;
  version?: string;
  counts: SidebarCounts;
  tags: TagCount[];
  activeView: SmartView;
  selectedTag: string | null;
  language: LanguageCode;
  theme: ThemePreference;
  themeMotion: boolean;
  onSelectView: (view: SmartView) => void;
  onSelectTag: (tag: string) => void;
  onRenameTag: (oldName: string, newName: string) => void;
  onThemeChange: (theme: ThemePreference) => Promise<unknown>;
  onThemeMotionChange: (motion: boolean) => Promise<unknown>;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

export function Sidebar({
  width,
  version,
  counts,
  tags,
  activeView,
  selectedTag,
  language,
  theme,
  themeMotion,
  onSelectView,
  onSelectTag,
  onRenameTag,
  onThemeChange,
  onThemeMotionChange,
  onOpenSettings,
  onOpenShortcuts,
}: SidebarProps) {
  const t = (k: string, vars?: Record<string, string | number>) => translate(language, k, vars);
  const tagTree = useMemo(() => buildTagTree(tags), [tags]);
  const [collapsedPaths, setCollapsedPaths] = useState<Record<string, boolean>>({});
  const [renamingTag, setRenamingTag] = useState<string | null>(null);
  const [renamePreview, setRenamePreview] = useState<{ from: string; to: string; count: number } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const toggleExpand = (path: string) => {
    setCollapsedPaths((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const startRename = (fullPath: string) => {
    setRenamingTag(fullPath);
    setRenameDraft(fullPath);
  };

  const commitRename = () => {
    if (renamingTag && renameDraft.trim() && renameDraft.trim() !== renamingTag) {
      const tag = tags.find((item) => item.name === renamingTag);
      setRenamePreview({ from: renamingTag, to: renameDraft.trim(), count: tag?.totalCount ?? tag?.count ?? 0 });
    }
    setRenamingTag(null);
  };

  const views: { id: SmartView; label: string; count: number; icon: React.ReactNode }[] = [
    { id: "all", label: t("sidebar.all"), count: counts.all, icon: <FileText size={15} /> },
    { id: "untagged", label: t("sidebar.untagged"), count: counts.untagged, icon: <Inbox size={15} /> },
    { id: "pinned", label: t("sidebar.pinned"), count: counts.pinned, icon: <Pin size={15} /> },
    { id: "todos", label: t("sidebar.todos"), count: counts.todos, icon: <CheckSquare size={15} /> },
    { id: "trash", label: t("sidebar.trash"), count: counts.trash, icon: <Trash2 size={15} /> },
  ];

  const renderTree = (nodes: TagTreeNode[], depth = 0) =>
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isCollapsed = Boolean(collapsedPaths[node.fullPath]);
      const isSelected = selectedTag === node.fullPath;

      if (renamingTag === node.fullPath) {
        return (
          <div key={node.fullPath} style={{ paddingLeft: `${depth * 14 + 8}px` }} className="py-1 pr-2">
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Enter") commitRename();
                if (e.key === "Escape") setRenamingTag(null);
              }}
              className="w-full rounded-md border px-2 py-1 text-[12.5px] outline-none"
              style={{
                background: "var(--bg-elevated)",
                borderColor: "var(--accent)",
                color: "var(--text-primary)",
              }}
            />
          </div>
        );
      }

      return (
        <div key={node.fullPath}>
          <div
            className={`group flex items-center rounded-lg pr-1.5 transition-colors ${
              isSelected ? "" : "hover:bg-[var(--bg-hover)]"
            }`}
            style={{
              paddingLeft: `${depth * 14 + 6}px`,
              background: isSelected ? "var(--accent-soft)" : undefined,
              color: isSelected ? "var(--accent)" : "var(--text-primary)",
            }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-label={t(isCollapsed ? "tips.expandTags" : "tips.collapseTags")}
                aria-expanded={!isCollapsed}
                onClick={() => toggleExpand(node.fullPath)}
                className="flex h-6 w-5 shrink-0 items-center justify-center rounded hover:opacity-80"
                style={{ color: "var(--text-muted)" }}
              >
                {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
              </button>
            ) : (
              <span className="inline-block w-5 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => onSelectTag(node.fullPath)}
              className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left text-[13px]"
            >
              <Hash
                size={13}
                className="shrink-0"
                style={{ color: isSelected ? "var(--accent)" : "var(--text-muted)" }}
              />
              <span className="truncate font-medium">{node.label}</span>
            </button>

            <button
              type="button"
              aria-label={t("sidebar.renameTag")}
              onClick={() => startRename(node.fullPath)}
              className="flex size-6 shrink-0 items-center justify-center rounded opacity-0 group-hover:opacity-80 focus-visible:opacity-100"
              style={{ color: "var(--text-secondary)" }}
            >
              <Edit3 size={11} />
            </button>

            <span
              className="ml-1 shrink-0 text-[11px] tabular-nums"
              style={{ color: isSelected ? "var(--accent)" : "var(--text-muted)" }}
            >
              {node.totalCount}
            </span>
          </div>

          {hasChildren && !isCollapsed && <div>{renderTree(node.children, depth + 1)}</div>}
        </div>
      );
    });

  return (
    <aside
      aria-label={t("sidebar.views")}
      className="flex h-full shrink-0 flex-col border-r select-none"
      style={{
        width: `${width}px`,
        background: "var(--bg-sidebar)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <div className="fleeting-scroll flex-1 overflow-y-auto px-2.5 py-3">
        {/* Smart Views */}
        <div className="mb-5">
          <div
            className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wider uppercase"
            style={{ color: "var(--text-muted)" }}
          >
            {t("sidebar.views")}
          </div>
          <nav className="space-y-0.5">
            {views.map((item) => {
              const isSelected = !selectedTag && activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectView(item.id)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[13.5px] transition-colors ${
                    isSelected ? "" : "hover:bg-[var(--bg-hover)]"
                  }`}
                  style={{
                    background: isSelected ? "var(--accent-soft)" : undefined,
                    color: isSelected ? "var(--accent)" : "var(--text-primary)",
                    fontWeight: isSelected ? 600 : 450,
                  }}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <span
                      style={{
                        color: isSelected ? "var(--accent)" : "var(--text-secondary)",
                      }}
                    >
                      {item.icon}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count > 0 && (
                    <span
                      className="text-[11.5px] tabular-nums"
                      style={{ color: isSelected ? "var(--accent)" : "var(--text-muted)" }}
                    >
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Nested Tags Tree */}
        <div>
          <div
            className="mb-1.5 px-2.5 text-[11px] font-semibold tracking-wider uppercase"
            style={{ color: "var(--text-muted)" }}
          >
            {t("sidebar.tags")}
          </div>
          {tagTree.length === 0 ? (
            <p className="px-2.5 py-2 text-[12px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
              {t("sidebar.noTags")}
            </p>
          ) : (
            <div className="space-y-0.5">{renderTree(tagTree)}</div>
          )}
        </div>
      </div>

      <ConfirmDialog open={renamePreview !== null} title={t("sidebar.renameTag")}
        message={renamePreview ? t("sidebar.renamePreview", renamePreview) : ""}
        confirmLabel={t("common.confirm")} cancelLabel={t("common.cancel")}
        onCancel={() => setRenamePreview(null)}
        onConfirm={() => {
          if (renamePreview) onRenameTag(renamePreview.from, renamePreview.to);
          setRenamePreview(null);
        }}
      />
      {/* Bottom Footer Actions */}
      <div
        className="flex items-center justify-between border-t px-2.5 py-2"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <button
          type="button"
          onClick={onOpenSettings}
          data-tooltip={t("sidebar.settings")}
          data-shortcut={formatAccelerator("CmdOrCtrl+,")}
          className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: "var(--text-secondary)" }}
        >
          <Settings size={14} />
          <span>{t("sidebar.settings")}</span>
          {version && (width >= 190 || language === "zh-CN") && (
            <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
              v{version}
            </span>
          )}
        </button>

        <div className="flex items-center gap-0.5">
          <ThemePopover
            theme={theme}
            themeMotion={themeMotion}
            onThemeChange={onThemeChange}
            onThemeMotionChange={onThemeMotionChange}
            t={t}
          />
          <button
            type="button"
            data-shortcut={formatAccelerator("CmdOrCtrl+/")}
            aria-label={t("sidebar.shortcuts")}
            onClick={onOpenShortcuts}
            className="flex h-7 w-7 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <Keyboard size={14} />
          </button>
        </div>
      </div>
    </aside>
  );
}
