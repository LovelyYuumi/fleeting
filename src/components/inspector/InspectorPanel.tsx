import { api } from "@/lib/tauri";
import { useEffect, useMemo, useState } from "react";
import { Clock, Hash, Info, ListTree, RotateCcw } from "lucide-react";
import { inspectorWidth } from "@/lib/workspaceLayout";
import { extractOutline } from "@/lib/outline";
import { formatDateTime, formatRelativeTime } from "@/lib/platform";
import { translate } from "@/i18n";
import type { LanguageCode, Note, NoteRevision } from "@/types";

type InspectorTab = "outline" | "revisions" | "info";

interface InspectorPanelProps {
  note: Note | null;
  language: LanguageCode;
  onJumpToHeading: (index: number) => void;
  onRestoreRevision: (revisionId: number) => void;
  onSelectTag: (tag: string) => void;
}

export function InspectorPanel({
  note,
  language,
  onJumpToHeading,
  onRestoreRevision,
  onSelectTag,
}: InspectorPanelProps) {
  const t = (k: string) => translate(language, k);
  const [tab, setTab] = useState<InspectorTab>("outline");
  const [previewRevId, setPreviewRevId] = useState<number | null>(null);

  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    let current = true;
    setPreviewRevId(null);
    setHistoryError(false);
    setRevisions([]);
    if (tab === "revisions" && note) {
      void api.listNoteRevisions(note.id).then((items) => {
        if (current) setRevisions(items);
      }).catch(() => { if (current) setHistoryError(true); });
    }
    return () => { current = false; };
  }, [tab, note?.id, note?.contentHash]);

  const [preview, setPreview] = useState<{id: number; text: string | null} | null>(null);
  useEffect(() => {
    let current = true;
    setPreview(null);
    if (note && previewRevId !== null) {
      const id = previewRevId;
      void api.getRevisionContent(note.id, id).then(text => {
        if (current) setPreview({ id, text });
      }).catch(() => { if (current) setPreview({ id, text: null }); });
    }
    return () => { current = false; };
  }, [note?.id, previewRevId]);

  const headings = useMemo(() => (note ? extractOutline(note.contentMd) : []), [note]);

  const tabs: { id: InspectorTab; label: string; icon: React.ReactNode }[] = [
    { id: "outline", label: t("inspector.outline"), icon: <ListTree size={13} /> },
    { id: "revisions", label: t("inspector.revisions"), icon: <Clock size={13} /> },
    { id: "info", label: t("inspector.info"), icon: <Info size={13} /> },
  ];

  return (
    <aside
      aria-label={t("inspector.title")}
      id="note-inspector"
      className="flex h-full shrink-0 flex-col border-l select-none"
      style={{
        width: inspectorWidth,
        background: "var(--bg-sidebar)",
        borderColor: "var(--border-subtle)",
      }}
    >
      {/* Align with the note actions above the editor. */}
      <div
        className="flex h-12 shrink-0 items-center border-b px-2.5"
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
                aria-pressed={active}
                onClick={() => setTab(item.id)}
                className="flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-md px-1 py-1 text-[12px] font-medium transition-all"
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
              {t(historyError ? "inspector.error" : "inspector.noRevisions")}
            </p>
          ) : (
            <div className="space-y-2">
              {revisions.map((rev, idx) => {
                const isLatest = idx === 0 && rev.contentHash === note.contentHash;
                const isExpanded = previewRevId === rev.id;
                const snapshot = preview?.id === rev.id ? preview.text : undefined;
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
                      ) : note.deletedAt === null && isExpanded && typeof snapshot === "string" && (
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
                    {isExpanded && (typeof snapshot === "string" ? (
                      <RevisionPreview current={note.contentMd} snapshot={snapshot} language={language} />
                    ) : <span role="status">{snapshot === null ? t("inspector.error") : "…"}</span>)}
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


function RevisionPreview({ current, snapshot, language }: { current: string; snapshot: string; language: LanguageCode }) {
  const [compare, setCompare] = useState(current !== snapshot);
  const t = (key: string) => translate(language, key);
  const changes = useMemo(() => {
    const from = current.split("\n");
    const to = snapshot.split("\n");
    let head = 0;
    while (head < from.length && from[head] === to[head]) head++;
    let tail = 0;
    while (tail < Math.min(from.length, to.length) - head && from.at(-tail - 1) === to.at(-tail - 1)) tail++;
    return [from.slice(head, from.length - tail).join("\n"), to.slice(head, to.length - tail).join("\n")];
  }, [current, snapshot]);
  const style = "my-2 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-code)] p-2 text-xs select-text";
  return (
    <div className="mt-2 text-xs">
      {current !== snapshot && <button type="button" className="mb-2 underline" onClick={() => setCompare(!compare)}>
        {t(compare ? "inspector.full" : "inspector.compare")}
      </button>}
      {compare ? <>
        <p>{t("inspector.before")}</p><pre className={style}>{changes[0] || "—"}</pre>
        <p>{t("inspector.after")}</p><pre className={style}>{changes[1] || "—"}</pre>
      </> : <pre className={style}>{snapshot}</pre>}
    </div>
  );
}
