import { useEffect, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { createAppUpdate, type AppUpdateCheck, type AppUpdateProgress } from "@/lib/appUpdate";
import { isTauriRuntime } from "@/lib/tauri";

export function useAppUpdate() {
  const [update] = useState(() => createAppUpdate({
    check: (background) => isTauriRuntime()
      ? invoke<AppUpdateCheck>("check_app_update", { background })
      : Promise.resolve({ enabled: false, version: null }),
    install: (version, onProgress) => invoke<void>("install_app_update", {
      version, onProgress: new Channel<AppUpdateProgress>(onProgress),
    }),
  }));
  useEffect(() => {
    if (isTauriRuntime()) return update.startBackgroundChecks();
  }, [update]);
  return update;
}
