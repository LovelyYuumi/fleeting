import { useMemo, useState } from "react";
import { Clock, Hash, Info, ListTree, RotateCcw } from "lucide-react";
import { extractOutline } from "@/lib/outline";
import { formatDateTime, formatRelativeTime } from "@/lib/platform";
import { translate } from "@/i18n";
import type { LanguageCode, Note, NoteRevision } from "@/types";

type InspectorTab = "outline" | "revisions" | "info";

interface InspectorPanelProps {
  note: Note | null;
  revisions: NoteRevision[];
  language: LanguageCode;
  onJumpToHeading: (index: number) => void;
  onRestoreRevision: (revisionId: number) => void;
  onSelectTag: (tag: string) => void;
}

export function InspectorPanel({
  note,
  revisions,
  language,
  onJumpToHeading,
  onRestoreRevision,
  onSelectTag,
}: InspectorPanelProps) {
  const t = (k: string) => translate(language, k);
  const [tab, setTab] = useState<InspectorTab>("outline");
  const [previewRevId, setPreviewRevId] = useState<number | null>(null);

  const headings = useMemo(() => (note ? extractOutline(note.contentMd) : []), [note]);

  const tabs: { id: InspectorTab; label: string; icon: React.ReactNode }[] = [
    { id: "outline", label: t("inspector.outline"), icon: <ListTree size={13} /> },
    { id: "revisions", label: t("inspector.revisions"), icon: <Clock size={13} /> },
    { id: "info", label: t("inspector.info"), icon: <Info size={13} /> },
  ];

  return (
    <aside
      aria-label="Inspector"
      className="flex h-full w-[264px] shrink-0 flex-col border-l select-none"
      style={{
        background: "var(--bg-sidebar)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {/* Segmented Tabs — aligned to 42px editor header */}
      <div
        className="flex h-[42px] shrink-0 items-center border-b px-2.5"
        style={{ borderColor: "var(--border-subtle)" }}
      >
        <div
          className="flex w-full items-center gap-0.5 rounded-lg p-0.5"
          style={{ background: "var(--bg-hover)" }}
        >
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className="flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[12px] font-medium transition-all"
                style={{
                  background: active ? "var(--bg-elevated)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  boxShadow: active ? "var(--shadow-card)" : "none",
                }}
              >
                <span className="shrink-0">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      <div className="fleeting-scroll flex-1 overflow-y-auto p-3">
        {!note ? (
          <p className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
            —
          </p>
        ) : tab === "outline" ? (
          headings.length === 0 ? (
            <p className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              {t("inspector.noHeadings")}
            </p>
          ) : (
            <nav className="space-y-0.5">
              {headings.map((h) => (
                <button
                  key={`${h.index}-${h.text}`}
                  type="button"
                  onClick={() => onJumpToHeading(h.index)}
                  style={{
                    paddingLeft: `${(h.level - 1) * 12 + 8}px`,
                    color: h.level === 1 ? "var(--text-primary)" : "var(--text-secondary)",
                    fontWeight: h.level === 1 ? 600 : 450,
                  }}
                  className="block w-full truncate rounded-lg py-1.5 pr-2 text-left text-[12.5px] transition-colors hover:bg-[var(--bg-hover)]"
                >
                  {h.text}
                </button>
              ))}
            </nav>
          )
        ) : tab === "revisions" ? (
          revisions.length === 0 ? (
            <p className="py-8 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
              {t("inspector.noRevisions")}
            </p>
          ) : (
            <div className="space-y-2">
              {revisions.map((rev, idx) => {
                const isLatest = idx === 0 && rev.contentHash === note.contentHash;
                const isExpanded = previewRevId === rev.id;
                return (
                  <div
                    key={rev.id}
                    className="rounded-xl border p-2.5"
                    style={{
                      background: "var(--bg-elevated)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewRevId(isExpanded ? null : rev.id)}
                        className="text-left"
                      >
                        <div className="text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                          {formatRelativeTime(rev.createdAt, language)}
                        </div>
                        <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                          {formatDateTime(rev.createdAt, language)}
                        </div>
                      </button>
                      {isLatest ? (
                        <span
                          className="rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                          style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                        >
                          {t("inspector.current")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRestoreRevision(rev.id)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors hover:opacity-90"
                          style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                        >
                          <RotateCcw size={11} />
                          {t("inspector.restoreVersion")}
                        </button>
                      )}
                    </div>
                    {isExpanded && (
                      <pre
                        className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-lg p-2 text-[11px] leading-relaxed select-text"
                        style={{
                          background: "var(--bg-code)",
                          color: "var(--text-secondary)",
                          fontFamily: "var(--font-mono)",
                        }}
                      >
                        {rev.contentMd}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : (
          <div className="space-y-4 text-[12.5px]">
            <InfoRow label={t("inspector.wordCount")} value={`${note.wordCount} ${t("editor.words")}`} />
            <InfoRow
              label={t("inspector.todoProgress")}
              value={note.todoTotal > 0 ? `${note.todoDone} / ${note.todoTotal}` : "—"}
            />
            <InfoRow label={t("inspector.createdAt")} value={formatDateTime(note.createdAt, language)} />
            <InfoRow label={t("inspector.updatedAt")} value={formatDateTime(note.updatedAt, language)} />

            <div className="border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
              <div className="mb-2 text-[11.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                {t("inspector.tags")}
              </div>
              {note.tags.length === 0 ? (
                <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                  {t("inspector.noTags")}
                </span>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {note.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => onSelectTag(tag)}
                      className="inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium transition-opacity hover:opacity-80"
                      style={{ background: "var(--accent-soft)", color: "var(--accent)" }}
                    >
                      <Hash size={10} />
                      {tag}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span style={{ color: "var(--text-muted)" }}>{label}</span>
      <span className="text-right font-medium tabular-nums" style={{ color: "var(--text-primary)" }}>
        {value}
      </span>
    </div>
  );
}
