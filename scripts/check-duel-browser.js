"use strict";

// Optional regression after npm run build. Uses only built files and simulated submissions.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(5000);
    const root = path.resolve(__dirname, "../dist");
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      const file = path.resolve(root, "." + url.pathname);
      return url.origin === "https://duel.test" && file.startsWith(root + path.sep)
        ? route.fulfill({ path: file }) : route.abort();
    });
    await page.addInitScript(() => {
      localStorage.setItem("studentSession", JSON.stringify({ isGuest: true, studentId: "guest" }));
    });
    await page.clock.install();
    await page.goto("https://duel.test/detective-duel.html?formId=37");
    const action = name => page.locator('[data-action="' + name + '"]:visible').first();
    const click = name => action(name).click();
    const checkLayout = async name => {
      for (const width of [375, 390, 430, 1440]) {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll("#app .btn")].every(b => !b.offsetWidth || b.offsetHeight >= 44)), name + width);
        if (process.env.DUEL_SCREENSHOTS && [390, 1440].includes(width)) {
          await page.screenshot({ path: path.join(process.env.DUEL_SCREENSHOTS, name + width + ".png") });
        }
      }
    };
    async function runRound(number) {
      const count = [4, 8, 10, 12][number];
      await page.waitForSelector(".study");
      for (let i = 0; i < count; i++) await page.clock.fastForward(5000);
      assert.equal(await page.evaluate(() => stage), "filler");
      await page.clock.fastForward(60000);
      await page.evaluate(() => {
        window.tap = (name, i = 0) => document.querySelectorAll('[data-action="' + name + '"]')[i].click();
        for (const item of current().study) { tap("rate", 4); tap("next-jol"); }
        tap("pick-word");
        tap("next-restudy");
        tap("choose");
        tap("rate", 3);
        tap("choose", 1);
      });
      assert(await action("next-recognition").isDisabled());
      assert.equal(await page.locator('.option[aria-pressed="true"]').count(), 1);
      if (!number) await checkLayout("choice");
      await page.evaluate(() => {
        for (const [i, t] of current().recognitionTrials.entries()) {
          const wrong = roundNumber === 3 || (roundNumber === 0 && i === 1);
          tap("choose", (t.correctOptionIndex + Number(wrong)) % 4);
          tap("rate", 6);
          tap("next-recognition");
        }
      });
      assert.match(await page.locator(".rule").textContent(), /答对.*\+1.*答错.*−3.*撤回.*0/);
      if (number === 1) await checkLayout("withdraw");
      await page.evaluate(() => {
        for (const id of current().withdrawalOrder) {
          if (!roundNumber) { tap("keep"); tap("acknowledge-scoring"); }
          const i = current().recognitionTrials.findIndex(t => t.itemId === id);
          if ((roundNumber === 0 || roundNumber === 2) && i >= 2) {
            tap("withdraw"); tap("confirm-withdraw");
          } else tap("keep");
        }
      });
      assert.equal(await page.evaluate(() => roundData.score.points), [-2, 8, 2, -36][number]);
    }
    async function prepare() {
      await page.clock.fastForward(60000);
      assert.equal(await page.evaluate(() => stage), "ready");
      await click("ready");
    }
    await click("start");
    await page.waitForSelector(".study");
    await page.evaluate(() => document.exitFullscreen());
    page.once("dialog", dialog => dialog.dismiss());
    await page.locator("#homeBtn").click();
    page.once("dialog", dialog => dialog.dismiss());
    await page.locator("#logoutBtn").click();
    assert(await page.evaluate(() => Boolean(localStorage.getItem("studentSession"))));
    assert.equal(await page.evaluate(() => stage), "study");
    await runRound(0);
    await click("details");
    assert.match(await page.locator(".calculation").innerText(), /1 × 1 − 1 × 3 \+ 2 × 0 = -2/);
    await checkLayout("teaching");
    await click("close-dialog");
    await click("begin-formal");
    await checkLayout("ready");
    await prepare();
    await runRound(1);
    assert.match(await page.locator(".goal").innerText(), /还差 2 分/);
    await click("finish");
    await click("close-dialog");
    let warned = false;
    page.once("dialog", async dialog => { warned = dialog.type() === "beforeunload"; await dialog.accept(); });
    await page.reload();
    assert(warned);
    await click("resume");
    assert.equal(await page.evaluate(() => totalPoints), 8);
    assert.equal(await page.evaluate(() => formId), 37);
    await click("continue");
    await prepare();
    await runRound(2);
    assert.equal(await page.locator("progress").getAttribute("value"), "10");
    await checkLayout("earned");
    await click("continue");
    await prepare();
    await runRound(3);
    await click("finish");
    assert.match(await page.locator(".summary").innerText(), /-26[\s\S]*第 2 轮已达标/);
    assert.equal(await page.locator(".round-scores span").count(), 3);
    assert.equal(await page.locator(".review-table tbody tr").count(), 30);
    await checkLayout("final");
    await page.reload();
    assert.equal(await action("resume").count(), 0);
    await click("finished");
    assert.match(await page.locator(".goal").innerText(), /已获得礼品资格/);
    await click("intro");
    await page.locator('[data-theme-option="archive"]').click();
    await click("start-direct");
    await runRound(1);
    await checkLayout("archive");
    await page.evaluate(() => {
      window.BrainExperimentSubmission = { submit: async () => ({ ok: false, code: "TEST" }) };
    });
    await click("finish");
    await click("confirm-finish");
    await action("retry-save").waitFor();
    await page.evaluate(() => {
      window.BrainExperimentSubmission = { submit: async () => ({ ok: true, submissionId: "previous" }) };
    });
    await click("retry-save");
    await page.getByText(/PREVIOUS_SUBMISSION/).waitFor();
    page.once("dialog", dialog => dialog.accept());
    await page.reload();
    await page.evaluate(() => {
      const pending = JSON.parse(sessionStorage.getItem(draftKey));
      window.BrainExperimentSubmission = { submit: async ({ submissionId }) => ({ ok: submissionId === pending.runId }) };
    });
    await click("resume");
    await page.getByText(/本次记录已提交/).waitFor();
    assert.equal(await action("retry-save").count(), 0);
    assert.equal(await page.locator(".review-table tbody tr").count(), 8);
    assert.equal(await page.evaluate(() => sessionStorage.getItem(draftKey)), null);
    await click("intro");
    await click("start-direct");
    await runRound(1);
    await click("continue");
    await prepare();
    await runRound(2);
    await page.evaluate(() => {
      window.BrainExperimentSubmission = { submit: async () => ({ ok: false, queued: true, code: "OFFLINE" }) };
    });
    await click("finish");
    await page.getByText(/联网后会自动补传/).waitFor();
    assert.equal(await page.locator(".review-table tbody tr").count(), 18);
    assert.equal(await page.evaluate(() => sessionStorage.getItem(draftKey)), null);
    assert.deepEqual(errors, []);
    console.log("Duel browser checks passed.");
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
