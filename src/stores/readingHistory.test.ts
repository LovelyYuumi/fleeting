import { expect, it, vi } from "vitest";
import { createNotesStore } from "./useNotesStore";
import { api } from "@/lib/tauri";
import type { Note } from "@/types";

vi.mock("@/lib/tauri", () => ({
  isTauriRuntime: () => true,
  api: { listNotes: vi.fn(), getNote: vi.fn(), getSidebarCounts: vi.fn(), listTagsWithCounts: vi.fn() },
}));

it("revisits a scroll anchor beyond page one and stops when the previous viewport is available", async () => {
  const notes = Array.from({ length: 190 }, (_, i) => ({
    id: String(i), updatedAt: 500 - i, createdAt: 400 - i, contentMd: "sample", tags: [],
    isPinned: false, deletedAt: null, title: "sample", plainText: "sample", excerpt: "sample",
    isArchived: false, todoTotal: 0, todoDone: 0, wordCount: 1, hasImage: false,
    contentHash: "abc", syncVersion: 1,
  } satisfies Note));
  vi.mocked(api.getNote).mockResolvedValue(notes[78]);
  vi.mocked(api.listNotes).mockImplementation(async ({ after }) => {
    const first = after ? Number(after.id) + 1 : 0;
    return notes.slice(first, first + 61);
  });
  const store = createNotesStore();
  const filters = { days: 0, sortBy: "updated", searchQuery: "", view: "all", selectedTag: null } as const;
  const ok = await store.getState().revisit("78", filters, "75", 120);
  expect(ok).toBe(true);
  expect(store.getState().notes[75].id).toBe("75");
  expect(api.listNotes).toHaveBeenCalledTimes(2);
  expect(store.getState().hasMore).toBe(true);
});
