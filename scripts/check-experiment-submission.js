"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "experiment-submission.js"), "utf8");
const store = new Map();
const documentListeners = {};
const acknowledgedEvents = [];
const session = { studentId: "s-1", sessionToken: "token", name: "Student" };
const context = {
  structuredClone,
  AbortController,
  setTimeout,
  clearTimeout,
  fetch: async () => ({ ok: true, json: async () => ({ ok: true, code: "STORED" }) }),
  localStorage: { getItem: (key) => store.get(key) || null, setItem: (key, value) => store.set(key, value) },
  addEventListener() {},
  CustomEvent: class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options && options.detail; }
  },
  document: {
    addEventListener(name, listener) { (documentListeners[name] ||= []).push(listener); },
    dispatchEvent(event) {
      acknowledgedEvents.push(event);
      for (const listener of documentListeners[event.type] || []) listener(event);
    }
  },
  BrainExperimentRegistry: { get: (id) => ({ id, label: id === "screening" ? "Screening" : "Memory", kind: id === "screening" ? "screening" : "experiment" }) },
  BrainExperimentIntegration: { resolveSourceModule: (_source, pathName) => pathName.includes("memory") ? "memory" : "" },
  BrainAIChat: { readLogs: () => [{ path: "/memory.html", failed: false }, { path: "/memory.html", failed: true }] },
  BrainKnowledgeAssessment: {
    normalizeTimeline: (value) => value || { schemaVersion: 2, T0: null, T1: null, T2: null, T3: null, T4: null, T5: null }
  },
  BrainPlatform: {
    config: { endpoints: { saveExperimentSubmission: "/save", getLatestExperimentSubmission: "/latest" }, storageKeys: { submissionOutbox: "submission-outbox" } },
    identity: { readStudentSession: () => session },
    storage: { scopedKey: (key) => `${key}::student:s-1` }
  }
};
context.window = context;
vm.runInNewContext(source, context, { filename: "experiment-submission.js" });

const state = {
  studentId: "s-1",
  fields: { question: "Q", reflection_individual: "R" },
  records: [{ runId: "r1", raw: true }],
  attemptHistory: [{ runId: "r1" }],
  surveys: { postMeta: { q1: 4 }, cognitiveLoad: { q1: 6 }, inquiryParticipation: { q1: 5, q10: 4, attentionPosition: 3 } },
  knowledgeQuiz: { history: [{ attemptNumber: 1, score: 80, correctCount: 8, totalCount: 10, accuracy: 80, answers: { q1: "A" }, questionSnapshot: [{ id: "q1", question: "提交时题目", options: { A: "选项A" }, answer: "A" }], submittedAt: "2026-08-03T00:00:00.000Z" }, { attemptNumber: 2, score: 100, correctCount: 10, totalCount: 10, accuracy: 100, answers: { q1: "B" }, submittedAt: "2026-08-03T01:00:00.000Z" }] }
};

const built = context.BrainExperimentSubmission.build({ experimentId: "memory", state, submissionTime: "2026-08-03T02:00:00.000Z" });
assert.strictEqual(built.schemaVersion, 2);
assert.strictEqual(built.answers.question, "Q");
assert.strictEqual(built.experimentResults.records[0].raw, true);
assert.strictEqual(built.experimentResults.attemptHistory[0].runId, "r1");
assert.strictEqual(built.knowledgeQuiz.attempts.length, 1);
assert.strictEqual(built.knowledgeQuiz.firstScore, 80);
assert.strictEqual(built.knowledgeQuiz.bestScore, 80);
assert.strictEqual(built.knowledgeQuiz.finalScore, 80);
assert.strictEqual(built.knowledgeQuiz.attempts[0].questionSnapshot[0].question, "提交时题目");
assert.strictEqual(built.surveys.meta.q1, 4);
assert.strictEqual(built.surveys.inquiryParticipation.q10, 4);
assert.strictEqual(built.surveys.inquiryParticipation.attentionPosition, 3);
assert.strictEqual(built.reflections.reflection_individual, "R");
assert.strictEqual(built.aiSummary.usageCount, 1);
assert.strictEqual(built.knowledgeAssessment.schemaVersion, 2);

const duel = context.BrainExperimentSubmission.build({ experimentId: "duel", submissionId: "duel|s-1|run-1",
  state: { studentId: "s-1", duelDataVersion: 1, formId: 9, completedRounds: [{ round: 1, trials: [
    { itemId: "W01", recognitionReactionMs: 456, correctBeforeWithdrawal: true, correctAfterWithdrawal: null }
  ] }] } });
assert.strictEqual(duel.submissionId, "duel|s-1|run-1");
assert.strictEqual(duel.experimentResults.duelDataVersion, 1);
assert.strictEqual(duel.experimentResults.completedRounds[0].trials[0].recognitionReactionMs, 456);
const saveFunction = { exports: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "cloudfunctions", "saveExperimentSubmission", "index.js"), "utf8"), {
  exports: saveFunction.exports,
  require: (name) => name === "crypto" ? require("crypto") : {
    SYMBOL_CURRENT_ENV: "test",
    init: () => ({ database: () => ({ collection: () => ({}) }) })
  }
});
assert.strictEqual(saveFunction.exports.__test.validSubmission(duel, "s-1"), true, "对决页面提交须通过服务端校验");

const screening = context.BrainExperimentSubmission.build({
  experimentId: "screening",
  state: { studentId: "s-1", answers: { q1: 4 }, knowledgePretest: { submitted: true } },
  submissionTime: "2026-08-03T02:30:00.000Z"
});
assert.strictEqual(screening.answers.q1, 4);
assert.strictEqual(screening.experimentResults.knowledgePretest.submitted, true);

context.BrainExperimentSubmission.submit({ experimentId: "memory", state, submissionTime: "2026-08-03T02:00:00.000Z" }).then((result) => {
  assert.strictEqual(result.ok, true);
  assert.strictEqual(result.queued, false);
  assert.strictEqual(acknowledgedEvents.length, 1);
  assert.strictEqual(acknowledgedEvents[0].type, "experiment-submission:acknowledged");
  assert.strictEqual(acknowledgedEvents[0].detail.experimentId, "memory");
  assert.strictEqual(acknowledgedEvents[0].detail.submissionId, result.submissionId);
  return context.BrainExperimentSubmission.submit({ experimentId: "memory", state, submissionTime: "2026-08-03T02:00:00.000Z" })
    .then(() => {
      assert.strictEqual(acknowledgedEvents.length, 1, "the same submission must only emit one acknowledgement");
    });
}).then(async () => {
  const originalFetch = context.fetch;
  const originalSetTimeout = context.setTimeout;
  const originalClearTimeout = context.clearTimeout;
  context.setTimeout = (callback) => { callback(); return 1; };
  context.clearTimeout = () => {};
  context.fetch = async (_url, options) => {
    assert.strictEqual(options.signal.aborted, true);
    throw new Error("aborted");
  };
  const timedOut = await context.BrainExperimentSubmission.submit({
    experimentId: "memory", state, submissionTime: "2026-08-03T03:00:00.000Z"
  });
  assert.strictEqual(timedOut.code, "NETWORK_TIMEOUT");
  assert.strictEqual(timedOut.queued, true);
  context.setTimeout = originalSetTimeout;
  context.clearTimeout = originalClearTimeout;
  context.fetch = async (_url, options) => {
    assert.strictEqual(JSON.parse(options.body).submission.submissionId, timedOut.submissionId);
    return { ok: true, json: async () => ({ ok: true, code: "DUPLICATE" }) };
  };
  const recovered = await context.BrainExperimentSubmission.submit({
    experimentId: "memory", state, submissionTime: "2026-08-03T04:00:00.000Z"
  });
  assert.strictEqual(recovered.ok, true);
  assert.strictEqual(recovered.queued, false);
  assert.strictEqual(recovered.submissionId, timedOut.submissionId);
  context.fetch = originalFetch;
  context.localStorage.setItem = () => { throw new Error("Storage quota exceeded"); };
  let sent = false;
  context.fetch = async () => {
    sent = true;
    return { ok: true, json: async () => ({ ok: false, code: "INVALID_SUBMISSION", retryable: false }) };
  };
  const rejected = await context.BrainExperimentSubmission.submit({ experimentId: "duel", submissionId: "duel|s-1|quota-test", state: { studentId: "s-1" } });
  assert.strictEqual(sent, true, "local storage failure must not block the server request");
  assert.strictEqual(rejected.code, "INVALID_SUBMISSION");
  assert.strictEqual(rejected.localSaveFailed, true);
  assert.strictEqual(rejected.queued, false);
  context.fetch = originalFetch;
}).then(() => {
  const saveSource = fs.readFileSync(path.join(__dirname, "..", "cloudfunctions", "saveExperimentSubmission", "index.js"), "utf8");
  const getSource = fs.readFileSync(path.join(__dirname, "..", "cloudfunctions", "getLatestExperimentSubmission", "index.js"), "utf8");
  const adminSource = fs.readFileSync(path.join(__dirname, "..", "cloudfunctions", "getExperimentSubmissionsAdmin", "index.js"), "utf8");
  assert.match(saveSource, /experiment_submissions/);
  assert.match(getSource, /experimentRecords/);
  assert.match(adminSource, /Promise\.all/);
  console.log("Experiment submission normalization, acknowledgement and compatibility checks passed.");
}).catch((error) => { console.error(error); process.exitCode = 1; });
