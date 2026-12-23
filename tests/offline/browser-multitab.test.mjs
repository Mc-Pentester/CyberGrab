import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright";

const commerceId = `browser-multitab-${randomUUID()}`;
let server;
let origin;
let browser;
let context;
let bundle;

before(async () => {
  const result = await build({
    entryPoints: ["src/offline/index.ts"],
    bundle: true,
    format: "iife",
    globalName: "CyberGrabOffline",
    platform: "browser",
    target: "es2022",
    write: false,
  });
  bundle = result.outputFiles[0].text;

  server = createServer((request, response) => {
    if (request.url === "/offline.js") {
      response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      response.end(bundle);
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end("<!doctype html><html><head><title>CyberGrab IndexedDB test</title></head><body><main>Browser integration test</main><script src=\"/offline.js\"></script></body></html>");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  origin = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext();
});

after(async () => {
  await context?.close();
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

async function openTab() {
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => typeof window.CyberGrabOffline?.openCommerceDatabase === "function");
  await page.evaluate(async (id) => {
    window.cyberGrabDb = await window.CyberGrabOffline.openCommerceDatabase(id);
  }, commerceId);
  return page;
}

describe("IndexedDB réel — coordination multi-onglets", () => {
  it("partage la base et attribue des séquences durables lors d'écritures concurrentes", async () => {
    const first = await openTab();
    const second = await openTab();

    const results = await Promise.all([
      first.evaluate(async (id) => window.CyberGrabOffline.enqueueLocalMutation(
        window.cyberGrabDb,
        id,
        {
          entity: "customer",
          entityId: "customer-from-tab-1",
          operation: "create",
          payload: { name: "Onglet 1" },
          idempotencyKey: "browser-tab-1",
        },
      ), commerceId),
      second.evaluate(async (id) => window.CyberGrabOffline.enqueueLocalMutation(
        window.cyberGrabDb,
        id,
        {
          entity: "customer",
          entityId: "customer-from-tab-2",
          operation: "create",
          payload: { name: "Onglet 2" },
          idempotencyKey: "browser-tab-2",
        },
      ), commerceId),
    ]);

    assert.deepEqual(results.map((job) => job.sequence).sort(), [1, 2]);
    const visibleFromSecondTab = await second.evaluate(
      () => window.CyberGrabOffline.listOutboxJobs(window.cyberGrabDb),
    );
    assert.equal(visibleFromSecondTab.length, 2);
    assert.deepEqual(visibleFromSecondTab.map((job) => job.sequence), [1, 2]);

    await first.close();
    await second.close();
  });

  it("empêche deux onglets de prendre le même job simultanément", async () => {
    const first = await openTab();
    const second = await openTab();

    await first.evaluate(async (id) => {
      await window.CyberGrabOffline.enqueueLocalMutation(
        window.cyberGrabDb,
        id,
        {
          entity: "product",
          entityId: "product-from-tab-1",
          operation: "create",
          payload: { name: "Produit 1" },
          idempotencyKey: "claim-tab-1",
        },
      );
      await window.CyberGrabOffline.enqueueLocalMutation(
        window.cyberGrabDb,
        "browser-multitab-commerce",
        {
          entity: "product",
          entityId: "product-from-tab-2",
          operation: "create",
          payload: { name: "Produit 2" },
          idempotencyKey: "claim-tab-2",
        },
      );
    }, commerceId);

    const claims = await Promise.all([
      first.evaluate(() => window.CyberGrabOffline.claimNextOutboxJob(window.cyberGrabDb)),
      second.evaluate(() => window.CyberGrabOffline.claimNextOutboxJob(window.cyberGrabDb)),
    ]);

    assert.ok(claims[0]);
    assert.ok(claims[1]);
    assert.notEqual(claims[0].id, claims[1].id);
    assert.ok(claims.every((claim) => claim.status === "processing" && claim.leaseToken));

    await first.close();
    await second.close();
  });
});
