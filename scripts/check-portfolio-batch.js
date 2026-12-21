"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

async function checkBatch() {
  const ids = ["memory", "nback", "interference", "strategies"];
  const members = Array.from({ length: 39 }, (_, i) => {
    const studentId = String(39 - i);
    return { name: "示例" + studentId, studentId, group: "1", experiments: i ? ids : [], sourceIds: [studentId] };
  });
  const drawn = [];
  const ctx = { fillRect() {}, scale() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    fillText(value) { drawn.push(value); } };
  const canvas = { getContext: () => ctx, toBlob(done, type) { done(new Blob(["test-image"], { type })); } };
  const env = { window: {}, Blob, document: { createElement: () => canvas } };
  for (const file of ["assets/experiment-registry", "assets/strategy-results", "admin/portfolio-data",
    "admin/portfolio-sheets", "admin/portfolio-batch"]) {
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, "..", file + ".js"), "utf8"), env);
  }
  const calls = [];
  const call = async ({ action, studentIds, batchVersion }) => {
    if (action === "list") return { batchVersion: "v" };
    assert.strictEqual(batchVersion, "v");
    calls.push(studentIds.length);
    if (studentIds.length > 2) throw Error("BATCH_TOO_LARGE");
    const inquiries = studentIds.map(id => {
      const m = members.find(x => x.studentId === id);
      return { ...m, schemaVersion: 1, className: "A",
        sections: ids.map(id => ({ id, variables: {}, count: +m.experiments.includes(id), identityHold: m.withheld?.includes(id), sourceId: m.studentId })) };
    });
    return { inquiries, batchVersion };
  };
  const run = options => env.window.BrainPortfolioBatch.generate({
    call, className: "A", version: "v", members, signal: new AbortController().signal, progress() {}, ...options
  });
  const { file, missing, flagged } = await run();
  assert.deepStrictEqual(calls.slice(0, 2), [4, 2]);
  assert.strictEqual(missing, 4);
  assert.strictEqual(flagged, 38 * 4);
  assert.strictEqual(canvas.width, 1);
  assert.strictEqual(file.type, "application/pdf");
  assert.deepStrictEqual(drawn.filter(v => /^\d+$/.test(v) && +v >= 10 && +v <= 39),
    Array.from({ length: 60 }, (_, i) => String(10 + Math.floor(i / 2))));
  const body = Buffer.from(await file.arrayBuffer()).toString("latin1");
  assert(body.startsWith("%PDF-1.7") && body.includes("/DuplexFlipLongEdge") && body.includes("/Count 78 "));
  assert.strictEqual(body.match(/\/Type \/Page /g).length, 78);
  assert.strictEqual(body.match(/\/MediaBox \[0 0 595\.2756 841\.8898\]/g).length, 78);
  const start = Number(body.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  const xref = body.slice(start).split("\n");
  assert.strictEqual(xref[0], "xref");
  for (let id = 1; id < 3 + 78 * 3; id++) {
    assert(body.startsWith(id + " 0 obj\n", Number(xref[id + 2].slice(0, 10))));
  }
  drawn.length = 0;
  for (let n = 40; n <= 43; n++) {
    members.push({ studentId: String(n), name: "示例" + n, group: "1", experiments: [],
      sourceIds: [String(n)], withheld: n === 43 ? ["memory"] : [] });
  }
  members[1].withheld = ["nback"];
  const full = await run();
  assert.strictEqual(full.missing, 19);
  assert.strictEqual(full.flagged, 38 * 4 + 1);
  assert.strictEqual(drawn.filter(v => v === "身份待核").length, 1);
  assert.strictEqual(drawn.filter(v => v === "未提交").length, 19);
  assert.strictEqual(drawn.filter(v => v === "示例43").length, 2);
  assert.strictEqual((await full.file.text()).match(/\/Type \/Page /g).length, 86);
  await assert.rejects(run({ members: members.slice(-1), call: async req => {
    const data = await call(req);
    if (data.inquiries) delete data.inquiries[0].sections[0].identityHold;
    return data;
  } }), /STALE/);
  const controller = new AbortController();
  await assert.rejects(run({ signal: controller.signal, progress() { controller.abort(); } }), /CANCELLED/);
  await assert.rejects(run({ members: [members[0], members[0]] }), /STALE/);
  await assert.rejects(run({ members: members.slice(0, 2), call: async req => {
    const response = await call(req);
    response.inquiries?.reverse();
    return response;
  } }), /STALE/);
  await assert.rejects(run({ members: members.slice(0, 1), call: req =>
    req.action === "list" ? { batchVersion: "changed" } : call(req) }), /STALE/);
  await assert.rejects(run({ call: async () => { throw Error("FORBIDDEN"); } }), /FORBIDDEN/);
  canvas.toBlob = done => done(null);
  await assert.rejects(run({ members: members.slice(0, 1) }), /CANVAS_FAILED/);
}

module.exports = checkBatch;
if (require.main === module) checkBatch().then(() => console.log("Portfolio batch checks passed."));
