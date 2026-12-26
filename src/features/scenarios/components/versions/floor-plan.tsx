"use client";

import { ArrowDown, ArrowUp, Cloud, Flame, MapPin, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { PlanFloor, PlanMark } from "../../web-preview/plan";
import { MenuPick } from "./menu-pick";

const MARGIN = 56;
/** Free height above the plan for the floor picker. */
const HEAD = 76;
const MAX_ZOOM = 6;
const markText: Record<PlanMark["kind"], string> = {
  spawn: "Điểm xuất phát", fire: "Nguồn cháy", smoke: "Khói", exit: "Lối thoát", assembly: "Điểm tập kết", up: "Cầu thang lên", down: "Cầu thang xuống",
};
const icons = { fire: Flame, smoke: Cloud, up: ArrowUp, down: ArrowDown };

function Mark({ mark, left, top }: { mark: PlanMark; left: number; top: number }) {
  const text = markText[mark.kind];
  const place = { left, top };
  if (mark.kind === "spawn") return <span className="ver-mark" data-kind="spawn" role="img" aria-label={text} title={text} style={place}><MapPin size={40} aria-hidden="true" /></span>;
  if (mark.kind === "exit" || mark.kind === "assembly") {
    // eslint-disable-next-line @next/next/no-img-element -- a 3 KB sign that is already the right size
    return <img className="ver-mark" data-kind={mark.kind} src={`/models/equipment/sign-${mark.kind}.webp`} alt={text} title={text} style={place} />;
  }
  const Icon = icons[mark.kind];
  return <span className="ver-mark" data-kind={mark.kind} role="img" aria-label={text} title={text} style={place}><Icon size={16} aria-hidden="true" /></span>;
}

/** The storeys the 2D play test runs on. Zoom with the buttons; drag to move once zoomed in. */
export function FloorPlan({ floors, initialFloor }: { floors: PlanFloor[]; initialFloor: string | null }) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [floorId, setFloorId] = useState(() => (floors.some((floor) => floor.id === initialFloor) ? (initialFloor as string) : floors[0].id));
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 });
  const grab = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const floor = floors.find((item) => item.id === floorId) ?? floors[0];
  const { box } = floor;
  const margin = Math.min(MARGIN, size.w * 0.06);
  // The floor picker and the zoom buttons sit in the corners, so the plan keeps clear of the top edge.
  const fit = Math.max(0.01, Math.min((size.w - margin * 2) / box.w, (size.h - HEAD - MARGIN / 2) / box.h));
  const scale = fit * view.zoom;
  const reach = (length: number, frame: number) => Math.max(0, (length * scale - frame) / 2 + MARGIN);
  const clamp = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value));
  const x = view.zoom === 1 ? 0 : clamp(view.x, reach(box.w, size.w));
  const y = view.zoom === 1 ? 0 : clamp(view.y, reach(box.h, size.h));
  const left = size.w / 2 + x - (box.x + box.w / 2) * scale;
  const top = (size.h + HEAD - MARGIN / 2) / 2 + y - (box.z + box.h / 2) * scale;

  const zoomTo = (zoom: number) => setView({ zoom, x: (x * zoom) / view.zoom, y: (y * zoom) / view.zoom });
  const release = () => { grab.current = null; };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (view.zoom === 1 || event.button !== 0) return;
    grab.current = { x: event.clientX - x, y: event.clientY - y };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (grab.current) setView({ zoom: view.zoom, x: event.clientX - grab.current.x, y: event.clientY - grab.current.y });
  };

  return <div className="ver-plan" data-testid="floor-plan">
    <div ref={host} className="ver-plan-view" data-zoomed={view.zoom > 1 || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={release} onPointerCancel={release}>
      {size.w > 0 && <>
        <svg width={size.w} height={size.h} role="img" aria-label={`Mặt bằng ${floor.name}`}>
          <g transform={`translate(${left} ${top}) scale(${scale})`} fillRule="evenodd">
            <path className="ver-plan-floor" d={floor.floor} />
            <path className="ver-plan-solid" d={floor.solid} />
            <path className="ver-plan-door" d={floor.door} />
            <path className="ver-plan-blocked" d={floor.blocked} />
          </g>
        </svg>
        {floor.marks.map((mark, index) => <Mark key={index} mark={mark} left={left + mark.x * scale} top={top + mark.z * scale} />)}
      </>}
    </div>
    <div className="ver-plan-floors"><MenuPick label="Tầng" value={floor.id} items={floors.map((item) => ({ value: item.id, label: item.name }))} onPick={(id) => { setFloorId(id); setView({ zoom: 1, x: 0, y: 0 }); }} /></div>
    <div className="ver-plan-zoom" role="group" aria-label="Thu phóng mặt bằng">
      <button type="button" aria-label="Phóng to" disabled={view.zoom >= MAX_ZOOM} onClick={() => zoomTo(Math.min(MAX_ZOOM, view.zoom * 1.5))}><Plus size={18} aria-hidden="true" /></button>
      <button type="button" aria-label="Thu nhỏ" disabled={view.zoom <= 1} onClick={() => zoomTo(Math.max(1, view.zoom / 1.5))}><Minus size={18} aria-hidden="true" /></button>
    </div>
  </div>;
}
