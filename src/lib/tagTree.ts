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
  const roots: TagTreeNode[] = [];
  const byPath = new Map<string, TagTreeNode>();
  for (const tag of tags) {
    let path = "";
    let siblings = roots;
    for (const label of tag.name.split("/").filter(Boolean)) {
      path = path ? path + "/" + label : label;
      let node = byPath.get(path);
      if (!node) {
        node = { label, fullPath: path, directCount: 0, totalCount: 0, children: [] };
        byPath.set(path, node);
        siblings.push(node);
      }
      if (tag.totalCount === undefined) node.totalCount += tag.count;
      if (path === tag.name) {
        node.directCount = tag.count;
        if (tag.totalCount !== undefined) node.totalCount = tag.totalCount;
      }
      siblings = node.children;
    }
  }

  const sortRecursive = (nodes: TagTreeNode[]): TagTreeNode[] => {
    nodes.sort((a, b) => a.label.localeCompare(b.label, "zh-CN"));
    for (const n of nodes) {
      sortRecursive(n.children);
    }
    return nodes;
  };

  return sortRecursive(roots);
}
