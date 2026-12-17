// Captures the listing screenshots from a throwaway Paseo daemon so no personal data shows.
//
// Setup, once per capture session (needs the Paseo CLI and Playwright with Chromium):
//   node tools/make-demo.mjs /tmp/demo/roastery-shop/roastery.db
//   (cd /tmp/demo/roastery-shop && git init -b main && git add -A && git commit -m init)
//   Daemon home /tmp/paseo-demo with config.json:
//     { "version": 1, "pluginsEnabled": true, "features": { "webUi": { "enabled": true } },
//       "daemon": { "listen": "127.0.0.1:6790", "relay": { "enabled": false } } }
//   Start it with PASEO_PASSWORD unset and PASEO_SERVER_ID=demo-host:
//     paseo daemon start --home /tmp/paseo-demo
//   paseo --host 127.0.0.1:6790 plugin install <this folder>
//   paseo --host 127.0.0.1:6790 workspace create --isolation local --path /tmp/demo/roastery-shop
//   Open http://127.0.0.1:6790 once in the browser this script uses, allow the plugin, pick the
//   dark theme, and save the storage state (Playwright storageState) to STATE below. Rename the
//   host label to "dev-server" in that state so the container hostname does not show.
//
// Usage: PLAYWRIGHT=/path/to/playwright/index.mjs CHROME=/path/to/chrome \
//        WORKSPACE=<workspace id> STATE=state.json node tools/capture-media.mjs [assetsDir]
// Headless Chromium may lack glyphs such as ▸ and ✎; point FONTCONFIG_FILE at a config that
// adds a symbol fallback font when they render as boxes.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright");
const out = resolve(process.argv[2] ?? "assets");
const base = process.env.BASE_URL ?? "http://127.0.0.1:6790";
const host = process.env.HOST_ID ?? "demo-host";
const workspace = process.env.WORKSPACE;
const database = process.env.DEMO_DB ?? "/tmp/demo/roastery-shop/roastery.db";
const studio = `${base}/h/${host}/plugin/paseo-sqlite-studio/surface/sqlite`;
const size = { width: 1600, height: 1000 };
mkdirSync(out, { recursive: true });

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const context = await browser.newContext({
  viewport: size,
  colorScheme: "dark",
  storageState: process.env.STATE ?? "state.json",
});
const page = await context.newPage();
const text = (value) => page.getByText(value, { exact: true });
const settle = (ms) => page.waitForTimeout(ms);
const shot = async (name, clip) => {
  await page.mouse.move(size.width - 1, size.height - 1);
  await settle(800);
  const path = `${out}/screenshot-${name}.png`;
  await page.screenshot({ path, clip });
  console.log(path);
  return path;
};

async function openDatabase() {
  await page.goto(studio);
  await settle(4000);
  await page.getByPlaceholder("/path/to/database.sqlite3").fill(database);
  await text("Open").click();
  await settle(2500);
}

// 1. Data grid: the first image is the registry card thumbnail.
await openDatabase();
await text("customers").first().click();
await settle(2500);
await shot("data");

// 2. Structure of a table with keys, indexes and a foreign key.
await text("orders").first().click();
await settle(1500);
await text("Structure").click();
await settle(2000);
await shot("structure");

// 3. Read-only SQL console.
await text("SQL").click();
await settle(1500);
await page.getByPlaceholder("select * from ...").fill(
  `select c.name, c.city, count(o.id) as orders,
       round(sum(o.total_cents) / 100.0, 2) as revenue
from customers c join orders o on o.customer_id = c.id
where o.status != 'cancelled'
group by c.id order by revenue desc limit 10`,
);
await page.getByLabel("Run statement").click();
await settle(3000);
await shot("sql");

// 4. Export dialog.
await text("Data").click();
await settle(1500);
await text("Export").first().click();
await settle(1500);
await shot("export");
await text("Close").last().click();
await settle(800);

// 5. Row editor, with one value changed so Save is live. Nothing is saved.
await text("products").first().click();
await settle(2000);
if (await text("Enable editing").count()) {
  await text("Enable editing").first().click();
  await settle(1200);
  if ((await text("Enable editing").count()) > 1) await text("Enable editing").last().click();
  await settle(2000);
}
await text("✎ 4").click();
await settle(1500);
for (const input of await page.locator("input").all()) {
  if ((await input.inputValue()) === "19") {
    await input.fill("24");
    break;
  }
}
await shot("edit");
await text("Cancel").last().click();
await settle(800);
if (await text("Editing on").count()) {
  await text("Editing on").first().click();
  await settle(1500);
}

// 6. Opening: path field, workspace shortcut, directory listing and recents.
await page.goto(studio);
await settle(4000);
await text("roastery-shop").last().click();
await settle(2500);
await shot("open", { x: 0, y: 0, width: size.width, height: 560 });

// 7. A database file opened from the workspace file explorer.
if (workspace) {
  await page.goto(`${base}/h/${host}/workspace/${workspace}`);
  await settle(4500);
  if (await page.getByLabel("Dismiss").count()) await page.getByLabel("Dismiss").first().click();
  if (await page.getByLabel("Open Explorer sidebar").count()) {
    await page.getByLabel("Open Explorer sidebar").click();
  }
  await settle(1500);
  await page.getByLabel("Browse workspace files").click();
  await settle(2500);
  await text("roastery.db").last().click();
  await settle(4000);
  await text("revenue_by_month").first().click();
  await settle(2500);
  await shot("file-tab");
}

// 8. Attaching a table to a prompt: the picker, then the chip in the composer.
await page.goto(`${base}/new?serverId=${host}`);
await settle(7000);
await page.getByLabel("Add attachment").click();
await settle(1500);
await text("Attach SQLite table").first().click();
await settle(1500);
await page.keyboard.type("order");
await settle(3000);
const crop = { x: 540, y: 330, width: 840, height: 330 };
// The picker overlaps the page title; hide the title for this frame only.
const title = text("New workspace").first();
await title.evaluate((element) => (element.style.visibility = "hidden"));
const picker = await page.screenshot({ clip: crop });
await title.evaluate((element) => (element.style.visibility = ""));
await text("roastery.db orders").last().click();
await settle(2000);
await page.getByPlaceholder(/Message the agent/).click();
await page.keyboard.type("Why did cancelled orders go up in March? Check the orders table.");
await settle(800);
const chip = await page.screenshot({ clip: crop });

const composite = await context.newPage();
await composite.setViewportSize({ width: 920, height: 760 });
const image = (bytes) => `<img src="data:image/png;base64,${bytes.toString("base64")}" style="display:block;border-radius:12px;border:1px solid #2b2f2e">`;
await composite.setContent(
  `<body style="margin:0;background:#181b1a;display:flex;flex-direction:column;gap:20px;padding:30px 39px">${image(picker)}${image(chip)}</body>`,
);
await composite.screenshot({ path: `${out}/screenshot-attach.png` });
console.log(`${out}/screenshot-attach.png`);

await browser.close();
