"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "review.js"), "utf8");
const strategyResults = fs.readFileSync(path.join(__dirname, "..", "assets", "strategy-results.js"), "utf8");
const surveyAnswers = (length, value) => Object.fromEntries(Array.from({ length }, (_, index) => [`q${index + 1}`, value]));

function render(activity, experimentResults, cognitiveLoad = { q1: 8, q2: 10 }, fields = {}) {
  const root = { innerHTML: "", querySelector: () => ({}) };
  const document = { getElementById: (id) => id === "reviewRoot" ? root : null };
  const context = {
    document, URLSearchParams, Date,
    location: { search: `?archiveRender=1&activityType=${activity}` },
    BrainPlatform: {
      time: { formatBeijing: () => "2026/11/16 08:30:00 北京时间" },
      storage: { migrateScopedJson: (value) => value },
      identity: { readStudentSession: () => ({}) }
    },
    BrainExperimentIntegration: {
      resolveReportActivity: (id) => ({ id, caseNo: "案件01", caseTitle: "示例案件", activityName: "示例实验", reportType: "science", storageKey: id })
    }
  };
  context.window = context;
  vm.runInNewContext(strategyResults, context, { filename: "strategy-results.js" });
  vm.runInNewContext(source, context, { filename: "review.js" });
  const submission = {
    experimentId: activity, studentId: "student-1", studentName: "测试学生", className: "一班", groupName: "一组",
    answers: { ...fields, question_individual: "我的研究问题", hypothesis_individual: "我的假设", conclusion_individual: "我的结论" },
    experimentResults,
    knowledgeQuiz: { attempts: [{ score: 987, answers: { q1: "PRIVATE_QUIZ_ANSWER" } }] },
    surveys: {
      meta: surveyAnswers(5, 4), cognitiveLoad, inquiryParticipation: surveyAnswers(10, 3)
    }
  };
  assert.strictEqual(context.BrainReportArchive.render(submission), true);
  return { html: root.innerHTML, data: context.buildReviewData(activity, { ...experimentResults, fields: submission.answers }, submission) };
}

const memory = render("memory", { records: [
  { subject: "本人", runNumber: 1, length: 4, method: "顺背法", itemInterval: 1, materialType: "number", sequence: "1 2 3 4", expected: "1 2 3 4", answer: "1 2 3 4", isCorrect: true, finalCapacity: 4 },
  { subject: "组员", runNumber: 1, length: 8, method: "倒背法", itemInterval: 2, materialType: "letter", sequence: "A B C D E F G H", expected: "H G F E D C B A", answer: "H G F E D C B A", isCorrect: true, finalCapacity: 8 }
] });
assert.match(memory.html, /本案发现/);
assert.match(memory.html, /探究与数据/);
assert.match(memory.html, /证据与判断/);
assert.match(memory.html, /侦探小结/);
assert.match(memory.html, /有效次数/);
assert.doesNotMatch(memory.html, /class="science-chart"/);
assert.match(memory.html, /组内成绩/);
assert.match(memory.html, /逐次测试记录/);
assert.match(memory.html, /数字：1 2 3 4/);
assert.match(memory.html, /H G F E D C B A/);
assert.match(memory.html, /倒背法 · 2 秒\/项/);
assert.doesNotMatch(memory.html, /知识验证的分数、答案和解析不在学生报告中展示。/);
assert.match(memory.html, /知识验证[\s\S]*已完成/);
assert.doesNotMatch(memory.html, /PRIVATE_QUIZ_ANSWER|987/);
assert.doesNotMatch(memory.html, /绘制了结果图表/);
assert.strictEqual(memory.data.posttest.groups.length, 3);
assert(memory.data.posttest.groups.every((group) => group.complete));
assert.match(memory.html, /认知负荷 <small>自评量表 1–10/);
assert.match(memory.html, /学习材料难度<\/span><strong>8 \/ 10/);
assert.match(memory.html, /投入的心理努力<\/span><strong>10 \/ 10/);
const historical = render("memory", { records: [] }, {});
assert.strictEqual(historical.data.posttest.groups[1].complete, false);
assert.doesNotMatch(historical.html, /学习材料难度/);

const nback = render("nback", { testRuns: [
  { condition: "1-back", accuracy: 0 }, { condition: "2-back", accuracy: 80 }
] });
assert.match(nback.html, /width:0%/);
assert.match(nback.html, />0%<\/strong>/);
assert.strictEqual(nback.data.chartRows[0].sampleCount, 1);

const pair = (round, first, second) => [first, second].map((correctCount, index) => ({
  round, stage: index + 1, strategy: index ? "主动回忆" : "简单复述", itemCount: 6, correctCount,
  accuracy: Math.round(correctCount / 6 * 100)
}));
const strategies = render("strategies", { records: [...pair(1, 1, 3), ...pair(2, 4, 3)] });
assert.match(strategies.html, /已完成 2\/2 大轮/);
assert.match(strategies.html, /正确数差 \+2 题，回忆率差 \+33.3 个百分点/);
assert.match(strategies.html, /正确数差 -1 题，回忆率差 -16.7 个百分点/);
const times = { memorySeconds: 75, relaxSeconds: 30 };
assert.match(render("strategies", {}, undefined, times).html, /第一大轮记忆 75 秒、放松 30 秒，第二大轮记忆 75 秒、放松 30 秒/);
assert.match(render("strategies", {}, undefined, { ...times, round1MemorySeconds: 80, round2MemorySeconds: 90, round1RelaxSeconds: 35, round2RelaxSeconds: 45 }).html, /第一大轮记忆 80 秒、放松 35 秒，第二大轮记忆 90 秒、放松 45 秒/);
const mismatch = pair(1, 2, 5);
mismatch[0].measurementId = "incomplete";
const partial = render("strategies", { records: [...mismatch, ...pair(2, 0, 0)] });
assert.match(partial.html, /已完成 1\/2 大轮/);
assert.match(partial.html, /正确数差 0 题，回忆率差 0 个百分点/);
assert.doesNotMatch(partial.html, /正确数差 \+3/);

for (const activity of ["interference", "strategies"]) {
  const result = render(activity, { records: [] });
  assert.match(result.html, /侦探小结/);
  assert.match(result.html, /尚无可汇总的实验数据/);
}

console.log("Review report sections, chart scales, survey coverage and quiz privacy checks passed.");
