"use strict";

// Optional browser regression: requires Playwright and a local Chromium/Edge.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const vm = require("vm");
const { execFileSync } = require("child_process");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..");
const artifacts = path.join(root, "artifacts", "loading-audit");
const pages = ["index.html", "pretest.html", "memory.html", "nback.html", "interference.html", "strategies.html", "poster.html", "detective-duel.html"];
const baselineRef = process.env.LOADING_BASELINE_REF || "HEAD";
const baseline = new Map(pages.map((file) => [file, execFileSync("git", ["show", `${baselineRef}:${file}`], { cwd: root })]));
const guest = { isGuest: true, studentId: "guest", name: "游客", class: "游客模式", group: "本地体验" };
const identityWindow = { localStorage: { getItem: () => JSON.stringify(guest) } };
for (const file of ["assets/experiment-registry.js", "assets/platform-core.js"]) {
  vm.runInNewContext(fs.readFileSync(path.join(root, file), "utf8"), { window: identityWindow, encodeURIComponent });
}
const contextKey = identityWindow.BrainPlatform.storage.scopedKey(identityWindow.BrainPlatform.config.storageKeys.inquiryContext);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".jpg": "image/jpeg" };
const server = http.createServer((request, response) => {
  const url = new URL(request.url, "http://localhost");
  const before = url.pathname.startsWith("/before/");
  const relative = decodeURIComponent(url.pathname.replace(/^\/(?:before|after)\//, ""));
  const directory = before ? root : path.join(root, "dist");
  const file = path.resolve(directory, relative);
  if (path.relative(directory, file).startsWith("..")) { response.writeHead(403).end(); return; }
  const content = before && baseline.has(relative) ? baseline.get(relative) : fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (!content) { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "public, max-age=60" });
  response.end(content);
});

async function main() {
  fs.mkdirSync(artifacts, { recursive: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    ...(process.env.BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.BROWSER_EXECUTABLE_PATH } : {}),
    headless: true, ignoreDefaultArgs: ["--disable-back-forward-cache"]
  });
  const results = [];
  async function context(options = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", ...options });
    await ctx.addInitScript(({ guest, contextKey }) => {
      localStorage.setItem("studentSession", JSON.stringify(guest));
      // Reproduce the inquiry context normally written by the homepage.
      localStorage.setItem(contextKey, JSON.stringify({ studentId: "guest", studentName: "游客", groupId: "本地体验" }));
    }, { guest, contextKey });
    await ctx.route("**/*", (route) => route.request().url().startsWith(origin) && route.request().resourceType() !== "media" ? route.continue() : route.abort());
    return ctx;
  }
  async function ready(page) {
    await page.waitForFunction(() => window.BrainPageLoading?.getTimings().readyMs !== null && !!window.BrainPageLoading, null, { timeout: 10000 });
    assert.strictEqual(await page.locator("#pageLoading").evaluate((node) => node.open), false);
  }
  try {
    for (const file of pages) {
      const ctx = await context();
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/after/${file}`, { waitUntil: "commit" });
      await ready(page);
      await page.waitForLoadState("load");
      assert.deepStrictEqual(errors, [], `${file}: unexpected runtime errors`);
      results.push({ page: file, ...(await page.evaluate(() => window.BrainPageLoading.getTimings())) });
      await ctx.close();
    }

    // Hold the same nonessential script in both versions. The new entry must be ready before it arrives.
    for (const [file, script, isHome] of [["index.html", "case-stories.js", true], ["memory.html", "ai-assistant.js*", false]]) {
      for (const version of ["before", "after"]) {
        const ctx = await context();
        const page = await ctx.newPage();
        let delivered = false;
        await page.route(`**/assets/${script}`, async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          delivered = true;
          await route.continue().catch(() => {});
        });
        const start = Date.now();
        let elapsedMs;
        await page.goto(`${origin}/${version}/${file}`, { waitUntil: "commit" });
        if (version === "after") {
          await ready(page);
          elapsedMs = Date.now() - start;
          assert(!delivered, `${file}: core readiness still waits for optional scripts`);
          if (!isHome) {
            assert(await page.evaluate(() => !!window.LearningBehaviorTracker), "behavior listeners must be ready before access");
            await page.locator('[data-theme-option="archive"]').click();
            assert.strictEqual(await page.locator("html").getAttribute("data-theme"), "archive", "theme controls must work before optional scripts arrive");
            await page.evaluate(() => { window.MemoryDetectiveTheme.init(); window.MemoryDetectiveTheme.init(); });
            assert.strictEqual(await page.locator(".mobile-actions-toggle").count(), 1, "chrome initialization must be idempotent");
            await page.getByRole("button", { name: "下一页", exact: true }).click();
            await page.getByRole("button", { name: "下一页", exact: true }).click();
            await page.locator('[data-question-suffix="question"]').fill("辅助脚本尚未到达时的输入");
            // Probe the existing textarea tracking contract without changing which real fields are tracked.
            await page.evaluate(() => {
              const probe = document.createElement("textarea");
              probe.id = "early-tracking-probe";
              Object.assign(probe.dataset, { agentTrack: "true", experimentId: "memory", stageId: "question", taskId: "loading-browser-probe" });
              document.getElementById("main").appendChild(probe);
            });
            await page.locator("#early-tracking-probe").fill("检查早期输入监听");
            assert(await page.evaluate(() => window.LearningBehaviorTracker.getDebugSummary().length > 0), "early input must be tracked");
            await page.locator("#early-tracking-probe").evaluate((node) => node.remove());
          }
        } else if (isHome) {
          await page.waitForFunction(() => document.getElementById("welcomeUser")?.textContent === "游客模式");
        } else {
          await page.waitForFunction(() => !!window.LearningBehaviorTracker);
        }
        elapsedMs ??= Date.now() - start;
        results.push({ scenario: "optional-script-delayed-1500ms", version, page: file, elapsedMs });
        await page.waitForLoadState("load");
        await ctx.close();
      }
    }

    // Optional failure must not close access to an otherwise ready experiment.
    {
      const ctx = await context();
      const page = await ctx.newPage();
      await page.route("**/assets/ai-assistant.js*", (route) => route.abort());
      await page.goto(`${origin}/after/memory.html`, { waitUntil: "load" });
      await ready(page);
      assert(await page.getByRole("button", { name: "下一页", exact: true }).isEnabled());
      await ctx.close();
    }

    // An absent session redirects promptly; a teacher service failure never grants entry.
    for (const teacherFailure of [false, true]) {
      const ctx = await browser.newContext();
      await ctx.route("**/*", (route) => route.request().url().startsWith(origin) ? route.continue() : route.abort());
      if (teacherFailure) await ctx.addInitScript(() => {
        window.BrainCloudBase = { getTeacherLoginState: async () => { throw new Error("TEST_UNAVAILABLE"); } };
      });
      const page = await ctx.newPage();
      await page.goto(`${origin}/after/index.html${teacherFailure ? "?role=teacher" : ""}`, { waitUntil: "commit" });
      if (teacherFailure) {
        await page.getByText("页面准备失败，请重新加载后再试。", { exact: true }).waitFor();
        assert.strictEqual(await page.locator("#welcomeUser").textContent(), "身份核验中");
      } else await page.waitForURL("**/login.html");
      await ctx.close();
    }

    // A critical download failure must expose recovery and preserve stored drafts.
    {
      const ctx = await context();
      const page = await ctx.newPage();
      await page.route("**/assets/platform-core.js", (route) => route.abort());
      await page.goto(`${origin}/after/memory.html`, { waitUntil: "load" });
      await page.getByText("页面准备失败，请重新加载后再试。", { exact: true }).waitFor();
      assert(await page.locator("#pageLoading").evaluate((node) => node.open));
      assert(await page.getByRole("button", { name: "重新加载", exact: true }).isVisible());
      assert(await page.evaluate(() => !!localStorage.getItem("studentSession")));
      await page.screenshot({ path: path.join(artifacts, "critical-failure-desktop.png") });
      await ctx.close();
    }

    // Slow-path UI, no automatic refresh, and small-screen layout.
    {
      const ctx = await context({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await page.goto(`${origin}/after/memory.html`, { waitUntil: "load" });
      await ready(page);
      await page.clock.install();
      await page.evaluate(() => window.BrainPageLoading.show("正在加载实验组件…"));
      await page.clock.fastForward(21000);
      assert(await page.getByText("已等待 21 秒", { exact: true }).isVisible());
      assert(await page.getByRole("button", { name: "重新加载", exact: true }).isVisible());
      const box = await page.locator("#pageLoading").boundingBox();
      assert(box.x >= 0 && box.x + box.width <= 390, "loading dialog overflows mobile viewport");
      await page.screenshot({ path: path.join(artifacts, "slow-loading-mobile.png") });
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
      assert(!await page.locator("#pageLoading").evaluate((node) => node.open));
      await ctx.close();
    }

    // Enter a real case, verify scoped prefetch, then return without leaving a disabled start button.
    {
      const ctx = await context();
      const page = await ctx.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${origin}/after/index.html`, { waitUntil: "load" });
      await ready(page);
      await page.locator(".scene--arrival [data-advance]").click();
      await page.locator(".scene--briefing [data-advance]").click();
      const card = page.locator('[data-case-id="memory"]');
      await card.click();
      await card.click();
      await page.locator(".case-intro-start").waitFor({ state: "visible" });
      const hints = await page.locator('link[rel="prefetch"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
      assert(hints.includes("memory.html") && hints.includes("assets/knowledge-post-memory.js"));
      assert(!hints.includes("nback.html"));
      for (let line = 0; line < 3; line += 1) await page.locator(".case-intro-start").click();
      const clickedAt = Date.now();
      await Promise.all([page.waitForURL("**/after/memory.html"), page.locator(".case-intro-start").click()]);
      await ready(page);
      results.push({ scenario: "case-click-to-ready", page: "memory.html", elapsedMs: Date.now() - clickedAt });
      // Exercise actual draft editing and refresh restoration via the existing page controls.
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      const answer = page.locator('#main [data-question-suffix="question"]');
      await answer.fill("加载回归检查：保存的研究问题");
      await answer.blur();
      await page.reload({ waitUntil: "load" });
      await ready(page);
      // This page intentionally resets its reading subpage on refresh; keep that existing behavior.
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      await page.getByRole("button", { name: "下一页", exact: true }).click();
      assert.strictEqual(await page.locator('#main [data-question-suffix="question"]').inputValue(), "加载回归检查：保存的研究问题");
      await page.screenshot({ path: path.join(artifacts, "restored-draft-desktop.png") });
      await page.goBack({ waitUntil: "commit" });
      await page.waitForFunction(() => location.pathname.endsWith("index.html") && !document.getElementById("pageLoading")?.open);
      if (page.url().endsWith("index.html") && await page.locator(".case-intro-start").isVisible()) {
        assert(await page.locator(".case-intro-start").isEnabled());
      }
      assert.deepStrictEqual(errors, []);
      await ctx.close();
    }
    fs.writeFileSync(path.join(artifacts, "results.json"), `${JSON.stringify({ synthetic: true, baselineRef: execFileSync("git", ["rev-parse", baselineRef], { cwd: root, encoding: "utf8" }).trim(), network: "local HTTP; selected optional scripts delayed 1500ms", results }, null, 2)}\n`);
    console.log(JSON.stringify(results, null, 2));
    console.log("Browser loading, slow/failure paths, case navigation, draft restore and mobile layout passed.");
  } finally {
    await browser.close();
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => server.close());
