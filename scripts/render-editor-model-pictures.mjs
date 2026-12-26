/**
 * Pictures of the editor's equipment models (public/models/equipment/*.glb -> *.webp, transparent, seen from the front).
 *   node scripts/render-editor-model-pictures.mjs [contact-sheet.png]
 * Run after scripts/build_editor_models.py. Uses the project's Playwright browser and three.js; nothing leaves the machine.
 */
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

import { chromium } from "@playwright/test";

const folder = path.resolve("public/models/equipment");
const three = path.dirname(path.dirname(createRequire(import.meta.url).resolve("three")));
const names = (await readdir(folder)).filter((name) => name.endsWith(".glb")).map((name) => name.slice(0, -4));
const types = { ".js": "text/javascript", ".glb": "model/gltf-binary" };
const html = `<!doctype html><body style="margin:0;background:#22282b;display:flex;flex-wrap:wrap;color:#fff;font:12px sans-serif"><script type="importmap">{"imports":{"three":"/three/build/three.module.js"}}</script>`;

const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
    const file = pathname.startsWith("/three/") ? path.join(three, pathname.slice(7)) : path.join(folder, pathname.slice(1));
    return route.fulfill({ contentType: types[path.extname(file)] ?? "application/octet-stream", body: await readFile(file) });
  });
  await page.goto("http://models.invalid/");
  const pictures = await page.evaluate(async (list) => {
    const THREE = await import("three");
    const { GLTFLoader } = await import("/three/examples/jsm/loaders/GLTFLoader.js");
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(256, 256);
    const scene = new THREE.Scene();
    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(-3, 5, -6);
    const rim = new THREE.DirectionalLight(0xffffff, 1.2);
    rim.position.set(5, 2, 2);
    scene.add(key, rim, new THREE.HemisphereLight(0xffffff, 0x8a8f92, 1.8));
    const camera = new THREE.PerspectiveCamera(22, 1, 0.01, 50);
    const result = {};
    for (const name of list) {
      const { scene: model } = await new GLTFLoader().loadAsync(`/${name}.glb`);
      scene.add(model);
      const ball = new THREE.Box3().setFromObject(model).getBoundingSphere(new THREE.Sphere());
      camera.position.copy(ball.center).addScaledVector(new THREE.Vector3(-0.45, 0.35, -1).normalize(), ball.radius / Math.sin(THREE.MathUtils.degToRad(11)));
      camera.lookAt(ball.center);
      renderer.render(scene, camera);
      result[name] = renderer.domElement.toDataURL("image/webp", 0.86);
      const figure = document.createElement("div");
      figure.innerHTML = `<img width=190 src="${result[name]}"><div>${name}</div>`;
      document.body.append(figure);
      scene.remove(model);
    }
    return result;
  }, names);
  for (const [name, picture] of Object.entries(pictures)) await writeFile(path.join(folder, `${name}.webp`), Buffer.from(picture.split(",")[1], "base64"));
  if (process.argv[2]) await page.screenshot({ path: process.argv[2], fullPage: true });
} finally {
  await browser.close();
}
