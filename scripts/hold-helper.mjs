/** Press and hold a hold-to-delete button until it fires (shared by tests). */
export async function hold(page, selector) {
  const btn = page.locator(selector);
  await btn.scrollIntoViewIfNeeded();
  await btn.hover();
  await page.mouse.down();
  await page.waitForFunction((s) => document.querySelector(s).classList.contains('is-holding'), selector);
  await page.waitForFunction((s) => !document.querySelector(s).classList.contains('is-holding'), selector);
  await page.mouse.up();
}

/** The way assistive tech confirms the same button: two separate taps. Works on hidden pages too. */
export async function tapTwice(page, selector) {
  const tap = () => page.evaluate((s) => document.querySelector(s).click(), selector);
  await tap();
  await page.waitForTimeout(450);
  await tap();
}
