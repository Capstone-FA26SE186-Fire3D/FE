"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import { PreviewSupportButton } from "@/features/support/components/preview-support-button";
import type { ScenarioVersionDetail } from "../version-types";
import { asPreviewError, loadGame, type PreviewError, type Verified } from "./load";
import { type Game, open, type Spot } from "./grid";

export function Preview({ accessToken, version, verified, close }: { accessToken: string; version: ScenarioVersionDetail; /** Map the page already checked; the server is still asked whether it is current. */ verified?: Verified; close: () => void }) {
  const cache = useRef<Verified | undefined>(verified);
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
        const value = await loadGame(version, accessToken, cache.current, controller.signal);
        if (controller.signal.aborted) return;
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
  const replay = () => { performance.mark("preview-replay"); setSession({ round: round + 1 }); };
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

function Board({ game, limit, replay }: { game: Game; limit: number; replay: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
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
        background = document.createElement("canvas"); background.width = w; background.height = h;
        const b = background.getContext("2d")!, img = b.createImageData(w, h);
        const palette = [[28, 42, 61, 255], [222, 232, 238, 255], [51, 193, 170, 255], [210, 63, 45, 255], [84, 106, 126, 255]];
        cells.forEach((value, i) => img.data.set(palette[value], i * 4));
        b.putImageData(img, 0, 0);
      }
      ctx.fillStyle = "#101d30"; ctx.fillRect(0, 0, el.width, el.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(background, x, y, w * scale, h * scale);
      const here = (p: Spot) => p.floor === floor;
      const distance = (p: Spot) => Math.hypot(p.cell % w - cell % w, Math.floor(p.cell / w) - Math.floor(cell / w));
      for (const p of goals.filter(here)) marker(p.cell, "Đ", "#047857");
      for (const [key, dest] of stairs) if (key >= l.offset && key < l.offset + cells.length) marker(key - l.offset, dest.floor > floor ? "↑" : "↓", "#6d28d9");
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
        const [dx, dy] = directions[key];
        const cell = pos.cell + dx + dy * l.w;
        if (open(l, cell)) pos = { floor: pos.floor, cell };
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
  }, [game, limit]);
  return <div className="ops-stack">
    <div className="ver-actions-row" style={{ justifyContent: "space-between" }}>
      <strong>{game.plan[hud.floor].name}</strong>
      <span role="timer">Còn {hud.seconds} giây</span>
      <Button size="sm" variant="secondary" onClick={replay}>Chơi lại</Button>
    </div>
    <canvas tabIndex={0} ref={canvas} width={1000} height={550} style={{ width: "100%", borderRadius: 12 }} aria-label="Mặt bằng chơi thử 2D" />
    <strong role="status">{hud.status || (hud.danger ? "Bạn đang gần vùng nguy hiểm" : hud.stair ? "Nhấn E để chuyển tầng" : "Dùng WASD hoặc phím mũi tên để đi. Nhấn E tại cầu thang.")}</strong>
    <p className="ver-note">● Bạn · Đ Đích · ↑ ↓ Cầu thang · L Lửa · K Khói · Cửa xanh có thể đi qua, cửa đỏ bị chặn. Nguy cơ chỉ hiển thị tại vị trí đã đặt.</p>
    {game.warnings.length > 0 && <p role="note">{game.warnings.join(" · ")}</p>}
  </div>;
}
