export interface SelectOption {
  value: string;
  label: string;
  shortLabel?: string;
  detail?: string;
  disabled?: boolean;
}

export function stepOption(options: SelectOption[], index: number, direction: 1 | -1, prefix = "") {
  const size = options.length;
  for (let offset = 1; offset <= size; offset++) {
    const next = (index + direction * offset + size) % size;
    const option = options[next];
    if (!option.disabled && option.label.toLowerCase().startsWith(prefix)) return next;
  }
  return -1;
}
