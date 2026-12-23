import { buildGame } from "./grid";

self.onmessage = async ({ data }) => {
  try {
    const { bytes, hash, revisionId, sourceSha256, snapshot } = data;
    performance.mark("preview-hash");
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    if (actual !== hash.toLowerCase()) throw new Error("Sai mã kiểm tra bản đồ.");
    performance.mark("preview-decode");
    const map = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    performance.mark("preview-grid");
    const game = buildGame(map, snapshot, revisionId, sourceSha256);
    self.postMessage({ game }, { transfer: game.levels.map(l => l.cells.buffer) });
  } catch (error) {
    const message = error instanceof Error && error.constructor === Error ? error.message : "Không thể đọc mặt bằng này.";
    self.postMessage({ message });
  }
};
