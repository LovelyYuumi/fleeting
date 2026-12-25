import { useEffect, useState } from "react";
import { Copy, Minus, Square, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, isTauriRuntime } from "@/lib/tauri";

interface WindowControlsProps {
  t: (key: string) => string;
}

export function WindowControls({ t }: WindowControlsProps) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    let mounted = true;
    const sync = () => {
      void win.isMaximized().then((value) => {
        if (mounted) setMaximized(value);
      });
    };
    sync();
    const unlistenPromise = win.onResized(sync);
    return () => {
      mounted = false;
      void unlistenPromise.then((unlisten) => unlisten(), () => {});
    };
  }, []);

  if (!isTauriRuntime()) return null;
  const win = getCurrentWindow();

  return (
    <div className="no-drag ml-1 flex h-full items-stretch border-l border-[var(--border-subtle)] pl-1">
      <button
        type="button"
        aria-label={t("window.minimize")}
        onClick={() => void win.minimize()}
        className="flex h-full w-10 items-center justify-center rounded-none text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        <Minus size={14} />
      </button>
      <button
        type="button"
        aria-label={t(maximized ? "window.restore" : "window.maximize")}
        onClick={() => void win.toggleMaximize()}
        className="flex h-full w-10 items-center justify-center rounded-none text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        {maximized ? <Copy size={12} /> : <Square size={12} />}
      </button>
      <button
        type="button"
        aria-label={t("window.hide")}
        onClick={() => void api.toggleMainWindow()}
        className="flex h-full w-10 items-center justify-center rounded-none text-[var(--text-secondary)] transition-colors hover:bg-[#c42b1c] hover:text-white"
      >
        <X size={15} />
      </button>
    </div>
  );
}
