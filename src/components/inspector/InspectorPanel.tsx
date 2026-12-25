import { api, isTauriRuntime } from "@/lib/tauri";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ClipboardCopy, Clock, Hash, Info, ListTree, RotateCcw } from "lucide-react";
import { inspectorWidth } from "@/lib/workspaceLayout";
import { extractOutline } from "@/lib/outline";
import { computeLineDiff } from "@/lib/lineDiff";
import { blockNames, kinds, type Kind } from "@/components/editor/reading";
import { writeMarkdownToClipboard } from "@/components/editor/clipboard";
import { formatDateTime, formatRelativeTime } from "@/lib/platform";
import { translate } from "@/i18n";
import type { LanguageCode, Note, NoteRevision, Reference } from "@/types";

type InspectorTab = "structure" | "revisions" | "info";

export interface CalloutItem {
  pos: number;
  kind: Kind;
  title: string;
  text: string;
}

interface InspectorPanelProps {
  note: Note | null;
  language: LanguageCode;
  callouts: CalloutItem[];
  refreshNonce?: number;
  onJumpToHeading: (index: number) => void;
  onJumpToPos: (pos: number) => void;
  onOpenNote: (id: string) => void;
  onRestoreRevision: (revisionId: number) => void;
  onSelectTag: (tag: string) => void;
}

export function InspectorPanel({
  note,
  language,
  callouts,
  refreshNonce = 0,
  onJumpToHeading,
  onJumpToPos,
  onOpenNote,
  onRestoreRevision,
  onSelectTag,
}: InspectorPanelProps) {
  const t = (k: string, vars?: Record<string, string | number>) => translate(language, k, vars);
  const [tab, setTab] = useState<InspectorTab>("structure");
  const [previewRevId, setPreviewRevId] = useState<number | null>(null);
  const [calloutKind, setCalloutKind] = useState<Kind | null>(null);
  const [copiedMarks, setCopiedMarks] = useState(false);

  const [revisions, setRevisions] = useState<NoteRevision[]>([]);
  const [historyError, setHistoryError] = useState(false);
  useEffect(() => {
    let current = true;
    setPreviewRevId(null);
    setHistoryError(false);
    setRevisions([]);
    if (tab === "revisions" && note && isTauriRuntime()) {
      void api.listNoteRevisions(note.id).then((items) => {
        if (current) setRevisions(items);
      }).catch(() => { if (current) setHistoryError(true); });
    }
    return () => { current = false; };
  }, [tab, note?.id, note?.contentHash]);

  const [backlinks, setBacklinks] = useState<Reference[]>([]);
  const [backlinksOffset, setBacklinksOffset] = useState(0);
  const [backlinksMore, setBacklinksMore] = useState(false);
  const [backlinksLoading, setBacklinksLoading] = useState(false);
  const prevBacklinksNoteId = useRef<string | undefined>(undefined);
  useEffect(() => {
    let current = true;
    const noteChanged = prevBacklinksNoteId.current !== note?.id;
    prevBacklinksNoteId.current = note?.id;
    if (noteChanged || !note || tab !== "info") {
      setBacklinks([]);
      setBacklinksOffset(0);
      setBacklinksMore(false);
    }
    if (tab === "info" && note && isTauriRuntime()) {
      setBacklinksLoading(true);
      void api.references(note.id, 0).then((rows) => {
        if (!current) return;
        setBacklinks(rows.slice(0, 50));
        setBacklinksOffset(0);
        setBacklinksMore(rows.length > 50);
      }).catch(() => {}).finally(() => {
        if (current) setBacklinksLoading(false);
      });
    }
    return () => { current = false; };
  }, [tab, note?.id, note?.contentHash, refreshNonce]);

  const loadMoreBacklinks = () => {
    if (!note || backlinksLoading || !backlinksMore) return;
    const nextOffset = backlinksOffset + 50;
    setBacklinksLoading(true);
    void api.references(note.id, nextOffset).then((rows) => {
      setBacklinks((prev) => [...prev, ...rows.slice(0, 50)]);
      setBacklinksOffset(nextOffset);
      setBacklinksMore(rows.length > 50);
    }).finally(() => setBacklinksLoading(false));
  };

  const [preview, setPreview] = useState<{ id: number; text: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    setPreview(null);
    if (note && previewRevId !== null && isTauriRuntime()) {
      const id = previewRevId;
      void api.getRevisionContent(note.id, id).then((text) => {
        if (current) setPreview({ id, text });
      }).catch(() => { if (current) setPreview({ id, text: null }); });
    }
    return () => { current = false; };
  }, [note?.id, previewRevId]);

  useEffect(() => {
    if (calloutKind && !callouts.some((c) => c.kind === calloutKind)) {
      setCalloutKind(null);
    }
  }, [callouts, calloutKind]);

  const headings = useMemo(() => (note ? extractOutline(note.contentMd) : []), [note]);
  const visibleCallouts = useMemo(
    () => (calloutKind ? callouts.filter((c) => c.kind === calloutKind) : callouts),
    [callouts, calloutKind],
  );

  const tabs: { id: InspectorTab; label: string; icon: React.ReactNode }[] = [
    { id: "structure", label: t("inspector.structure"), icon: <ListTree size={13} /> },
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
        ) : tab === "structure" ? (
          <div className="space-y-4">
            {headings.length === 0 ? (
              <p className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                {t("inspector.noHeadings")}
              </p>
            ) : (
              <nav className="space-y-0.5" aria-label={t("inspector.outline")}>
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
            )}

            {callouts.length > 0 && (
              <section className="border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
                <div className="mb-2 flex items-center justify-between gap-2 px-1">
                  <span className="text-[11px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
                    {t("inspector.callouts")} · {callouts.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const text = visibleCallouts.map((m) => `${m.title} · ${m.text}`).join("\n\n");
                      void writeMarkdownToClipboard(text).then(() => {
                        setCopiedMarks(true);
                        setTimeout(() => setCopiedMarks(false), 1600);
                      });
                    }}
                    aria-label={t(calloutKind ? "write.copyMarked" : "desk.copy")}
                    data-tooltip={t(copiedMarks ? "write.copied" : calloutKind ? "write.copyMarked" : "desk.copy")}
                    className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--accent)]"
                  >
                    <ClipboardCopy size={12} />
                  </button>
                </div>

                {callouts.length > 1 && (
                  <div className="mb-2 flex flex-wrap gap-1 px-1">
                    <button
                      type="button"
                      aria-pressed={!calloutKind}
                      onClick={() => setCalloutKind(null)}
                      className="rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors"
                      style={{
                        background: !calloutKind ? "var(--accent-soft)" : "var(--bg-hover)",
                        color: !calloutKind ? "var(--accent)" : "var(--text-secondary)",
                      }}
                    >
                      {t("write.allMarks")}
                    </button>
                    {kinds
                      .filter((k) => callouts.some((c) => c.kind === k))
                      .map((k) => (
                        <button
                          key={k}
                          type="button"
                          aria-pressed={calloutKind === k}
                          onClick={() => setCalloutKind(k)}
                          className={`tone-${k} rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors`}
                          style={{
                            background:
                              calloutKind === k
                                ? "color-mix(in srgb, var(--tone) 15%, transparent)"
                                : "var(--bg-hover)",
                            color: calloutKind === k ? "var(--tone)" : "var(--text-secondary)",
                          }}
                        >
                          {blockNames[k][language === "zh-CN" ? 0 : 1]}
                        </button>
                      ))}
                  </div>
                )}

                <div className="space-y-1">
                  {visibleCallouts.map((item) => (
                    <button
                      key={item.pos}
                      type="button"
                      onClick={() => onJumpToPos(item.pos)}
                      className={`tone-${item.kind} block w-full rounded-lg border border-transparent px-2 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--bg-hover)]`}
                    >
                      <span className="font-semibold" style={{ color: "var(--tone)" }}>
                        {item.title}
                      </span>
                      <p className="mt-0.5 line-clamp-2 leading-snug" style={{ color: "var(--text-secondary)" }}>
                        {item.text}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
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
                    ) : <span role="status" className="text-xs text-[var(--text-muted)]">{snapshot === null ? t("inspector.error") : "…"}</span>)}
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
              <div className="mb-2 text-[11px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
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

            <div className="border-t pt-3" style={{ borderColor: "var(--border-subtle)" }}>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider uppercase" style={{ color: "var(--text-muted)" }}>
                  {t("inspector.backlinks")}
                </span>
                {backlinks.length > 0 && (
                  <span className="text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                    {backlinks.length}{backlinksMore ? "+" : ""}
                  </span>
                )}
              </div>
              {backlinksLoading && backlinks.length === 0 ? (
                <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>…</span>
              ) : backlinks.length === 0 ? (
                <span className="text-[12px]" style={{ color: "var(--text-muted)" }}>
                  {t("inspector.noBacklinks")}
                </span>
              ) : (
                <div className="space-y-1">
                  {backlinks.map((ref) => (
                    <button
                      key={ref.id}
                      type="button"
                      onClick={() => onOpenNote(ref.id)}
                      className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <ArrowUpRight size={12} className="shrink-0" style={{ color: "var(--accent)" }} />
                      <span className="truncate">{ref.title || t("list.untitled")}</span>
                    </button>
                  ))}
                  {backlinksMore && (
                    <button
                      type="button"
                      disabled={backlinksLoading}
                      onClick={loadMoreBacklinks}
                      className="w-full py-1.5 text-center text-[11.5px] font-medium text-[var(--accent)] hover:underline"
                    >
                      {backlinksLoading ? "…" : t("list.more")}
                    </button>
                  )}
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
  const t = (key: string, vars?: Record<string, string | number>) => translate(language, key, vars);
  const diffLines = useMemo(() => computeLineDiff(current, snapshot, 2), [current, snapshot]);

  return (
    <div className="mt-2 text-xs">
      {current !== snapshot && (
        <button type="button" className="mb-1.5 font-medium text-[var(--accent)] hover:underline" onClick={() => setCompare(!compare)}>
          {t(compare ? "inspector.full" : "inspector.compare")}
        </button>
      )}
      {compare && diffLines.length > 0 ? (
        <div className="fleeting-scroll max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] font-mono text-[11px] leading-[1.55] select-text">
          {diffLines.map((line, i) => {
            if (line.kind === "gap") {
              return (
                <div key={`g-${i}`} className="border-y border-[var(--border-subtle)] px-2 py-0.5 text-center text-[10px]" style={{ color: "var(--text-muted)" }}>
                  {t("inspector.unchangedLines", { n: line.count })}
                </div>
              );
            }
            const isAdded = line.kind === "added";
            const isRemoved = line.kind === "removed";
            return (
              <div
                key={`l-${i}`}
                className="flex whitespace-pre-wrap break-all px-2 py-0.5"
                style={{
                  background: isAdded
                    ? "light-dark(rgba(59,122,87,0.14), rgba(104,176,135,0.18))"
                    : isRemoved
                      ? "var(--danger-soft)"
                      : undefined,
                  color: isAdded
                    ? "var(--success)"
                    : isRemoved
                      ? "var(--danger)"
                      : "var(--text-secondary)",
                }}
              >
                <span className="mr-1.5 inline-block w-3 shrink-0 select-none opacity-80">
                  {isAdded ? "+" : isRemoved ? "−" : " "}
                </span>
                <span className="min-w-0 flex-1">{line.text || " "}</span>
              </div>
            );
          })}
        </div>
      ) : (
        <pre className="fleeting-scroll max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[var(--bg-code)] p-2 font-mono text-[11px] select-text">
          {snapshot}
        </pre>
      )}
    </div>
  );
}
