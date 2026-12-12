export interface OutlineHeading {
  level: number;
  text: string;
  index: number;
}

export function extractOutline(markdown: string): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  let fence: string | undefined;
  let idx = 0;

  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trimStart();
    const marker = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker) { fence = marker[1]; continue; }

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
