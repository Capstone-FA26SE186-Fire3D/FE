"use client";

import { Check, ChevronDown } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** A compact picker: the button shows the current choice, the menu the others. */
export function MenuPick({ label, value, items, onPick }: { label: string; value: string; items: { value: string; label: string; hint?: string }[]; onPick: (value: string) => void }) {
  const current = items.find((item) => item.value === value);
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" className="ver-pick" aria-label={`${label}: ${current?.label ?? "chưa chọn"}`}>{current?.label ?? "Chọn"}<ChevronDown size={16} aria-hidden="true" /></button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" aria-label={label}>
      {items.map((item) => <DropdownMenuItem key={item.value} aria-current={item.value === value || undefined} onSelect={() => onPick(item.value)}>
        <span><span>{item.label}</span>{item.hint && <small>{item.hint}</small>}</span>
        {item.value === value && <Check size={16} aria-hidden="true" />}
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}
