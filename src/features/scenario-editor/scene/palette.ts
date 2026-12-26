export type ScenePalette = {
  clear: number;
  gridMajor: number;
  gridMinor: number;
  floorPlane: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  sun: number;
  sunIntensity: number;
  spawn: number;
  fire: number;
  smoke: number;
  wind: number;
  other: number;
  goal: number;
  npc: number;
  blocked: number;
  equipment: number;
  selected: number;
  /** Line around the selected equipment model. */
  outline: number;
  fallbackModel: number;
  /** 2D plan: walls the cut goes through, the floor, and things standing on it. */
  planWall: number;
  planFloor: number;
  planObject: number;
};

/** Mirrors the ops theme tokens (--bg, --success, --ember, --info). Values only change with the resolved theme. */
export const PALETTES: Record<"light" | "dark", ScenePalette> = {
  dark: {
    clear: 0x111517, gridMajor: 0x405054, gridMinor: 0x263136, floorPlane: 0x7fb7ff,
    hemiSky: 0xe8f4f0, hemiGround: 0x182022, hemiIntensity: 2.2, sun: 0xffd4bb, sunIntensity: 2.4,
    spawn: 0x5fd08a, fire: 0xee8654, smoke: 0x9aa5a8, wind: 0x7fb7ff, other: 0xf2c14e, goal: 0x7fb7ff, npc: 0xc9a3ff, blocked: 0xe5544b, equipment: 0x4fd1c5, selected: 0xffffff, outline: 0xff7a2e, fallbackModel: 0x6d7a7e,
    planWall: 0xaab3b5, planFloor: 0x1d2427, planObject: 0x46545a,
  },
  light: {
    clear: 0xe6eaec, gridMajor: 0x9aa5a8, gridMinor: 0xc5ced1, floorPlane: 0x1b5fb4,
    hemiSky: 0xffffff, hemiGround: 0xaab4b7, hemiIntensity: 2.6, sun: 0xfff1e6, sunIntensity: 2.0,
    spawn: 0x1f7a45, fire: 0xc4501a, smoke: 0x6d7a7e, wind: 0x1b5fb4, other: 0x8a5a00, goal: 0x1b5fb4, npc: 0x6b3fb0, blocked: 0xb3261e, equipment: 0x0f766e, selected: 0x171b1d, outline: 0xc4501a, fallbackModel: 0x8c989c,
    planWall: 0x5b686d, planFloor: 0xfafbfb, planObject: 0xc3ccd0,
  },
};
