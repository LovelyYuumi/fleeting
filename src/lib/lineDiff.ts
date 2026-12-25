export type DiffLine =
  | { kind: "equal"; text: string; oldLine: number; newLine: number }
  | { kind: "removed"; text: string; oldLine: number }
  | { kind: "added"; text: string; newLine: number }
  | { kind: "gap"; count: number };

const MAX_LCS_CELLS = 250_000;

/**
 * Computes a compact line-by-line unified diff between `current` (old/left)
 * and `snapshot` (new/right), keeping `context` unchanged lines around edits.
 */
export function computeLineDiff(current: string, snapshot: string, context = 2): DiffLine[] {
  if (current === snapshot) return [];
  const a = current.split("\n");
  const b = snapshot.split("\n");

  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  ) {
    tail++;
  }

  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);

  const raw: Exclude<DiffLine, { kind: "gap" }>[] = [];
  for (let i = 0; i < head; i++) {
    raw.push({ kind: "equal", text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  if (midA.length * midB.length <= MAX_LCS_CELLS) {
    const m = midA.length;
    const n = midB.length;
    const dp = new Int32Array((m + 1) * (n + 1));
    const stride = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * stride + j] =
          midA[i] === midB[j]
            ? dp[(i + 1) * stride + (j + 1)] + 1
            : Math.max(dp[(i + 1) * stride + j], dp[i * stride + (j + 1)]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (midA[i] === midB[j]) {
        raw.push({ kind: "equal", text: midA[i], oldLine: head + i + 1, newLine: head + j + 1 });
        i++;
        j++;
      } else if (dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
        raw.push({ kind: "removed", text: midA[i], oldLine: head + i + 1 });
        i++;
      } else {
        raw.push({ kind: "added", text: midB[j], newLine: head + j + 1 });
        j++;
      }
    }
    while (i < m) {
      raw.push({ kind: "removed", text: midA[i], oldLine: head + i + 1 });
      i++;
    }
    while (j < n) {
      raw.push({ kind: "added", text: midB[j], newLine: head + j + 1 });
      j++;
    }
  } else {
    for (let i = 0; i < midA.length; i++) {
      raw.push({ kind: "removed", text: midA[i], oldLine: head + i + 1 });
    }
    for (let j = 0; j < midB.length; j++) {
      raw.push({ kind: "added", text: midB[j], newLine: head + j + 1 });
    }
  }

  for (let i = 0; i < tail; i++) {
    raw.push({
      kind: "equal",
      text: a[a.length - tail + i],
      oldLine: a.length - tail + i + 1,
      newLine: b.length - tail + i + 1,
    });
  }

  // Collapse long unchanged runs outside the context window.
  const visible = new Array<boolean>(raw.length).fill(false);
  for (let i = 0; i < raw.length; i++) {
    if (raw[i].kind !== "equal") {
      const start = Math.max(0, i - context);
      const end = Math.min(raw.length - 1, i + context);
      for (let k = start; k <= end; k++) visible[k] = true;
    }
  }

  const out: DiffLine[] = [];
  let hidden = 0;
  for (let i = 0; i < raw.length; i++) {
    if (visible[i]) {
      if (hidden > 0) {
        out.push({ kind: "gap", count: hidden });
        hidden = 0;
      }
      out.push(raw[i]);
    } else {
      hidden++;
    }
  }
  if (hidden > 0) out.push({ kind: "gap", count: hidden });
  return out;
}
