"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const pages = ["index.html", "pretest.html", "memory.html", "nback.html", "interference.html", "strategies.html", "poster.html", "detective-duel.html"];

let now = 0;
let interval;
const events = {};
const parts = {};
function element() {
  return {
    hidden: false, open: false, textContent: "", isConnected: false,
    setAttribute() {}, addEventListener(name, callback) { this[name] = callback; },
    querySelector(selector) { return parts[selector] ||= element(); },
    showModal() { this.open = true; }, close() { this.open = false; }
  };
}
const dialog = element();
const document = {
  head: { appendChild() {} }, body: { prepend(node) { node.isConnected = true; } },
  createElement: (tag) => tag === "dialog" ? dialog : element()
};
let reloads = 0;
const window = {
  addEventListener(name, callback) { events[name] = callback; },
  clearInterval() { interval = null; }, setInterval(callback) { interval = callback; return 1; },
  location: { reload() { reloads += 1; } },
  requestAnimationFrame(callback) { callback(); }, setTimeout(callback) { callback(); }
};
vm.runInNewContext(read("assets/page-loading.js"), {
  window, document, performance: { now: () => now, mark() {} }
});
const loading = window.BrainPageLoading;
assert(dialog.open, "loading must block interaction until explicit readiness");
now = 3000; interval();
assert(parts[".loading-time"].textContent.includes("3"));
now = 8000; interval();
assert(!parts[".loading-help"].hidden);
now = 20000; interval();
assert(!parts[".loading-actions"].hidden);
assert.strictEqual(reloads, 0, "slow loading must never automatically refresh or clear drafts");
loading.ready();
assert(!dialog.open && interval === null);
assert.strictEqual(loading.getTimings().readyMs, 20000);
events.error({ target: window });
assert(!dialog.open, "optional errors after core readiness must not cover the experiment");
loading.navigate("memory.html", "记忆容量调查");
assert(dialog.open && window.location.href === "memory.html");
events.pageshow({ persisted: true });
assert(!dialog.open && interval === null, "back/forward cache restore must dismiss navigation loading");

// A critical startup failure stays failed even if a later script calls ready.
const failureWindow = { ...window, addEventListener(name, callback) { events[name] = callback; } };
vm.runInNewContext(read("assets/page-loading.js"), {
  window: failureWindow, document, performance: { now: () => now, mark() {} }
});
events.error({ target: { tagName: "SCRIPT", defer: false } });
failureWindow.BrainPageLoading.ready();
assert(dialog.open && !parts[".loading-actions"].hidden);
assert(parts[".loading-stage"].textContent.includes("失败"));

const resourceWindow = {};
vm.runInNewContext(read("assets/experiment-registry.js"), { window: resourceWindow });
const hints = [];
let saveData = false;
vm.runInNewContext(read("assets/case-resources.js"), {
  window: resourceWindow,
  navigator: { connection: { get saveData() { return saveData; } } },
  document: {
    querySelector(selector) { return hints.find((link) => selector.includes(`"${link.href}"`)); },
    createElement: () => ({}), head: { appendChild: (link) => hints.push(link) }
  }
});
for (const page of pages) {
  const html = read(page);
  assert(html.indexOf("data-inline-loading") < html.indexOf("<style>"), `${page}: loading must start before styles and critical downloads`);
  assert(html.includes("BrainPageLoading") && html.includes(".ready()"), `${page}: readiness must be explicit`);
  if (page === "index.html") continue;
  const entry = resourceWindow.BrainExperimentRegistry.entries.find((item) => item.route === page);
  const resources = resourceWindow.BrainCaseResources.resourcesFor(entry.id);
  const critical = [...html.matchAll(/<script\b([^>]*?)src="([^"]+)"[^>]*>/g)]
    .filter((match) => !/\bdefer\b/.test(match[1]) && match[2] !== "assets/page-loading.js")
    .map((match) => match[2]);
  const styles = [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((match) => match[1]);
  for (const file of [...critical, ...styles]) assert(resources.includes(file), `${page}: prefetch misses ${file}`);
  for (const file of resources) assert(fs.existsSync(path.join(root, file.split("?")[0])), `missing prefetch file: ${file}`);
  assert(resources.includes(page));
}
resourceWindow.BrainCaseResources.prefetch("memory");
const count = hints.length;
assert(count > 1 && !hints.some((link) => link.href === "nback.html"));
resourceWindow.BrainCaseResources.prefetch("memory");
assert.strictEqual(hints.length, count, "prefetch must not duplicate requests");
saveData = true;
resourceWindow.BrainCaseResources.prefetch("nback");
assert.strictEqual(hints.length, count, "save-data must disable prefetch");
console.log("Loading readiness, failure, elapsed time, cache restore and seven-case prefetch checks passed.");
