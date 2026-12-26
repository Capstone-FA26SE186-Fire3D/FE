import { expect, type Page } from "@playwright/test";

/** Objects of one group in "Đã bố trí" ("spawn", "goal", "equipment", "exit"…), whether its list is open or not. Locked ones are not counted. */
export const listed = (page: Page, group: string) => page.getByTestId(`list-${group}`).locator("[data-testid^='object-item-']");

/** Selects an object from "Đã bố trí" the way an author does: object tab, its group, its row. */
export async function openItem(page: Page, index: number) {
  const row = page.getByTestId(`object-item-${index}`);
  const tab = page.getByRole("tab", { name: "Đối tượng", exact: true });
  if (await tab.isVisible() && await tab.getAttribute("aria-selected") !== "true") await tab.click();
  await expect(row).toBeAttached();
  if (!(await row.isVisible())) await page.locator(".se-placed-group").filter({ has: row }).locator(".se-placed-row").click();
  await row.click();
}

/** Opens the preview of confirmed IFC equipment from the equipment group. */
export async function openImport(page: Page) {
  const action = page.getByTestId("import-equipment");
  await expect(action).toBeAttached();
  if (!(await action.isVisible())) await page.getByTestId("placed-equipment").click();
  await action.click();
}

/** Picks the storey on the viewport. */
export async function chooseFloor(page: Page, name: string | RegExp) {
  await page.getByTestId("active-floor").click();
  await page.getByRole("menuitemradio", { name }).click();
  await expect(page.getByRole("menuitemradio")).toHaveCount(0); // faded out: it lies over the canvas
}

/** Places an object at the centre with the keyboard: Enter arms the kind, Enter again places it. Without a model the first press places it. */
export async function placeAtCentre(page: Page, kind: string) {
  const button = page.getByTestId(`place-${kind}`);
  await expect(button).toBeEnabled();
  await button.press("Enter");
  if (await button.getAttribute("aria-pressed") === "true") await button.press("Enter");
}
