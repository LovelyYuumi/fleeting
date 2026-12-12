export const inspectorWidth = 264;
const minimumEditor = 480;
const minimumList = 228;
const minimumLeft = 176;

export function workspaceLayout(
  width: number, left: number, list: number, showLeft: boolean, showList: boolean, showDetails = false,
) {
  // Reserve the writing surface and inspector first. Keep preferred widths
  // intact so closing details or enlarging the window restores the split.
  const budget = width - minimumEditor - (showDetails ? inspectorWidth : 0);
  const listDocked = budget >= minimumList;
  const maxLeft = Math.min(290, budget - (showList && listDocked ? minimumList : 0));
  const leftDocked = width >= 980 && maxLeft >= minimumLeft;
  const leftWidth = leftDocked && showLeft ? Math.min(left, maxLeft) : 0;
  const maxList = Math.min(390, budget - leftWidth);
  const listWidth = listDocked && showList ? Math.min(list, maxList) : 0;
  return { leftDocked, listDocked, leftWidth, listWidth, maxLeft, maxList };
}
