import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const port = 4173;
const baseUrl = `http://127.0.0.1:${port}`;
let server;
let browser;

before(async () => {
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "ignore",
  });
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (server.exitCode !== null) throw new Error(`Next.js server exited with code ${server.exitCode}`);
    try {
      const response = await fetch(baseUrl);
      if (response.ok) { ready = true; break; }
    } catch {}
    await delay(500);
  }
  assert.equal(ready, true, "Next.js production server should become ready");
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  server?.kill("SIGTERM");
});

test("la navigation et la mise en page restent utilisables aux largeurs Mobile First", async () => {
  const page = await browser.newPage();
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(baseUrl, { waitUntil: "networkidle" });
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
      content: document.querySelector("#contenu")?.clientWidth ?? 0,
    }));
    assert.ok(dimensions.document <= dimensions.viewport, `horizontal overflow at ${width}px: ${JSON.stringify(dimensions)}`);
    assert.ok(dimensions.content > 0, `main content should be present at ${width}px`);

    const mobileNav = page.locator(".mobile-nav");
    const desktopNav = page.locator(".desktop-nav");
    if (width <= 760) {
      await assert.doesNotReject(() => mobileNav.waitFor({ state: "visible" }));
      await assert.doesNotReject(() => desktopNav.waitFor({ state: "hidden" }));
      assert.equal(await mobileNav.getByRole("link").count(), 4);
    } else {
      await assert.doesNotReject(() => desktopNav.waitFor({ state: "visible" }));
      await assert.doesNotReject(() => mobileNav.waitFor({ state: "hidden" }));
    }
  }
  await page.close();
});

test("les liens de navigation mobile conduisent aux sections attendues", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator(".mobile-nav").getByRole("link", { name: /Secteurs/ }).click();
  await page.waitForFunction(() => window.location.hash === "#secteurs");
  assert.equal(await page.locator("#secteurs").count(), 1);
  await page.close();
});

test("l'écran de connexion est utilisable sans débordement sur téléphone et desktop", async () => {
  const page = await browser.newPage();
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${baseUrl}/connexion`, { waitUntil: "networkidle" });
    assert.equal(await page.getByRole("heading", { name: "Connectez-vous à votre commerce" }).count(), 1);
    assert.equal(await page.getByLabel("Identifiant du commerce").count(), 1);
    assert.equal(await page.getByLabel("Adresse e-mail").count(), 1);
    assert.equal(await page.getByLabel("Mot de passe", { exact: true }).count(), 1);
    const dimensions = await page.evaluate(() => ({
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
    }));
    assert.ok(dimensions.document <= dimensions.viewport, `login overflow at ${width}px: ${JSON.stringify(dimensions)}`);
  }
  await page.close();
});
