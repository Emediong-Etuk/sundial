import { expect, type Page, test } from "@playwright/test";
import { CONTRACT, FakeStellar } from "./stellar";

const noTour = (page: Page) => page.addInitScript(() => localStorage.setItem("sundial.tour", "1"));
let chain: FakeStellar;
test.beforeEach(async ({ page }) => {
  chain = new FakeStellar();
  // Any script or connection our security policy blocks is a bug.
  page.on("console", (m) => {
    if (/Content Security Policy|hydrat/i.test(m.text())) throw new Error(m.text());
  });
});

test("home explains the problem with no wallet", async ({ page }) => {
  await noTour(page);
  await chain.attach(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Approvals that end on the date you picked.");
  await expect(page.getByTestId("verdict")).toHaveText("3 days 18 hours late");
  await expect(page.getByTestId("origin")).toHaveText("Read live from Stellar mainnet.");
  await page.getByLabel("Approved on").fill("2026-09-20");
  await expect(page.getByTestId("verdict")).toHaveText("On time");
  await page.getByRole("slider").fill("2.5");
  await expect(page.getByText("A 30-day approval would last 15 days.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("replay falls back to labelled saved data", async ({ page }) => {
  await noTour(page);
  chain.down.horizon = true;
  await chain.attach(page);
  await page.goto("/");
  await expect(page.getByTestId("origin")).toHaveText("Saved data.");
  await page.getByLabel("Approved on").fill("2026-09-20");
  await expect(page.getByText("We can't reach Stellar's history right now")).toBeVisible();
  await expect(page.getByTestId("verdict")).toHaveText("3 days 18 hours late");
});

test("a payer makes an approval and gets a link", async ({ page }) => {
  await noTour(page);
  await chain.attach(page, chain.payer);
  await page.goto("/new");
  await page.getByRole("radio", { name: "USDC" }).check();
  await page.getByLabel("Who can take money?").fill(chain.spender.publicKey());
  await page.getByLabel("How much, at most?").fill("20");
  await page.getByLabel("Until when?").fill(new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 11) + "18:00");
  await expect(page.getByTestId("sentence")).toContainText("can take up to 20 USDC from your wallet until");
  await expect(page.getByTestId("sentence")).toContainText("18:00 Lagos time");
  await expect(page.getByText("You haven't paid this address recently.")).toBeVisible();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Approved. Now send them this link." })).toBeVisible();
  await expect(page.getByRole("img", { name: "QR code" })).toBeVisible();
  expect(chain.grants[1]).toMatchObject({ spender: chain.spender.publicKey(), amount: 200_000_000n });
  await page.getByRole("link", { name: "Open approval" }).click();
  await expect(page.getByTestId("left")).toHaveText("20 USDC left");
});

test("problems are explained beside the field, before signing", async ({ page }) => {
  await noTour(page);
  chain.noTrustline.add(chain.spender.publicKey());
  chain.balance = 100_000_000n;
  await chain.attach(page, chain.payer);
  await page.goto("/new");
  await page.getByRole("radio", { name: "USDC" }).check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("That isn't a Stellar address.")).toBeVisible();
  await page.getByLabel("How much, at most?").fill("51");
  await expect(page.getByText("That's over the 50 USDC limit.")).toBeVisible();
  await page.getByLabel("How much, at most?").fill("20");
  await page.getByLabel("Who can take money?").fill(chain.spender.publicKey());
  await expect(page.getByText("This wallet can't hold USDC yet.")).toBeVisible();
  await expect(page.getByText("Your wallet has 10 USDC to spend right now.")).toBeVisible();
  expect(chain.sent).toHaveLength(0);
});

test("an empty wallet gets free test XLM in one click", async ({ page }) => {
  await noTour(page);
  chain.inactive.add(chain.payer.publicKey());
  await chain.attach(page, chain.payer);
  await page.goto("/new");
  await expect(page.getByText("Test network. Nothing here is real money.")).toBeVisible();
  await page.getByLabel("Who can take money?").fill(chain.spender.publicKey());
  await page.getByLabel("How much, at most?").fill("5");
  await expect(page.getByText("Your wallet isn't active on Stellar yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add free test XLM" }).click();
  await expect(page.getByText("Your wallet isn't active on Stellar yet.")).toHaveCount(0);
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Approved." })).toBeVisible();
  expect(chain.grants[1]).toMatchObject({ code: "XLM", amount: 50_000_000n });
});

test("a race asks for one new signature, then works", async ({ page }) => {
  await noTour(page);
  chain.races = 1;
  await chain.attach(page, chain.payer);
  await page.goto("/new");
  await page.getByRole("radio", { name: "USDC" }).check();
  await page.getByLabel("Who can take money?").fill(chain.spender.publicKey());
  await page.getByLabel("How much, at most?").fill("5");
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Approved." })).toBeVisible();
  expect(chain.sent).toHaveLength(2);
  expect(chain.grants).toHaveLength(2);
});

test("cancelling in the wallet sends nothing", async ({ page }) => {
  await noTour(page);
  await chain.attach(page, chain.spender);
  await page.addInitScript(() => Object.assign(window, { refuse: true }));
  await page.goto("/a/1");
  await page.getByLabel("Amount to take").fill("5");
  await page.getByRole("button", { name: "Take" }).click();
  await expect(page.getByText("You cancelled in your wallet.")).toBeVisible();
  expect(chain.sent).toHaveLength(0);
});

test("anyone can read an approval without a wallet", async ({ page }) => {
  await noTour(page);
  await chain.attach(page);
  await page.goto("/a/1");
  await expect(page.getByTestId("left")).toHaveText("20 USDC left");
  await expect(page.getByTestId("state")).toHaveText(/6 days \d+ (hour|minute)s? left/);
  await expect(page.getByRole("heading", { name: "A normal approval" })).toBeVisible();
  await expect(page.getByText("This is an approval, not a reservation.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("a spender turns on USDC, then takes money", async ({ page }) => {
  await noTour(page);
  chain.noTrustline.add(chain.spender.publicKey());
  await chain.attach(page, chain.spender);
  await page.goto("/a/1");
  await page.getByRole("button", { name: "Turn on USDC" }).click();
  await page.getByLabel("Amount to take").fill("7.5");
  await page.getByRole("button", { name: "Take" }).click();
  await expect(page.getByText("You took 7.5 USDC.")).toBeVisible();
  await expect(page.getByTestId("left")).toHaveText("12.5 USDC left");
  await expect(page.getByRole("listitem").filter({ hasText: "7.5 USDC" })).toBeVisible();
});

test("a payer ends it early", async ({ page }) => {
  await noTour(page);
  await chain.attach(page, chain.payer);
  await page.goto("/a/1");
  await page.getByRole("button", { name: "End now" }).click();
  await expect(page.getByText("Ended. Nothing more can be taken.")).toBeVisible();
  await expect(page.getByTestId("state")).toHaveText("Ended early");
});

test("after the date there is nothing to take", async ({ page }) => {
  await noTour(page);
  chain.grants[0].endsAt = Math.floor(Date.now() / 1000) - 3600;
  chain.grants[0].createdAt -= 86_400;
  await chain.attach(page, chain.spender);
  await page.goto("/a/1");
  await expect(page.getByTestId("state")).toHaveText("Ended on time");
  await expect(page.getByText("Draws stopped at")).toBeVisible();
  await expect(page.getByRole("button", { name: "Take" })).toHaveCount(0);
});

test("RPC down, unknown approvals and bad links each say what to do", async ({ page }) => {
  await noTour(page);
  await chain.attach(page);
  await page.goto("/a/99");
  await expect(page.getByText("There is no approval with that number.")).toBeVisible();
  chain.down.rpc = true;
  await page.goto("/a/1");
  await expect(page.getByText("We can't reach Stellar right now.")).toBeVisible();
  chain.down.rpc = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("left")).toBeVisible();
  expect((await page.goto("/a/abc"))?.status()).toBe(404);
});

test("a slow network still loads", async ({ page }) => {
  await noTour(page);
  chain.delay = 1_500;
  await chain.attach(page);
  await page.goto("/a/1");
  await expect(page.getByText("Reading this approval from Stellar")).toBeVisible();
  await expect(page.getByTestId("left")).toBeVisible({ timeout: 15_000 });
});

test("proof page shows the contract and its limits", async ({ page }) => {
  await noTour(page);
  await chain.attach(page);
  await page.goto("/proof");
  await expect(page.getByRole("link", { name: CONTRACT })).toBeVisible();
  await expect(page.getByText("33.77 days")).toBeVisible();
  // Usage loads when it scrolls into view.
  await page.getByText("Code fingerprint").scrollIntoViewIfNeeded();
  await expect(page.getByText("1 approval made, for 20 USDC and 0 XLM in total.")).toBeVisible();
  await expect(page.getByText("Nobody has audited this contract.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("the tour starts by itself once and runs to the end", async ({ page }) => {
  await chain.attach(page);
  await page.goto("/");
  const popover = page.locator(".driver-popover");
  for (let i = 1; i <= 6; i++) {
    await expect(popover.getByText(`${i} of 6`)).toBeVisible({ timeout: 10_000 });
    const box = await popover.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await popover.getByRole("button", { name: i === 6 ? "Finish" : "Next" }).click();
  }
  await expect(popover).toHaveCount(0);
  await page.goto("/");
  await page.waitForTimeout(3_500);
  await expect(popover).toHaveCount(0);
});

test("the tour can be skipped, and restarted from its button", async ({ page }) => {
  await noTour(page);
  await chain.attach(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Take the 60-second tour" }).click();
  await expect(page.locator(".driver-popover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".driver-popover")).toHaveCount(0);
});

test("the sponsor refuses requests from other sites and does not explain itself", async ({ request }) => {
  const r = await request.post("/api/sponsor", { data: { xdr: "AAAA" }, headers: { origin: "https://evil.example" } });
  expect(r.status()).toBeGreaterThanOrEqual(400);
  expect(Object.keys(await r.json()).sort()).toEqual(["code", "message"]);
});
