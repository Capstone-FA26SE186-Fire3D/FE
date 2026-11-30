import { expect, test, type Page } from "@playwright/test";

async function scrollTo(page: Page, progress: number) {
  await page.evaluate(p => {
    const journey = document.querySelector('main > section') as HTMLElement;
    window.scrollTo({ top: (journey.offsetHeight - innerHeight) * p, behavior: 'instant' });
  }, progress);
}
async function ready(page: Page) {
  await expect(page.locator('main')).toHaveAttribute('data-scene-mode', 'motion');
  await page.waitForFunction(() => Number((document.querySelector('canvas') as HTMLCanvasElement)?.dataset.frames) > 4);
}
async function settled(page: Page, branch: 'phone' | 'cutaway') {
  await page.waitForFunction(key => Number((document.querySelector('canvas') as HTMLCanvasElement)?.dataset[key]) > .995, branch);
  await expect(page.getByRole('button', { name: 'Tiếp tục', exact: true })).toBeEnabled();
}

test('rendered POV reverses while ambient time continues', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && /THREE.WebGLProgram|Fire3D:(init|render)/.test(message.text())) errors.push(message.text());
  });
  await page.goto('/'); await ready(page);
  const canvas = page.locator('canvas');
  const start = await canvas.getAttribute('data-camera');
  await scrollTo(page, .4);
  await expect(page.getByRole('heading', { name: 'Tập một lần. Hiểu thêm một chút.' })).toBeVisible();
  await page.waitForFunction(initial => document.querySelector('canvas')?.getAttribute('data-camera') !== initial, start);
  const ambient = Number(await canvas.getAttribute('data-ambient-time'));
  await scrollTo(page, 0);
  const startZ = Number(start!.split(',')[2]);
  await page.waitForFunction(z => Math.abs(Number(document.querySelector('canvas')?.getAttribute('data-camera')?.split(',')[2]) - z) < .3, startZ);
  expect(Number(await canvas.getAttribute('data-ambient-time'))).toBeGreaterThan(ambient);
  expect(errors).toEqual([]);
});

test('skip journey jumps to the branch choice and hides itself there', async ({ page }) => {
  await page.goto('/'); await ready(page);
  await page.getByRole('button', { name: /Bỏ qua hành trình/ }).click();
  await expect(page.getByRole('button', { name: 'Tôi muốn tập huấn', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Bỏ qua hành trình/ })).toHaveCount(0);
});

test('choices interrupt and return before routing explicitly', async ({ page }) => {
  // Headless trace: each rendered click takes 7–11s on this runner.
  // This is a functional check, not evidence that interaction latency meets target.
  test.setTimeout(120_000);
  await page.goto('/'); await ready(page);
  await scrollTo(page, .9);
  const next = page.getByRole('button', { name: 'Tiếp tục', exact: true });
  await expect(next).toBeHidden();
  await page.getByRole('button', { name: 'Tôi muốn tập huấn', exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector('canvas')?.getAttribute('data-phone')) > .15);
  await page.getByRole('button', { name: 'Tôi muốn tổ chức tập huấn', exact: true }).click();
  await settled(page, 'cutaway');
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('button', { name: 'Quay lại điểm lựa chọn' }).click();
  await expect(next).toBeHidden();
  const training = page.getByRole('button', { name: 'Tôi muốn tập huấn', exact: true });
  // Wait for the projected door to be clickable without scrolling the sticky scene out of the junction.
  await expect.poll(() => training.evaluate(door => {
    const { x, y, width, height } = door.getBoundingClientRect();
    return document.elementFromPoint(x + width / 2, y + height / 2) === door;
  }), { timeout: 45_000 }).toBe(true);
  await training.click();
  await settled(page, 'phone'); await next.click();
  await expect(page).toHaveURL(/\/login\?/);
  // The landing's WebGL canvas is gone; the sign-in page's own pixel scene is a 2D canvas and stays.
  await expect(page.locator('canvas:not([data-testid="login-pixel-scene"])')).toHaveCount(0);
  // The branch continues to the real sign-in page (not a demo login) and remembers where to return to.
  expect(new URL(page.url()).searchParams.get('next')).toBe('/learning-hub');
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tiếp tục với Google' })).toBeVisible();
});

test('cutaway supports drag, arrow keys and Home without selection or outline', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/'); await ready(page);
  const canvas = page.locator('canvas');
  await scrollTo(page, .9);
  const next = page.getByRole('button', { name: 'Tiếp tục', exact: true });
  await expect(next).toBeHidden();
  await page.getByRole('button', { name: 'Tôi muốn tập huấn', exact: true }).click();
  await page.waitForFunction(() => Number(document.querySelector('canvas')?.getAttribute('data-phone')) > .15);
  await page.getByRole('button', { name: 'Tôi muốn tổ chức tập huấn', exact: true }).click();
  await settled(page, 'cutaway');
  const orbit = page.getByRole('group', { name: 'Điều khiển góc nhìn công trình' });
  const bounds = (await orbit.boundingBox())!;
  const beforeOrbit = await canvas.getAttribute('data-camera');
  await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + bounds.height * .5);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .65, bounds.y + bounds.height * .55, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(initial => document.querySelector('canvas')?.getAttribute('data-camera') !== initial, beforeOrbit);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
  expect(await orbit.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('none');
  await expect(orbit).toBeFocused();
  const beforeKeyboardOrbit = await canvas.getAttribute('data-camera');
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(initial => document.querySelector('canvas')?.getAttribute('data-camera') !== initial, beforeKeyboardOrbit);
  expect(await orbit.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('none');
  const beforeReset = await canvas.getAttribute('data-camera');
  await page.keyboard.press('Home');
  await page.waitForFunction(initial => document.querySelector('canvas')?.getAttribute('data-camera') !== initial, beforeReset);
  await expect(page).toHaveURL(/\/$/);
  await expect(canvas).toHaveCount(1);
});

test('reduced motion skips WebGL and keeps every reading beat and branch reachable', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('main')).toHaveAttribute('data-scene-mode', 'static');
  await expect(page.locator('canvas')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Biết mình đang ở đâu.' })).toBeVisible();
  await page.getByRole('button', { name: 'Tôi muốn tổ chức tập huấn', exact: true }).click();
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page).toHaveURL(/\/organizations$/);
  await expect(page.getByRole('heading', { name: 'Phát hành và tạo mã QR' })).toBeVisible();
});

test('context loss gives a usable poster fallback, not a blank canvas', async ({ page }) => {
  await page.goto('/'); await ready(page);
  await page.locator('canvas').evaluate(canvas => {
    (canvas as HTMLCanvasElement).getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
  });
  await expect(page.locator('main')).toHaveAttribute('data-scene-mode', 'static');
  await expect(page.getByRole('status')).toContainText('Chế độ ảnh tĩnh');
  await expect(page.locator('canvas')).toHaveCount(0);
  const poster = await page.request.get('/assets/landing-cutaway-v2.webp');
  expect(poster.ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Tôi muốn tập huấn', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tiếp tục', exact: true })).toBeEnabled();
});

test('mobile menu exposes every route and layout stays within viewport', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/'); await ready(page);
  await page.getByLabel('Mở menu điều hướng').click();
  await expect(page.getByRole('navigation', { name: 'Điều hướng trên điện thoại' }).getByRole('link', { name: 'Dành cho tổ chức' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Mở menu điều hướng')).toBeFocused();
  await scrollTo(page, .9);
  const button = page.getByRole('button', { name: 'Tôi muốn tổ chức tập huấn', exact: true });
  const bounds = await button.boundingBox();
  expect(bounds!.height).toBeGreaterThanOrEqual(44);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(640);
  expect(await button.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
});

// The sticky stage fills the visible viewport at tablet sizes (landscape and portrait). It is sized in dvh, the
// height that follows the browser toolbar; svh left a dark band under it on a tablet once the toolbar collapsed.
// Desktop Chromium cannot shrink its toolbar, so this guards the layout, not the toolbar behaviour itself.
for (const [width, height] of [[1180, 820], [1366, 1024], [820, 1180], [1024, 768]] as const) {
  test(`stage fills a ${width}x${height} tablet viewport with no band below`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await ready(page);
    await scrollTo(page, 0.2);
    const box = await page.locator("main > section > div").first().evaluate((node) => { const r = node.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), vh: innerHeight }; });
    expect(box.top).toBe(0);
    expect(box.bottom).toBe(box.vh);
  });
}
