import { describe, expect, it } from "vitest";
import { buildTagTree } from "@/lib/tagTree";
import { extractOutline } from "@/lib/outline";
import { formatAccelerator } from "@/lib/platform";
import { dehydrateMarkdownAssets } from "@/lib/tauri";
import { findTagRanges } from "@/components/editor/tagHighlightExtension";
import { translate } from "@/i18n";

describe("buildTagTree", () => {
  it("groups nested slash-separated tags and aggregates counts", () => {
    const tree = buildTagTree([
      { name: "工作/架构", count: 3 },
      { name: "工作/会议", count: 2 },
      { name: "灵感", count: 5 },
    ]);

    expect(tree).toHaveLength(2);
    const work = tree.find((n) => n.label === "工作");
    expect(work).toBeDefined();
    expect(work?.totalCount).toBe(5);
    expect(work?.children.map((c) => c.fullPath)).toEqual(["工作/会议", "工作/架构"]);
  });
});

describe("extractOutline", () => {
  it("extracts headings and ignores fenced code blocks", () => {
    const md = [
      "# 主标题",
      "正文",
      "## 子标题 **重点**",
      "```md",
      "# 代码里的假标题",
      "```",
      "### 第三级",
    ].join("\n");

    const headings = extractOutline(md);
    expect(headings).toEqual([
      { level: 1, text: "主标题", index: 0 },
      { level: 2, text: "子标题 重点", index: 1 },
      { level: 3, text: "第三级", index: 2 },
    ]);
  });
});

describe("formatAccelerator", () => {
  it("formats accelerators cleanly for macOS and Windows", () => {
    expect(formatAccelerator("Control+Alt+N", true)).toBe("⌃ ⌥ N");
    expect(formatAccelerator("Control+Alt+N", false)).toBe("Ctrl+Alt+N");
    expect(formatAccelerator("Alt+CmdOrCtrl+B", true)).toBe("⌥ ⌘ B");
    expect(formatAccelerator("Alt+CmdOrCtrl+B", false)).toBe("Alt+Ctrl+B");
  });
});

describe("dehydrateMarkdownAssets", () => {
  it("converts macOS and Windows Tauri asset URLs back to portable fleeting-asset URIs", () => {
    const macUrl =
      "![img](asset://localhost/%2FUsers%2Ftest%2Fattachments%2Fa1b2c3d4e5f60718.png)";
    const winUrl =
      "![img](http://asset.localhost/C%3A%5CUsers%5Cattachments%5Ca1b2c3d4e5f60718.webp)";

    expect(dehydrateMarkdownAssets(macUrl)).toBe("![img](fleeting-asset://a1b2c3d4e5f60718.png)");
    expect(dehydrateMarkdownAssets(winUrl)).toBe(
      "![img](fleeting-asset://a1b2c3d4e5f60718.webp)"
    );
  });
});

describe("i18n translate", () => {
  it("resolves nested keys and interpolates variables", () => {
    expect(translate("zh-CN", "settings.importSuccess", { count: 4 })).toBe("成功导入 4 篇笔记");
    expect(translate("en-US", "settings.importSuccess", { count: 4 })).toBe("Imported 4 notes");
  });
});

describe("findTagRanges", () => {
  it("highlights multiple tags including nested CJK tags after normal space or NBSP", () => {
    expect(findTagRanges("#测试 #入门/指南").map((r) => r.tag)).toEqual(["#测试", "#入门/指南"]);
    expect(findTagRanges("#测试\u00A0#入门/指南 #灵感").map((r) => r.tag)).toEqual([
      "#测试",
      "#入门/指南",
      "#灵感",
    ]);
    expect(findTagRanges("color #FAF8F5 and #123 and #工作/架构").map((r) => r.tag)).toEqual([
      "#工作/架构",
    ]);
  });
});
