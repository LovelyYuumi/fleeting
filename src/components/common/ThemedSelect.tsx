import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { panelPosition } from "../editor/writingPanel";
import { stepOption, type SelectOption } from "./selectOptions";
import "./themedSelect.css";

interface Props {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

export function ThemedSelect({ label, value, options, onChange, disabled, className = "" }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pointerNavigation = useRef(false);
  const search = useRef({ text: "", time: 0 });
  const [highlight, setHighlight] = useState<string | null>(null);
  const selected = options.find(option => option.value === value);
  const index = options.findIndex(option => option.value === highlight && !option.disabled);
  const open = !disabled && index >= 0;
  const first = stepOption(options, -1, 1);
  const current = selected && !selected.disabled ? options.indexOf(selected) : first;
  const close = () => {
    pointerNavigation.current = false;
    search.current.text = "";
    setHighlight(null);
  };

  useLayoutEffect(() => {
    if (!open) {
      if (highlight !== null) close();
      return;
    }
    const button = trigger.current!;
    const panel = list.current!;
    // Focus after aria-expanded changes so WKWebView won't show a tooltip over the list.
    button.focus({ preventScroll: true });
    const position = () => {
      const rect = button.getBoundingClientRect();
      panel.style.maxHeight = "";
      const { width, height } = panel.getBoundingClientRect();
      const pos = panelPosition(rect, rect, width, height, { width: innerWidth, height: innerHeight }, true);
      panel.style.left = pos.left + "px";
      panel.style.top = pos.top + "px";
      panel.style.maxHeight = pos.maxHeight + "px";
      panel.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
    };
    position();
    const outside = (e: Event) => {
      if (e.target instanceof Node && !button.contains(e.target) && !panel.contains(e.target)) close();
    };
    window.addEventListener("resize", position);
    window.addEventListener("blur", close);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("blur", close);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (open && !pointerNavigation.current) list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, open]);

  function choose(option: SelectOption) {
    if (option.disabled) return;
    close();
    onChange(option.value);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey) return;
    pointerNavigation.current = false;
    let next = -1;
    switch (event.key) {
      case "Escape":
        if (!open) return;
        close();
        break;
      case "Enter":
      case " ":
        if (open) choose(options[index]);
        else setHighlight(options[current].value);
        break;
      case "Home": next = first; break;
      case "End": next = stepOption(options, 0, -1); break;
      case "ArrowDown":
      case "ArrowUp":
        next = open ? stepOption(options, index, event.key === "ArrowDown" ? 1 : -1) : current;
        break;
      default: {
        if (event.key.length !== 1 || event.altKey) return;
        const time = performance.now();
        const prefix = time - search.current.time < 650 ? search.current.text : "";
        const key = event.key.toLowerCase();
        const text = prefix === key ? key : prefix + key;
        search.current = { text, time };
        next = stepOption(options, index - (text.length > 1 ? 1 : 0), 1, text);
      }
    }
    event.preventDefault();
    event.stopPropagation();
    if (next >= 0) setHighlight(options[next].value);
  }

  return <>
    <button type="button" role="combobox" ref={trigger} disabled={disabled || first < 0}
      className={"themed-select " + className} aria-label={label} aria-expanded={open}
      aria-controls={open ? id : undefined} aria-haspopup="listbox"
      aria-activedescendant={open ? id + "-" + index : undefined}
      onBlur={close} onKeyDown={navigate}
      data-hint={selected?.detail && selected.label + " · " + selected.detail}
      onMouseDown={event => event.preventDefault()}
      onClick={() => {
        if (open) close();
        else setHighlight(options[current].value);
      }}>
      <span className="truncate">{selected?.shortLabel ?? selected?.label}</span>
      <ChevronDown aria-hidden="true" size={14} />
    </button>
    {open && createPortal(
      <div id={id} ref={list} className={"select-list fleeting-scroll " + className}
        role="listbox" aria-label={label} onMouseDown={event => event.preventDefault()}>
        {options.map((option, i) => (
          <div role="option" id={id + "-" + i} key={option.value}
            aria-selected={option.value === value} aria-disabled={option.disabled}
            data-active={index === i}
            onPointerMove={event => {
              if (option.disabled || event.pointerType !== "mouse") return;
              pointerNavigation.current = true;
              setHighlight(option.value);
            }}
            onClick={() => choose(option)}>
            <span className="truncate">{option.label}</span>
            {option.detail && <small>{option.detail}</small>}
            {option.value === value && <Check aria-hidden="true" size={15} />}
          </div>
        ))}
      </div>, document.body)}
  </>;
}
