/** Opt-in diagnostics shared by the model panel and the Three.js test hooks. */
export function editorDebugEnabled(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem("fire3d-editor-debug") === "1";
  } catch {
    return false;
  }
}
