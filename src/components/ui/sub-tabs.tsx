"use client";

import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Children, isValidElement, useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { m, presets } from "@/components/ui/motion";
import { cn } from "@/utils/cn";

export type SubTabItem = { value: string; label: ReactNode; count?: number; disabled?: boolean; "data-testid"?: string };

/**
 * Second-level navigation as a segmented pill (Figma "Sub-tab pill"). Only one highlight element exists and it springs
 * between triggers (Arc UI pattern), so switching tabs never repaints the pills themselves. Pass `size="sm"` for the
 * 30px variant used inside panels (AI chat mode toggle).
 */
export function SubTabs({ items, value, onValueChange, label, size = "md", className, children, ...rest }: Omit<ComponentProps<typeof TabsPrimitive.Root>, "children"> & {
  items: SubTabItem[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  size?: "sm" | "md";
  children?: ReactNode;
}) {
  const group = useId();
  const list = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const update = () => {
      const left = node.scrollLeft > 1;
      const right = node.scrollWidth - node.clientWidth - node.scrollLeft > 1;
      setEdges((old) => old.left === left && old.right === right ? old : { left, right });
    };
    const active = node.querySelector<HTMLElement>('[data-state="active"]');
    if (active) {
      const rect = active.getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right) node.scrollLeft += rect.left - bounds.left - 4;
    }
    const observer = new ResizeObserver(update);
    observer.observe(node);
    for (const item of node.children) observer.observe(item);
    node.addEventListener("scroll", update);
    update();
    return () => { observer.disconnect(); node.removeEventListener("scroll", update); };
  }, [value, items.length]);

  const labelOf = (item: SubTabItem) => <>
    {item.value === value && <m.span layoutId={`${group}-pill`} className="ops-subtab-pill" transition={presets.spring} />}
    <span className="ops-subtab-text">{item.label}{typeof item.count === "number" && <span className="ops-subtab-count">{item.count}</span>}</span>
  </>;
  const scrollButton = (left: boolean) => <button type="button" className="ops-subtab-scroll" aria-label={left ? "Cuộn sang trái" : "Cuộn sang phải"}
    disabled={left ? !edges.left : !edges.right} onClick={() => {
      const node = list.current;
      if (node) node.scrollBy({ left: (left ? -1 : 1) * Math.max(80, node.clientWidth - 48) });
    }}>{left ? "‹" : "›"}</button>;
  const overflow = edges.left || edges.right;
  const controls = <div className="ops-subtab-controls">
    {overflow && scrollButton(true)}
    {children == null ? <div ref={list} className="ops-subtabs" data-size={size} role="group" aria-label={label}>
      {items.map((item) => <button type="button" key={item.value} disabled={item.disabled} className="ops-subtab" data-testid={item["data-testid"]}
        aria-pressed={value === item.value} data-state={value === item.value ? "active" : "inactive"}
        onClick={() => onValueChange(item.value)}>{labelOf(item)}</button>)}
    </div> : <TabsPrimitive.List ref={list} className="ops-subtabs" data-size={size} aria-label={label}>
      {items.map((item) => <TabsPrimitive.Trigger key={item.value} value={item.value} disabled={item.disabled} className="ops-subtab" data-testid={item["data-testid"]}>
        {labelOf(item)}
      </TabsPrimitive.Trigger>)}
    </TabsPrimitive.List>}
    {overflow && scrollButton(false)}
  </div>;
  const explicitPanels = Children.toArray(children).some((child) => isValidElement(child) && child.type === SubTabsContent);
  return <TabsPrimitive.Root value={value} onValueChange={onValueChange} className={cn("ops-subtabs-root", className)} {...rest}>
    {controls}
    {children != null && (explicitPanels ? children : <TabsPrimitive.Content value={value}>{children}</TabsPrimitive.Content>)}
  </TabsPrimitive.Root>;
}

export function SubTabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn("ops-subtabs-content", className)} {...props} />;
}

/** Chip-style filter row where exactly one is pressed (for a third level: Issue · Nhật ký · Artifact · BIM facts). */
export function ChipTabs({ items, value, onValueChange, label, className }: { items: SubTabItem[]; value: string; onValueChange: (value: string) => void; label: string; className?: string }) {
  return <div className={cn("ops-chiptabs", className)} role="group" aria-label={label}>
    {items.map((item) => <button key={item.value} type="button" className="ops-chiptab" aria-pressed={item.value === value} disabled={item.disabled} data-testid={item["data-testid"]} onClick={() => onValueChange(item.value)}>
      {item.label}{typeof item.count === "number" && <span className="ops-subtab-count">{item.count}</span>}
    </button>)}
  </div>;
}
