import type { TagCount } from "@/types";

export interface TagTreeNode {
  /** Segment label shown at this level, e.g. "架构" */
  label: string;
  /** Full tag path, e.g. "工作/架构" */
  fullPath: string;
  /** Direct count of notes with this exact tag */
  directCount: number;
  /** Aggregated count including descendants */
  totalCount: number;
  children: TagTreeNode[];
}

export function buildTagTree(tags: TagCount[]): TagTreeNode[] {
  const rootMap = new Map<string, TagTreeNode>();

  const ensureNode = (
    map: Map<string, TagTreeNode>,
    label: string,
    fullPath: string
  ): TagTreeNode => {
    let existing = map.get(label);
    if (!existing) {
      existing = {
        label,
        fullPath,
        directCount: 0,
        totalCount: 0,
        children: [],
      };
      map.set(label, existing);
    }
    return existing;
  };

  for (const item of tags) {
    const segments = item.name.split("/").filter(Boolean);
    if (segments.length === 0) continue;

    let currentMap = rootMap;
    let accumulated = "";
    let lastNode: TagTreeNode | null = null;

    for (const seg of segments) {
      accumulated = accumulated ? `${accumulated}/${seg}` : seg;
      const node = ensureNode(currentMap, seg, accumulated);
      node.totalCount += item.count;
      lastNode = node;

      // Index children into temporary map via lookup on array
      const nextMap = new Map<string, TagTreeNode>();
      for (const child of node.children) {
        nextMap.set(child.label, child);
      }
      currentMap = new Proxy(nextMap, {
        get(target, prop, receiver) {
          if (prop === "set") {
            return (k: string, v: TagTreeNode) => {
              if (!target.has(k)) {
                node.children.push(v);
              }
              return target.set(k, v);
            };
          }
          const val = Reflect.get(target, prop, receiver);
          return typeof val === "function" ? val.bind(target) : val;
        },
      });
    }

    if (lastNode) {
      lastNode.directCount += item.count;
    }
  }

  const sortRecursive = (nodes: TagTreeNode[]): TagTreeNode[] => {
    nodes.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    for (const n of nodes) {
      sortRecursive(n.children);
    }
    return nodes;
  };

  return sortRecursive(Array.from(rootMap.values()));
}
