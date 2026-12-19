"use strict";

const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const assert = require("node:assert/strict");

const context = { window: {} };
for (const file of ["assets/experiment-registry.js", "assets/strategy-results.js", "admin/portfolio-data.js", "admin/portfolio-sheets.js"]) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), context);
}

function sample() {
  const record = (id, question, hypothesis, variables, trials, conclusion) => ({
    id, count: 1, question, hypothesis, variables, trials, conclusion
  });
  const memory = [5, 7, 6].map((finalCapacity, i) => ({
    runId: "span" + i, method: "顺背法", material: "数字", finalCapacity
  }));
  const working = [16, 12, 8].flatMap((correct, i) => Array.from({ length: 20 }, (_, n) => ({
    runId: "run" + i, conditionLabel: "N=" + (i + 2) + "，关卡数=20", stimulusType: "图形",
    recordType: n < i + 2 ? "observe" : "answer", isCorrect: n - i - 2 < correct
  })));
  const interference = [5, 3, 6, 3].map((score, i) => ({
    measurementId: "pair" + Math.floor(i / 2), round: i % 2 + 1, score, fullScore: 6,
    condition: i % 2 ? "高相似干扰" : "低相似干扰", materialType: "双字词", difficultyLabel: "初级"
  }));
  const strategies = [3, 5, 4, 5].map((correctCount, i) => ({
    measurementId: "plan" + Math.floor(i / 2), round: Math.floor(i / 2) + 1, stage: i % 2 + 1,
    strategy: ["简单复述", "主动回忆", "简单复述", "情景关联"][i],
    materialTypeLabel: i < 2 ? "英文单词" : "四字成语", itemCount: 6, correctCount
  }));
  return context.window.BrainInquiryPortfolio.build({
    schemaVersion: 1, studentId: "S-001", name: "示例同学", className: "体验班", group: "03",
    sections: [
      record("memory", "按顺序回忆数字时，我一次能记住多少个数字？", "我猜自己一次能记住 6 个数字。",
        { independent: "数字序列的长度", dependent: "能正确顺背的最长序列长度", control: "数字的呈现速度和回忆方式" },
        memory, "我三次分别记住了 5、7、6 个数字。即使用同一种方法，每次能记住的数量也会有变化。"),
      record("nback", "需要和更早出现的图形作比较时，我的判断还会一样准确吗？", "N 越大，我越容易把要比较的图形记混，正确率会下降。",
        { independent: "N 的大小", dependent: "判断正确率", control: "图形类型、关卡数量和作答时间" },
        working, "从 2-back 到 4-back，我的正确率从 89% 降到 50%。这几轮的数据支持我的假设。"),
      record("interference", "新学的词和之前的词越相似，我就越容易忘记之前的词吗？", "两组词越相似，我在回忆时就越容易混淆。",
        { independent: "材料相似性", dependent: "回忆得分和正确率", control: "材料数量、记忆时间和干扰时间" },
        interference, "两次测量中，高相似干扰后我都只想起了 3 个词，比低相似干扰后分别少了 2 个和 3 个。"),
      record("strategies", "相比简单复述，主动回忆和情景关联能让我记住更多内容吗？",
        "主动回忆能帮我记住更多英文单词。把成语放进具体情景里，也能帮助我回忆。",
        { independent: "记忆策略", dependent: "正确个数和回忆率", control: "同一大轮的材料类型、题数和难度配置", fromDesign: true },
        strategies, "与简单复述相比，我用主动回忆多记住了 2 个单词，用情景关联多记住了 1 个成语。两轮用的材料不同，还不能判断哪种策略更好。")
    ]
  });
}

const { layout } = context.window.BrainPortfolioSheets;
const profile = sample();
const pages = layout(profile);
assert.equal(pages.length, 2);
for (const [i, page] of pages.entries()) {
  assert(Math.abs(page.width / page.height - 210 / 297) < 1e-6);
  assert.deepEqual(Array.from(page.items.filter(o => o.value?.startsWith("CASE ")), o => o.value),
    i ? ["CASE 03", "CASE 04"] : ["CASE 01", "CASE 02"]);
  for (const v of [profile.studentId, profile.name, profile.className, profile.group]) {
    assert(page.items.some(o => o.value === v));
  }
  assert(page.items.every(o => o.x >= 35 && o.x <= page.width - 35 && o.y >= 30 && o.y <= page.height - 25));
  assert(page.items.every(o => !o.size || o.size >= 9));
}
const trial = sample();
trial.sections[0].count = 0;
trial.sections[1].conclusion = "";
trial.sections[1].groupConclusion = "小组观点";
trial.sections[1].reflection = "不可打印的反思";
trial.sections[3].runs.push(trial.sections[3].runs[0]);
const output = JSON.stringify(layout(trial));
for (const marker of ["未提交", "未填写", "小组观点", "重测", "先测减后测", "策略减复述"]) assert(output.includes(marker));
assert(!output.includes("不可打印的反思"));
trial.sections[1].hypothesis = "长文".repeat(2000);
assert.throws(() => layout(trial), /仍超出一页/);
module.exports = pages;
if (require.main === module) console.log("Portfolio sheet layout checks passed.");
