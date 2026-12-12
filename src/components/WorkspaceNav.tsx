import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ArrowRight, BookOpenText, ClipboardCopy, X } from "lucide-react";
import { useModalDialog } from "@/lib/dialogDismiss";
import { useNotesStore, type Filters } from "@/stores/useNotesStore";
import { api, isTauriRuntime } from "@/lib/tauri";
import { formatAccelerator } from "@/lib/platform";
import type { MarkdownEditorHandle, ReadingPosition } from "./editor/MarkdownEditor";
import { blockNames, kinds, type Kind } from "./editor/reading";
import { writeMarkdownToClipboard } from "./editor/clipboard";
import type { Reference } from "@/types";

type Entry = {
  id: string; title: string; filters: Filters;
  position?: ReadingPosition; top: number; anchor?: string; offset?: number; loaded?: number;
};
type Favorite = { name: string; filters: Filters };
const pages = ["marks", "backlinks", "tasks", "recent", "favorites"] as const;
type Page = typeof pages[number];
function filtersOf({ view, selectedTag, sortBy, searchQuery, days }: Filters) {
  return { view, selectedTag, sortBy, searchQuery, days };
}
function readFavorites(): Favorite[] {
  try { return JSON.parse(localStorage.getItem("fleeting.filters") || "[]"); }
  catch { return []; }
}

export function WorkspaceNav({ editorRef, t, run, openNote, language }: {
  editorRef: RefObject<MarkdownEditorHandle | null>;
  language: string;
  t: (key: string) => string;
  run: (action: () => Promise<unknown>) => Promise<void>;
  openNote: (id: string, query?: string, task?: { ordinal: number; count: number; hash: string }) => void;
}) {
  const state = useNotesStore();
  const { activeNote, showToast } = state;
  const history = useRef({ before: [] as Entry[], after: [] as Entry[], traveling: false });
  const [available, setAvailable] = useState({ back: false, forward: false });
  const syncButtons = () => setAvailable({ back: history.current.before.length > 0, forward: history.current.after.length > 0 });
  const [recent, setRecent] = useState<Entry[]>([]);
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<Page>("marks");
  const modal = useRef<HTMLDialogElement>(null);
  useModalDialog(modal, open, () => setOpen(false));
  const current = useRef<Entry | null>(null);
  const capture = () => {
    if (!current.current) return null;
    const list = document.querySelector("[data-note-scroll]");
    const top = list?.getBoundingClientRect().top ?? 0;
    const anchor = list && Array.from(list.querySelectorAll(".note-row")).find(row => row.getBoundingClientRect().bottom > top);
    return {
      ...current.current, position: editorRef.current?.position(), top: list?.scrollTop ?? 0,
      anchor: anchor?.id.slice(5), offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
      loaded: list?.childElementCount,
    };
  };
  useLayoutEffect(() => {
    current.current = activeNote && { id: activeNote.id, title: activeNote.title, filters: filtersOf(state), top: 0 };
  });
  useLayoutEffect(() => useNotesStore.subscribe((next, prior) => {
    if (next.selectedNoteId === prior.selectedNoteId) return;
    const old = capture();
    if (!old) return;
    const h = history.current;
    if (!h.traveling) {
      h.before = [...h.before.slice(-49), old];
      h.after = [];
      syncButtons();
    }
    setRecent(rows => [old, ...rows.filter(row => row.id !== old.id)].slice(0, 30));
  }), []);
  const go = (entry: Entry, direction?: "before" | "after") => void run(async () => {
    const h = history.current;
    if (h.traveling) return;
    const old = capture();
    h.traveling = !!direction;
    try {
      if (!await state.revisit(entry.id, entry.filters, entry.anchor, entry.loaded)) { showToast(t("editor.noteUnavailable")); return; }
      if (direction) {
        h[direction].pop();
        if (old) h[direction === "before" ? "after" : "before"].push(old);
      }
      setOpen(false);
      requestAnimationFrame(() => {
        if (useNotesStore.getState().selectedNoteId !== entry.id) return;
        if (entry.position) editorRef.current?.restore(entry.position);
        const list = document.querySelector("[data-note-scroll]");
        if (list) {
          list.scrollTop = entry.top;
          const anchor = entry.anchor && document.getElementById("note-" + entry.anchor);
          if (anchor) list.scrollTop += anchor.getBoundingClientRect().top - list.getBoundingClientRect().top - (entry.offset ?? 0);
        }
      });
    } finally { h.traveling = false; syncButtons(); }
  });
  const [marks, setMarks] = useState<ReturnType<MarkdownEditorHandle["annotations"]>>([]);
  const [kind, setKind] = useState<Kind | null>(null);
  const visibleMarks = kind ? marks.filter(m => m.kind === kind) : marks;
  const [rows, setRows] = useState<Reference[]>([]);
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState("");
  const [favorites, setFavorites] = useState(readFavorites);
  const [name, setName] = useState("");
  const [days, setDays] = useState(0);
  const save = (next: Favorite[]) => {
    try { localStorage.setItem("fleeting.filters", JSON.stringify(next)); setFavorites(next); setName(""); }
    catch { setStatus(t("write.failed")); }
  };
  useEffect(() => {
    if (!open) return;
    setRows([]);
    setStatus("");
    if (page === "marks") {
      const currentMarks = editorRef.current?.annotations() ?? [];
      setMarks(currentMarks);
      setKind(k => currentMarks.some(m => m.kind === k) ? k : null);
    }
    if (page !== "tasks" && page !== "backlinks") return;
    if (!isTauriRuntime() || (page === "backlinks" && !activeNote)) return;
    let valid = true;
    setStatus(t("list.searching"));
    void api.references(page === "tasks" ? null : activeNote!.id, offset).then(found => {
      if (valid) { setRows(found); setStatus(""); }
    }).catch(() => { if (valid) setStatus(t("list.failed")); });
    return () => { valid = false; };
  }, [open, page, activeNote, offset, editorRef, t]);
  function toggle() {
    setDays(state.days);
    setOpen(true);
  }
  const { before, after } = history.current;
  const empty = <p className="p-4 text-[var(--text-muted)]">{t("desk.empty")}</p>;
  return <>
    <div className="desk-nav">
      <button aria-label={t("desk.back")} disabled={!available.back} onClick={() => go(before.at(-1)!, "before")}><ArrowLeft /></button>
      <button aria-label={t("desk.forward")} disabled={!available.forward} onClick={() => go(after.at(-1)!, "after")}><ArrowRight /></button>
      <button aria-label={t("desk.title")} data-hint={t("desk.hint")} onClick={toggle}><BookOpenText /></button>
    </div>
    <dialog ref={modal} className="tool-dialog" aria-label={t("desk.title")} {...({ closedby: "any" } as Record<string,string>)}>
      <div className="tool-heading">{t("desk.title")}<button aria-label={t("common.close")} onClick={() => setOpen(false)}><X /></button></div>
      <nav>{pages.map(item => <button key={item} aria-pressed={page === item} onClick={() => { setOffset(0); setPage(item); }}>
        {t("desk." + item)}</button>)}</nav>
      {status && <p role="status">{status}</p>}
      {page === "marks" && <>
        <button className="tool-row" disabled={!editorRef.current} onClick={() => {
          setOpen(false); requestAnimationFrame(() => editorRef.current?.find());
        }}>{t("write.find")} <small>{formatAccelerator("CmdOrCtrl+Shift+F")}</small></button>
        {!marks.length && <p className="p-3 text-[var(--text-muted)]">{t("desk.noMarks")}</p>}
        {marks.length > 1 && <nav className="mark-filter">
          <button aria-pressed={!kind} onClick={() => setKind(null)}>{t("write.allMarks")}</button>
          {kinds.filter(k => marks.some(m => m.kind === k)).map(k => <button key={k}
            className={"tone-" + k} aria-pressed={k === kind} onClick={() => setKind(k)}>
            {blockNames[k][language === "zh-CN" ? 0 : 1]}
          </button>)}
        </nav>}
        {visibleMarks.map(m => <button className={"tool-row tone-" + m.kind} key={m.pos} onClick={() => {
          setOpen(false);
          requestAnimationFrame(() => editorRef.current?.jump(m.pos));
        }}><span><b style={{color:"var(--tone)"}}>{m.title}</b>　{m.text}</span></button>)}
        {marks.length > 0 && <button className="tool-row" onClick={() => void writeMarkdownToClipboard(
          visibleMarks.map(m => m.title + " · " + m.text).join("\n\n")).then(() => setStatus(t("write.copied")), () => setStatus(t("write.failed")))}>
          <ClipboardCopy />{t(kind ? "write.copyMarked" : "desk.copy")}
        </button>}
      </>}
      {(page === "tasks" || page === "backlinks") && <>
        {!status && !rows.length && empty}
        {rows.slice(0,50).map(row => <section key={row.id}>
          {page === "tasks" ? <><h3>{row.title || t("list.untitled")}</h3>
            {row.tasks.map((task, ordinal) => <button key={ordinal} className="tool-row" onClick={() => {
              setOpen(false); openNote(row.id, "", { ordinal, count: row.tasks.length, hash: row.hash });
            }}>□　{task || t("list.untitled")}</button>)}</> :
            <button className="tool-row" onClick={() => { setOpen(false); openNote(row.id); }}>{row.title || t("list.untitled")}</button>}
        </section>)}
        {offset > 0 && <button onClick={() => setOffset(offset - 50)}>{t("desk.prev")}</button>}
        {rows.length > 50 && <button onClick={() => setOffset(offset + 50)}>{t("list.more")}</button>}
      </>}
      {page === "recent" && (recent.length ? recent.map(row =>
        <button key={row.id} className="tool-row" onClick={() => go(row)}>{row.title || t("list.untitled")}</button>) : empty)}
      {page === "favorites" && <>
        <small>{t("desk.saveHint")}</small>
        <input value={name} placeholder={t("desk.name")} onChange={e => setName(e.target.value)} />
        <nav>{[0,7,30].map(d => <button key={d} aria-pressed={days === d} onClick={() => setDays(d)}>{t("desk.days" + d)}</button>)}
          <button disabled={!name.trim()} onClick={() => save([...favorites, { name: name.trim(), filters: { ...filtersOf(state), days } }])}>{t("desk.save")}</button>
        </nav>
        {favorites.map((entry, i) => <div className="flex" key={i}>
          <button className="tool-row flex-1" onClick={() => { setOpen(false); void run(() => state.openFilters(entry.filters)); }}>
            <span>{entry.name}<small>{[entry.filters.selectedTag, entry.filters.searchQuery, t("desk.days" + entry.filters.days)].filter(Boolean).join(" · ")}</small></span>
          </button>
          <button aria-label={t("desk.remove")} onClick={() => save(favorites.filter((_, j) => i !== j))}><X /></button>
        </div>)}
      </>}
    </dialog>
  </>;
}
