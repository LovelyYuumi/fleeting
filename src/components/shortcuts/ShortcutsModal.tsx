import { useRef } from "react";
import { X } from "lucide-react";
import { COPY_MARKDOWN_ACCELERATOR } from "@/components/editor/clipboard";
import { formatAccelerator } from "@/lib/platform";
import { useModalDialog } from "@/lib/dialogDismiss";
import { useSettingsStore } from "@/stores/useSettingsStore";
import { translate } from "@/i18n";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  const { settings } = useSettingsStore();
  const lang = settings.language;
  const t = (k: string) => translate(lang, k);
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useModalDialog(dialogRef, open, onClose);

  const zh = lang === "zh-CN";

  const groups: { title: string; items: { label: string; keys: string }[] }[] = [
    {
      title: t("shortcutsModal.global"),
      items: [
        {
          label: zh ? "唤出 / 隐藏悬浮速记窗" : "Toggle Quick Capture",
          keys: formatAccelerator(settings.quickCaptureShortcut),
        },
        {
          label: zh ? "唤出 / 隐藏主窗口" : "Toggle Main Window",
          keys: formatAccelerator(settings.mainWindowShortcut),
        },
        {
          label: zh ? "隐藏当前窗口回托盘" : "Hide Window to Tray",
          keys: formatAccelerator("CmdOrCtrl+W"),
        },
      ],
    },
    {
      title: t("shortcutsModal.layout"),
      items: [
        {
          label: zh ? "展开 / 折叠左栏（导航与标签）" : "Toggle Left Sidebar",
          keys: formatAccelerator("CmdOrCtrl+B"),
        },
        {
          label: zh ? "展开 / 折叠右栏（大纲/快照/信息）" : "Toggle Right Inspector",
          keys: formatAccelerator("Alt+CmdOrCtrl+B"),
        },
        {
          label: zh ? "展开 / 折叠笔记列表栏" : "Toggle Note List",
          keys: formatAccelerator("CmdOrCtrl+Shift+L"),
        },
        {
          label: zh ? "专注写作模式（一键全折叠）" : "Toggle Focus Mode",
          keys: formatAccelerator("CmdOrCtrl+\\"),
        },
        {
          label: zh ? "命令面板" : "Command Palette",
          keys: formatAccelerator("CmdOrCtrl+K"),
        },
        {
          label: zh ? "聚焦搜索框" : "Focus Search",
          keys: formatAccelerator("CmdOrCtrl+F"),
        },
        { label: t("write.find"), keys: formatAccelerator("CmdOrCtrl+Shift+F") },
        { label: t("write.insert"), keys: "/" },
        { label: zh ? "双链笔记补全" : "Link another note", keys: "[[" },
        { label: zh ? "打开外部链接" : "Open external link", keys: formatAccelerator("CmdOrCtrl+Click") },
        {
          label: zh ? "打开设置中心" : "Open Settings",
          keys: formatAccelerator("CmdOrCtrl+,"),
        },
        {
          label: zh ? "快捷键速查" : "Keyboard Shortcuts",
          keys: formatAccelerator("CmdOrCtrl+/"),
        },
      ],
    },
    {
      title: t("shortcutsModal.notes"),
      items: [
        { label: zh ? "新建笔记" : "New Note", keys: formatAccelerator("CmdOrCtrl+N") },
        {
          label: t("quick.keep"),
          keys: "Esc",
        },
        {
          label: zh ? "悬浮窗保存并收起" : "Save & Hide Quick Capture",
          keys: formatAccelerator("CmdOrCtrl+Enter"),
        },
        {
          label: zh ? "上一条 / 下一条笔记" : "Previous / Next Note",
          keys: `${formatAccelerator("Alt+Up")} / ${formatAccelerator("Alt+Down")}`,
        },
        {
          label: zh ? "置顶 / 取消置顶" : "Pin / Unpin Note",
          keys: formatAccelerator("CmdOrCtrl+Shift+P"),
        },
        {
          label: zh ? "钉在桌面（独立置顶小窗）" : "Pin to Desktop",
          keys: formatAccelerator("Alt+CmdOrCtrl+P"),
        },
        {
          label: zh ? "导出当前笔记为 Markdown" : "Export Note (.md)",
          keys: formatAccelerator("CmdOrCtrl+Shift+E"),
        },
        {
          label: zh ? "移入回收站" : "Move to Trash",
          keys: formatAccelerator("CmdOrCtrl+Backspace"),
        },
      ],
    },
    {
      title: t("shortcutsModal.editing"),
      items: [
        { label: zh ? "加粗" : "Bold", keys: formatAccelerator("CmdOrCtrl+Shift+B") },
        { label: zh ? "斜体" : "Italic", keys: formatAccelerator("CmdOrCtrl+I") },
        { label: zh ? "行内代码" : "Inline Code", keys: formatAccelerator("CmdOrCtrl+E") },
        { label: zh ? "代码块" : "Code Block", keys: formatAccelerator("Alt+CmdOrCtrl+C") },
        { label: t("editor.copyMarkdown"), keys: formatAccelerator(COPY_MARKDOWN_ACCELERATOR) },
        {
          label: zh ? "一至三级标题" : "Heading 1–3",
          keys: formatAccelerator("CmdOrCtrl+1/2/3"),
        },
        {
          label: zh ? "待办勾选清单" : "Task List",
          keys: formatAccelerator("CmdOrCtrl+Shift+T"),
        },
      ],
    },
  ];

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby="shortcuts-dialog-title"
      className="w-[640px] overflow-hidden"
    >
      <div className="flex max-h-[82vh] flex-col">
        <div
          className="flex items-center justify-between border-b px-5 py-3.5"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <h1
            id="shortcuts-dialog-title"
            className="text-[15px] font-semibold"
            style={{ color: "var(--text-primary)" }}
          >
            {t("shortcutsModal.title")}
          </h1>
          <button
            type="button"
            aria-label={t("common.close")} data-shortcut="Esc"
            onClick={() => dialogRef.current?.close()}
            className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--bg-hover)]"
            style={{ color: "var(--text-secondary)" }}
          >
            <X size={15} />
          </button>
        </div>

        <div className="fleeting-scroll flex-1 overflow-y-auto px-5 py-4">
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            {groups.map((group) => (
              <div key={group.title} className="space-y-2">
                <h2
                  className="text-[11px] font-semibold tracking-wider uppercase"
                  style={{ color: "var(--text-muted)" }}
                >
                  {group.title}
                </h2>
                <div className="space-y-1.5">
                  {group.items.map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between gap-2 text-[12.5px]"
                    >
                      <span style={{ color: "var(--text-secondary)" }}>{item.label}</span>
                      <span className="kbd-pill shrink-0">{item.keys}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <p
            className="mt-5 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed"
            style={{
              background: "var(--bg-sidebar)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            {t("shortcutsModal.boldNote")}
          </p>
        </div>
      </div>
    </dialog>
  );
}
