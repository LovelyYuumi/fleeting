const edge = 8;
const gap = 8;

type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;

export function placeTooltip(anchor: Box, tip: Pick<Box, "width" | "height">, viewport: Box) {
  const minX = viewport.left + edge;
  const minY = viewport.top + edge;
  const maxX = viewport.left + viewport.width - tip.width - edge;
  const maxY = viewport.top + viewport.height - tip.height - edge;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const left = clamp(anchor.left + (anchor.width - tip.width) / 2, minX, maxX);
  const above = anchor.top - gap - tip.height;
  const below = anchor.top + anchor.height + gap;
  if (above >= minY) return { left, top: above };
  if (below <= maxY) return { left, top: below };

  // Tall controls (such as pane dividers) can have no vertical clearance.
  const top = clamp(anchor.top + (anchor.height - tip.height) / 2, minY, maxY);
  const right = anchor.left + anchor.width + gap;
  if (right <= maxX) return { left: right, top };
  const before = anchor.left - gap - tip.width;
  if (before >= minX) return { left: before, top };
  return { left, top: minY - above < below - maxY ? minY : maxY };
}

function trigger(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>("[data-tooltip], button[aria-label], input[type=range][aria-label]");
  if (el?.matches('[role="combobox"][aria-expanded="true"]')) return null;
  // Note rows have an invisible labelled selection button spanning the entire row.
  if (el?.matches("button:not([data-tooltip])") && !el.querySelector("svg")) return null;
  return el;
}

export function installTooltips() {
  const tip = document.createElement("div");
  tip.id = "fleeting-tooltip";
  tip.setAttribute("role", "tooltip");
  tip.setAttribute("popover", "manual");
  const label = document.createElement("span");
  const keys = document.createElement("kbd");
  const detail = document.createElement("small");
  tip.append(label, keys, detail);

  let active: HTMLElement | null = null;
  let timer = 0;
  let warmUntil = 0;
  const observer = new ResizeObserver(([entry]) => {
    if (!entry.target.isConnected || !entry.contentRect.width || !entry.contentRect.height) hide();
  });

  function hide() {
    window.clearTimeout(timer);
    observer.disconnect();
    if (tip.isConnected) warmUntil = performance.now() + 450;
    tip.remove();
    if (active) {
      const ids = active.getAttribute("aria-describedby")?.split(/\s+/) ?? [];
      if (ids.includes(tip.id)) {
        const rest = ids.filter(id => id !== tip.id);
        if (rest.length) active.setAttribute("aria-describedby", rest.join(" "));
        else active.removeAttribute("aria-describedby");
      }
    }
    active = null;
  }

  function show(el: HTMLElement, pointerY?: number) {
    if (!el.isConnected || !el.getClientRects().length || el.matches('[role="combobox"][aria-expanded="true"]')) return hide();
    label.textContent = el.dataset.tooltip || el.getAttribute("aria-label");
    if (!label.textContent) return hide();
    keys.textContent = el.dataset.shortcut || "";
    detail.textContent = el.dataset.hint || "";
    const view = window.visualViewport;
    const viewport = {
      left: view?.offsetLeft ?? 0, top: view?.offsetTop ?? 0,
      width: view?.width ?? window.innerWidth, height: view?.height ?? window.innerHeight,
    };
    tip.style.maxWidth = Math.min(300, viewport.width - 2 * edge) + "px";
    // Stay inside the active modal for accessibility and use the native top layer
    // to escape clipping, stacking contexts and scroll containers.
    const host = el.closest("dialog[open], [popover]") ?? document.body;
    host.append(tip);
    tip.showPopover?.();
    const anchor = el.getBoundingClientRect();
    if (el.getAttribute("role") === "separator") {
      anchor.y = pointerY ?? anchor.top + anchor.height / 2;
      anchor.height = 0;
    }
    const { left, top } = placeTooltip(anchor, tip.getBoundingClientRect(), viewport);
    tip.style.left = left + "px";
    tip.style.top = top + "px";
    if (keys.textContent || detail.textContent || label.textContent !== el.getAttribute("aria-label")) {
      el.setAttribute("aria-describedby", [el.getAttribute("aria-describedby"), tip.id].filter(Boolean).join(" "));
    }
    observer.observe(el);
  }

  function enter(event: PointerEvent | FocusEvent) {
    const pointer = event instanceof PointerEvent;
    if (pointer && (event.pointerType === "touch" || event.buttons)) return;
    const el = trigger(event.target);
    if (!el || el === active || (event.relatedTarget instanceof Node && el.contains(event.relatedTarget))) return;
    if (!pointer && !el.matches(":focus-visible")) return;
    hide();
    active = el;
    if (pointer) timer = window.setTimeout(() => show(el, event.clientY), performance.now() < warmUntil ? 35 : 160);
    else show(el);
  }

  function leave(event: PointerEvent | FocusEvent) {
    if (!active || !(event.target instanceof Node) || !active.contains(event.target)) return;
    if (!(event.relatedTarget instanceof Node) || !active.contains(event.relatedTarget)) hide();
  }

  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  document.addEventListener("pointerover", enter, options);
  document.addEventListener("pointerout", leave, options);
  document.addEventListener("focusin", enter, options);
  document.addEventListener("focusout", leave, options);
  document.addEventListener("beforetoggle", e => { if (e.target !== tip) hide(); }, options);
  for (const type of ["pointerdown", "keydown", "scroll", "close", "visibilitychange"]) {
    document.addEventListener(type, hide, options);
  }
  window.addEventListener("blur", hide, options);
  window.addEventListener("resize", hide, options);
  window.visualViewport?.addEventListener("resize", hide, options);
  return () => {
    listeners.abort();
    hide();
  };
}
