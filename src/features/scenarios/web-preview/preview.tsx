"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { PreviewSupportButton } from "@/features/support/components/preview-support-button";
import type { ScenarioVersionDetail } from "../version-types";
import { asPreviewError, loadGame, type PreviewError, type Verified } from "./load";
import type { Game, Spot } from "./grid";
import { canMove } from "./route";

export function Preview({ accessToken, version, verified, close }: { accessToken: string; version: ScenarioVersionDetail; /** Map the page already checked; the server is still asked whether it is current. */ verified?: Verified; close: () => void }) {
  const cache = useRef<Verified | undefined>(verified);
  const activeKey = useRef<string | undefined>(undefined);
  const [session, setSession] = useState<{ value?: Verified; error?: PreviewError; round: number }>({ round: 0 });
  const round = session.round;
  useEffect(() => {
    let pending: AbortController | undefined;
    let failed = false;
    let timer: number;
    async function check() {
      clearTimeout(timer);
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      try {
        const value = await loadGame(version, accessToken, cache.current, controller.signal, activeKey.current);
        if (controller.signal.aborted) return;
        activeKey.current = value.key;
        cache.current = value;
        setSession({ value, round });
        timer = window.setTimeout(check, 30000);
      } catch (error) {
        if (controller.signal.aborted) return;
        failed = true;
        cache.current = undefined;
        setSession({ round, error: asPreviewError(error) });
      }
    }
    function visibility() {
      // A failed preview has no board to revalidate. Keep any unsent support request until manual retry.
      if (failed) return;
      if (document.hidden) {
        clearTimeout(timer);
        pending?.abort();
        setSession({ round });
      } else void check();
    }
    document.addEventListener("visibilitychange", visibility);
    void check();
    return () => { clearTimeout(timer); pending?.abort(); document.removeEventListener("visibilitychange", visibility); };
  }, [version, accessToken, round]);
  const replay = () => {
    performance.mark("preview-replay");
    activeKey.current = undefined;
    setSession({ round: round + 1 });
  };
  return <Modal size="xl" open onOpenChange={show => { if (!show) close(); }} title="Chơi thử 2D"
    description={version.name + " · v" + version.versionNumber + " · Không tính lượt, điểm hoặc thay thế thẩm định."}>
    {session.value ? <Board game={session.value.game} limit={version.timeLimitSeconds} replay={replay} /> :
      session.error ? <div className="ops-stack"><p role="alert">{session.error.message}</p><div className="ops-actions">
        <Button variant="secondary" onClick={replay}>Thử lại</Button>
        <PreviewSupportButton accessToken={accessToken} version={version} code={session.error.code} />
      </div></div> :
        <p role="status">Đang kiểm tra mặt bằng và đường đi…</p>}
  </Modal>;
}

const directions: Record<string, [number, number]> = {
  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0],
  arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
};

// Cache the fixed line and direction arrows when entering a floor, not on each movement tick.
function routeOverlay(game: Game, floor: number, x: number, y: number, scale: number) {
  const { w } = game.levels[floor];
  const line = new Path2D(), arrows = new Path2D();
  for (const leg of game.route.legs) {
    if (leg.floor !== floor) continue;
    let ax = 0, ay = 0, untilArrow = 32;
    for (const [i, cell] of leg.cells.entries()) {
      const bx = x + (cell % w + 0.5) * scale, by = y + (Math.floor(cell / w) + 0.5) * scale;
      if (i === 0) line.moveTo(bx, by);
      else {
        line.lineTo(bx, by);
        const length = Math.hypot(bx - ax, by - ay);
        const dx = (bx - ax) / length, dy = (by - ay) / length;
        while (untilArrow <= length) {
          const cx = ax + dx * untilArrow, cy = ay + dy * untilArrow;
          arrows.moveTo(cx - dx * 4 - dy * 3, cy - dy * 4 + dx * 3);
          arrows.lineTo(cx + dx * 3, cy + dy * 3);
          arrows.lineTo(cx - dx * 4 + dy * 3, cy - dy * 4 - dx * 3);
          untilArrow += 48;
        }
        untilArrow -= length;
      }
      ax = bx; ay = by;
    }
  }
  return { line, arrows };
}

function Board({ game, limit, replay }: { game: Game; limit: number; replay: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { target, meters } = game.route;
  const assembly = game.goals.find(p => p.floor === target.floor && p.cell === target.cell)?.assembly;
  const [hud, setHud] = useState({ floor: game.start.floor, seconds: limit, status: "", danger: false, stair: false });
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const { goals, levels, hazards, stairs } = game;
    let pos = game.start;
    const start = performance.now();
    let finished = false;
    let background: HTMLCanvasElement | undefined;
    let oldFloor = -1;
    let overlay: ReturnType<typeof routeOverlay>;
    const pressed = new Set<string>();
    function render() {
      const { floor, cell } = pos;
      const l = levels[floor], { w, h, cells } = l;
      const scale = Math.min(18, (el.width - 60) / w, (el.height - 60) / h);
      const x = (el.width - w * scale) / 2, y = (el.height - h * scale) / 2;
      function marker(c: number, symbol: string, color: string) {
        const px = x + (c % w + 0.5) * scale, py = y + (Math.floor(c / w) + 0.5) * scale;
        ctx.beginPath(); ctx.arc(px, py, 12, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
        ctx.strokeStyle = "#f8fafc"; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = "white"; ctx.font = "bold 16px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillText(symbol, px, py);
      }
      if (oldFloor !== floor || !background) {
        oldFloor = floor;
        overlay = routeOverlay(game, floor, x, y, scale);
        background = document.createElement("canvas"); background.width = w; background.height = h;
        const b = background.getContext("2d")!, img = b.createImageData(w, h);
        const palette = [[28, 42, 61, 255], [222, 232, 238, 255], [51, 193, 170, 255], [210, 63, 45, 255], [84, 106, 126, 255]];
        cells.forEach((value, i) => img.data.set(palette[value], i * 4));
        b.putImageData(img, 0, 0);
      }
      ctx.fillStyle = "#101d30"; ctx.fillRect(0, 0, el.width, el.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(background, x, y, w * scale, h * scale);
      ctx.save();
      ctx.lineJoin = "round"; ctx.lineCap = "round";
      ctx.lineWidth = 10; ctx.strokeStyle = "#083344"; ctx.stroke(overlay.line);
      ctx.lineWidth = 7; ctx.strokeStyle = "#22d3ee"; ctx.stroke(overlay.line);
      ctx.lineWidth = 2.5; ctx.strokeStyle = "#083344"; ctx.stroke(overlay.arrows);
      if (floor === target.floor) {
        ctx.beginPath();
        ctx.arc(x + (target.cell % w + 0.5) * scale, y + (Math.floor(target.cell / w) + 0.5) * scale, 16, 0, 2 * Math.PI);
        ctx.lineWidth = 3; ctx.strokeStyle = "#083344"; ctx.stroke();
      }
      ctx.restore();
      const here = (p: Spot) => p.floor === floor;
      const distance = (p: Spot) => Math.hypot(p.cell % w - cell % w, Math.floor(p.cell / w) - Math.floor(cell / w));
      for (const p of goals.filter(here)) marker(p.cell, p.assembly ? "T" : "Đ", "#047857");
      for (const [key, dest] of stairs) if (key >= l.offset && key < l.offset + cells.length) marker(key - l.offset, levels[dest.floor].elevation > l.elevation ? "↑" : "↓", "#6d28d9");
      const threats = hazards.filter(here);
      for (const p of threats) marker(p.cell, p.smoke ? "K" : "L", p.smoke ? "#52525b" : "#c2410c");
      const danger = threats.some(p => distance(p) <= 3);
      marker(cell, "●", danger ? "#be123c" : "#155ad2");
      const seconds = Math.max(0, Math.ceil(limit - (performance.now() - start) / 1000));
      const status = !seconds ? "Hết giờ" : goals.some(p => here(p) && p.cell === cell) ? "Đã đến đích" : "";
      finished = !!status;
      setHud({ seconds, floor, danger, status, stair: stairs.has(l.offset + cell) });
    }
    function move(key: string) {
      if (finished) return;
      const l = levels[pos.floor];
      if (key === "e") pos = stairs.get(l.offset + pos.cell) ?? pos;
      else {
        let [dx, dz] = directions[key];
        for (const held of pressed) {
          dx ||= directions[held][0];
          dz ||= directions[held][1];
        }
        if (canMove(l, pos.cell, dx, dz)) pos = { floor: pos.floor, cell: pos.cell + dx + dz * l.w };
      }
      render();
    }
    function keydown(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if (e.altKey || e.metaKey || e.ctrlKey || (!Object.hasOwn(directions, key) && key !== "e")) return;
      e.preventDefault();
      if (e.repeat) return;
      if (key !== "e") pressed.add(key);
      move(key);
    }
    function keyup(e: KeyboardEvent) { pressed.delete(e.key.toLowerCase()); }
    const clear = () => pressed.clear();
    el.addEventListener("keydown", keydown);
    el.addEventListener("keyup", keyup);
    el.addEventListener("blur", clear);
    el.focus(); render();
    performance.mark("preview-controls-ready");
    const tick = setInterval(() => {
      if (finished) return;
      const key = pressed.values().next().value;
      if (key) move(key);
      else render();
    }, 100);
    return () => { clearInterval(tick); el.removeEventListener("keydown", keydown); el.removeEventListener("keyup", keyup); el.removeEventListener("blur", clear); };
  }, [game, limit, target.cell, target.floor]);
  return <div className="ops-stack">
    <div className="ver-actions-row" style={{ justifyContent: "space-between" }}>
      <strong>{game.plan[hud.floor].name}</strong>
      <span role="timer">Còn {hud.seconds} giây</span>
      <Button size="sm" variant="secondary" onClick={replay}>Chơi lại</Button>
    </div>
    <div className="ver-actions-row" data-testid="preview-route">
      <svg width="38" height="16" viewBox="0 0 38 16" aria-hidden="true">
        <path d="M5 8H33" stroke="#083344" strokeWidth="10" strokeLinecap="round" />
        <path d="M5 8H33" stroke="#22d3ee" strokeWidth="7" strokeLinecap="round" />
        <path d="M16 5L22 8L16 11" stroke="#083344" strokeWidth="2.5" fill="none" />
      </svg>
      <strong>Tuyến cố định đến {assembly ? "điểm tập kết" : "lối thoát"} · {game.plan[target.floor].name} · {meters.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} m</strong>
    </div>
    <strong role="status">{hud.status || (hud.danger ? "Bạn đang gần vùng nguy hiểm"
      : hud.stair ? "Nhấn E để chuyển tầng"
      : !game.route.legs.some(leg => leg.floor === hud.floor) ? "Tầng này nằm ngoài tuyến gợi ý. Nhấn E tại cầu thang để chuyển tầng."
      : "Dùng WASD hoặc phím mũi tên để đi. Nhấn E tại cầu thang.")}</strong>
    <canvas tabIndex={0} ref={canvas} width={1000} height={550} aria-label="Mặt bằng chơi thử 2D"
      style={{ width: "min(100%, max(420px, (100dvh - 344px) * 1.818))", marginInline: "auto", borderRadius: 12 }} />
    <p className="ver-note">● Bạn · Đ Lối thoát · T Điểm tập kết · ↑ ↓ Cầu thang · L Lửa · K Khói · Cửa xanh có thể đi qua, cửa đỏ bị chặn. Tuyến được tính một lần theo lửa và khói ban đầu, giữ nguyên khi bạn đi lệch. Bản 2D không mô phỏng cháy lan.</p>
    {game.warnings.length > 0 && <p role="note">{game.warnings.join(" · ")}</p>}
  </div>;
}
