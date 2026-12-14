const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "strategies.html"), "utf8").replace(/\r\n/g, "\n");

function sliceBetween(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert(start >= 0 && end > start, `无法提取代码片段：${startMarker}`);
  return source.slice(start, end);
}

const materialSource = sliceBetween("function createMaterial", "const MEMORY_STRATEGIES");
const selectionSource = sliceBetween("function getRecordMaterialDetails", "function runPhase");
const recallNormalization = sliceBetween("function normalizeRecallValue", "function scoreRecall");
const storage = new Map();
const context = {
  state: { studentId: "student-1", records: [], attemptHistory: [] },
  MATERIAL_USAGE_STORAGE_KEY: "material-usage-test",
  localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  getAttemptHistoryKey: (record) => record.runId
};
vm.createContext(context);
vm.runInContext(`${materialSource}\n${selectionSource}\n${recallNormalization}\nthis.bank = materialBank;`, context);

const bank = context.bank;
const allItems = [];
const levels = ["low", "mid", "high"];
for (const type of ["word", "poem", "idiom"]) {
  const content = new Set();
  for (const difficulty of levels) {
    assert.strictEqual(bank[type][difficulty].length, 32, `${type}.${difficulty} 必须有32项材料`);
    for (const item of bank[type][difficulty]) {
      assert.deepStrictEqual(Object.keys(item), ["id", "type", "difficulty", "display", "answer"], `${item.id} 字段形状发生变化`);
      assert.strictEqual(item.type, type);
      assert.strictEqual(item.difficulty, difficulty);
      for (const key of context.getMaterialKeys(item.answer, type)) {
        assert(!content.has(key), `${type} 题库内容或诗句重复：${key}`);
        content.add(key);
      }
      allItems.push(item);
    }
  }
}
assert.strictEqual(allItems.length, 288, "候选材料总数必须为288项");
assert.strictEqual(new Set(allItems.map((item) => item.id)).size, 288, "材料ID必须全局唯一");

const englishLengths = { low: [3, 5], mid: [5, 7], high: [6, 10] };
for (const difficulty of ["low", "mid", "high"]) {
  const [min, max] = englishLengths[difficulty];
  for (const item of bank.word[difficulty]) {
    assert(/^[a-z]+$/.test(item.answer), `${item.id} 必须是单个英文词`);
    assert(item.answer.length >= min && item.answer.length <= max, `${item.id} 不符合英文长度梯度`);
    assert(item.display.startsWith(`${item.answer} `), `${item.id} 必须保留中文释义`);
  }
}
for (const banned of ["circumference", "photosynthesis", "mitochondrion", "electromagnetism", "metamorphosis", "renaissance", "biodiversity"]) {
  assert(!source.includes(`${banned} `), `仍含旧专业词：${banned}`);
}

const poemFormats = {
  low: /^\p{Script=Han}{5}。$/u,
  mid: /^\p{Script=Han}{7}。$/u,
  high: /^(?:\p{Script=Han}{5}，\p{Script=Han}{5}|\p{Script=Han}{7}，\p{Script=Han}{7})。$/u
};
for (const difficulty of levels) {
  for (const item of bank.poem[difficulty]) {
    assert(poemFormats[difficulty].test(item.display), `${item.id} 不符合该难度的分句数量或字数`);
    assert.strictEqual(item.display, item.answer, `${item.id} 应只要求回忆画面中呈现的诗句`);
  }
}
for (const banned of ["潋滟", "烟渚", "蓑笠", "姑苏", "万仞", "羌笛", "岐王", "崔九", "屐齿", "柴扉", "风簸", "茱萸", "泗水滨", "瑟瑟"]) {
  assert(!bank.poem.low.concat(bank.poem.mid, bank.poem.high).some((item) => item.answer.includes(banned)), `仍含高知识负荷诗词表达：${banned}`);
}

for (const difficulty of levels) {
  for (const item of bank.idiom[difficulty]) {
    assert(/^\p{Script=Han}{4}$/u.test(item.answer), `${item.id} 必须是四个汉字`);
    assert.strictEqual(item.display, item.answer, `${item.id} 只应呈现成语本身`);
  }
}

const plan = { difficultyCounts: { low: 2, mid: 2, high: 2 } };
const usage = [];
const firstSixteen = [];
for (let index = 0; index < 16; index += 1) {
  const selected = context.selectMaterialsForPlan(bank.word, plan, usage);
  assert.strictEqual(selected.length, 6, "每次模拟应抽取6项");
  assert.strictEqual(new Set(selected.map((item) => item.id)).size, 6, "同次抽取不得重复");
  firstSixteen.push(selected);
  usage.push({ itemIds: selected.map((item) => item.id) });
}
assert.strictEqual(new Set(firstSixteen.flat().map((item) => item.id)).size, 96, "材料未耗尽前不得重复");

const afterExhaustion = context.selectMaterialsForPlan(bank.word, plan, usage);
const previousIds = new Set(firstSixteen.at(-1).map((item) => item.id));
assert(afterExhaustion.every((item) => !previousIds.has(item.id)), "耗尽回退时不应连续重复上一轮材料");
for (const difficulty of ["low", "mid", "high"]) {
  const oldestIds = new Set(firstSixteen[0].filter((item) => item.difficulty === difficulty).map((item) => item.id));
  assert(afterExhaustion.filter((item) => item.difficulty === difficulty).every((item) => oldestIds.has(item.id)), `${difficulty} 未优先回退到最久未使用材料`);
}

for (const type of ["word", "poem", "idiom"]) {
  const fullPlan = { materialType: type, difficultyCounts: { low: 8, mid: 8, high: 8 } };
  context.state.records = [];
  context.state.attemptHistory = [];
  const history = { schemaVersion: 1, studentId: context.state.studentId, usage: [] };
  context.recordGeneratedMaterials(history, type, Object.values(bank[type]).flat());
  function runRound(round) {
    const excluded = context.getOtherRoundMaterialKeys(round, type);
    const stages = [1, 2].map((stage) => {
      const itemDetails = context.pickMaterials(fullPlan, excluded);
      for (const level of levels) assert.strictEqual(itemDetails.filter((item) => item.difficulty === level).length, 8);
      const record = { round, stage, materialType: type, itemDetails, runId: `${round}-${stage}`, studentId: context.state.studentId };
      return record;
    });
    context.state.records = context.state.records.filter((record) => record.round !== round).concat(stages);
    context.state.attemptHistory.push(...stages);
    return stages;
  }
  function assertUnique(stages) {
    const keys = stages.flatMap((stage) => Array.from(stage.itemDetails).flatMap((item) => Array.from(context.getMaterialKeys(item.answer, type))));
    assert.strictEqual(new Set(keys).size, keys.length, `${type} 的两大轮最多可抽 96 道，且内容不能重复`);
  }
  const firstRound = runRound(1);
  const secondRound = runRound(2);
  assertUnique([...firstRound, ...secondRound]);
  assertUnique([...runRound(1), ...secondRound]);
}

context.state.records = [{ round: "1", materialType: "poem", items: "低头思故乡。；飞流直下三千尺，疑是银河落九天。；燕山月似钩。" }];
const remainingPoems = context.getAvailableMaterials("poem", context.getOtherRoundMaterialKeys(2, "poem"));
assert.strictEqual(remainingPoems.high.length, 30, "旧记录仅保存摘句时，也要排除含相同诗句的整首诗");
assert.strictEqual(remainingPoems.low.length, 31, "难度调整后仍要排除旧记录中已经出现过的同一首诗");
context.state.records = [{ round: 1, materialType: "word", items: "book 书本；chair 椅子" }];
const remainingWords = context.getAvailableMaterials("word", context.getOtherRoundMaterialKeys(2, "word"));
assert.strictEqual(remainingWords.low.length, 30, "旧记录无题目明细时应按英文单词排除");

assert(storage.has(context.MATERIAL_USAGE_STORAGE_KEY), "抽取的材料应立即登记");
const resetLine = source.split("\n").find((line) => line.includes('document.getElementById("resetBtn")')) || "";
assert(resetLine.includes("removeItem(STORAGE_KEY)"), "重置逻辑应继续清理实验状态");
assert(!resetLine.includes("MATERIAL_USAGE_STORAGE_KEY"), "重置实验状态不得清除材料使用历史");
assert(!sliceBetween("const defaultState", "let state = loadState()").includes("materialUsage"), "不得向实验状态增加材料历史字段");

console.log("Experiment 4 material checks passed: 288 items, four disjoint stages per material type, and legacy history fallback.");
