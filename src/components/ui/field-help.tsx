"use client";

import { useEffect, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function FieldHelp({ label, text }: { label: string; text: string }) {
  const [mode, setMode] = useState<"hover" | "pressed" | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function cancelClose() {
    clearTimeout(closeTimer.current);
  }

  function leave() {
    cancelClose();
    closeTimer.current = setTimeout(() => setMode((current) => current === "hover" ? null : current), 160);
  }

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  return <Popover open={mode !== null} onOpenChange={(open) => { if (!open) setMode(null); }}>
    <PopoverTrigger asChild>
      <button type="button" className="ops-field-help" aria-label={`Giải thích: ${label}`}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse") return;
          cancelClose();
          setMode((current) => current ?? "hover");
        }}
        onPointerLeave={leave}
        onClick={(event) => {
          event.preventDefault();
          cancelClose();
          setMode((current) => current === "pressed" ? null : "pressed");
        }}>?</button>
    </PopoverTrigger>
    <PopoverContent className="ops-field-help-content" side="top" align="center" aria-label={`Giải thích: ${label}`}
      onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}
      onPointerEnter={cancelClose} onPointerLeave={leave}>
      {text}
    </PopoverContent>
  </Popover>;
}
