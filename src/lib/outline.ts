export interface OutlineHeading {
  level: number;
  text: string;
  index: number;
}

export function extractOutline(markdown: string): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  let inFence = false;
  let idx = 0;

  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (match) {
      headings.push({
        level: match[1].length,
        text: match[2].replace(/(\*\*|__|~~|`|\[([^\]]+)\]\([^)]+\))/g, "$2").trim(),
        index: idx++,
      });
    }
  }

  return headings;
}
