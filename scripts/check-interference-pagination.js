"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "interference.html"), "utf8");

function sliceBetween(start, end) {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert(startIndex >= 0 && endIndex > startIndex, `missing section: ${start}`);
  return source.slice(startIndex, endIndex);
}

assert(source.includes("const stepPageIndexes = Object.create(null)"), "page indexes must be session-only state");
assert(!sliceBetween("const defaultState =", "let state = loadState()").includes("stepPageIndexes"), "page indexes must not be persisted");
assert(source.includes('window.setTimeout(finish, 150)'), "page transition must use 150ms timing");
assert(source.includes('prefers-reduced-motion: reduce'), "reduced-motion support is required");
assert(source.includes('question: renderPagedQuestionStep'), "question step must use pagination");
assert(source.includes("question: 3"), "question pagination must contain three pages after merging reading and classification");
const question = sliceBetween("function renderPagedQuestionStep()", "function renderQuestionStep()");
assert(question.includes('className: "question-page-material"') && question.includes("question-materials-combined"), "the two reading materials must share one page");
for (const title of ["材料一：记忆材料的顺序", "材料二：记忆材料的相似性"]) {
  assert(question.includes(`<h4>${title}</h4>`), `reading card must show ${title}`);
}
assert(!question.includes("<h4>材料三</h4>") && !question.includes("情绪会影响"), "emotion must not appear in the active reading materials");
assert((question.match(/className: "question-page-material"/g) || []).length === 1, "reading materials must not render as separate pages");
assert(!question.includes('title: "科学探究案例"') && !question.includes("renderInquiryCases()"), "question pagination must not contain an inquiry-cases page");
assert(question.lastIndexOf('renderInquiryScaffold("question")') > question.indexOf('title: "提出研究问题"'), "research-question prompts must appear at the bottom of the final question page");
const materialExamples = sliceBetween("const MATERIAL_EXAMPLES =", "const defaultState =");
const materialChecks = sliceBetween("function getMaterialExampleError()", "function renderPagedQuestionStep()");
const materialFields = {};
const buttons = { stepNextPage: {}, materialExampleFeedback: { textContent: "" } };
let materialSaves = 0;
const pageChanges = [];
const questionContext = {
  state: { fields: materialFields, currentStep: 0, maxUnlockedStep: 0 },
  escapeHtml: String,
  selected: (field, value) => materialFields[field] === value ? "selected" : "",
  saveState: () => { materialSaves += 1; },
  renderPagedStep: (_, pages) => pages,
  getStepPageCount: () => 3,
  getStepPageIndex: () => 1,
  changeStepPage: (...args) => pageChanges.push(args),
  document: { getElementById: (id) => buttons[id] },
  isDeveloperMode: () => false,
  isSurveyStepComplete: () => true,
  hasText: Boolean
};
buttons.stepNextPage.addEventListener = (_, listener) => { buttons.stepNextPage.click = listener; };
const questionNavigation = sliceBetween("function bindPagedStepEvents(stepId)", "function getMaterialExampleError()");
vm.runInNewContext(`${materialExamples}\n${materialChecks}\n${question}\n${questionNavigation}\n${sliceBetween("function validateStep(stepId)", "function renderProgress()")}`, questionContext);
const questionPages = vm.runInNewContext('renderPagedQuestionStep()', questionContext);
assert.deepStrictEqual(Array.from(questionPages, (page) => page.title), ["生活中的长时记忆干扰", "阅读材料：长时记忆的两种干扰因素", "提出研究问题"]);
assert.strictEqual(questionPages[1].nextLabel, "确定");
const materialHtml = questionPages[1].content();
assert.strictEqual(new Set(Array.from(materialHtml.matchAll(/<select data-field="([^"]+)"/g), (match) => match[1])).size, 6);
assert.strictEqual(questionPages[1].content(), materialHtml, "re-rendering must keep the same example order");
assert.strictEqual(materialSaves, 1, "example order must be saved when generated");
vm.runInNewContext('bindPagedStepEvents("question")', questionContext);
buttons.stepNextPage.click();
assert.match(buttons.materialExampleFeedback.textContent, /先为六个例子/);
assert.deepStrictEqual(pageChanges, []);
Object.assign(materialFields, {
  materialExamplePhone: "前摄干扰",
  materialExamplePoems: "倒摄干扰",
  materialExampleExercise: "倒摄干扰",
  materialExampleEnglish: "相似性",
  materialExampleCharacters: "相似性",
  materialExampleLunch: "倒摄干扰",
  questionFactor: "材料相似性"
});
buttons.stepNextPage.click();
assert.match(buttons.materialExampleFeedback.textContent, /判断有误/);
assert.deepStrictEqual(pageChanges, []);
assert.strictEqual(vm.runInNewContext('validateStep("question")', questionContext), false);
materialFields.materialExampleLunch = "相似性";
assert.match(questionPages[1].content(), /value="相似性" selected/);
buttons.stepNextPage.click();
assert.deepStrictEqual(pageChanges, [["question", 2, 3]]);
assert.strictEqual(vm.runInNewContext('validateStep("question")', questionContext), true);
questionContext.state.fields = { questionFactor: "材料相似性", materialFactors: "历史填写内容" };
questionContext.state.maxUnlockedStep = 1;
assert.strictEqual(vm.runInNewContext('validateStep("question")', questionContext), true, "existing stage unlocks must remain available");
assert(source.includes('plan: renderPagedPlanStep'), "plan step must use pagination");
assert(source.includes('evidence: renderPagedEvidenceStep'), "evidence step must use pagination");

const plan = sliceBetween("function renderPagedPlanStep()", "function renderPlanStep()");
assert(plan.includes("探究新学习内容是否会干扰旧知识的记忆。两种条件需要保持记忆材料难度与测试方式一致。") && plan.includes("如果两种条件得分差别不大，可以检查材料难度和干扰强度是否合适。"), "first material page wording must remain unchanged");
assert(!plan.includes("情绪干扰") && !plan.includes('data-field="emotionCondition"'), "emotion plan page and control must be removed");
assert(plan.includes('data-plan-variable="${kind}"') && plan.includes('data-plan-variable="controlOther"'), "variable design must use choices and an other field");
assert(!plan.includes('data-field="independentVariablePlan"') && !plan.includes('data-field="factor"'), "plan must not repeat free text and factor dropdown controls");
assert(!plan.includes("interferenceStagePlan") && !plan.includes("请补充干扰阶段参与者需要做的事情"), "removed interference-stage prompt must not render");
assert(!plan.includes("参与者编号") && !plan.includes("固定材料条件数"), "removed plan parameters must not render");
assert(source.includes("plan: 5"), "plan pagination must contain five pages");
assert(source.includes('if (!hasCompletePlanVariables()) return 1;') && source.includes('editEvidencePlan(1);'), "plan corrections must return to variable design after the introduction");
assert(source.includes('const PLAN_FACTORS = ["倒摄干扰", "材料相似性"]'), "only two factors may be chosen for new runs");
assert(source.includes('buildRound(1, "休息条件"') && source.includes('buildRound(2, "倒摄干扰条件"'), "retroactive rounds must retain rest then new-material interference");
assert(source.includes('buildRound(1, "低相似干扰"') && source.includes('buildRound(2, "高相似干扰"'), "similarity rounds must retain low then high similarity interference");
assert(source.includes('if (!PLAN_FACTORS.includes(state.fields.factor)'), "legacy emotion drafts must not start a new emotion run");
const materialBuilders = sliceBetween("const MATERIAL_VARIANT_COUNT =", "const defaultState =");
const materialChoice = sliceBetween("function renderMaterialChoiceField()", "function renderPlanFlow()");
const planFlowSource = sliceBetween("function renderPlanFlow()", "function renderPagedPlanStep()");
const planFields = { factor: "倒摄干扰", materialChoice: "letters", independentVariablePlan: "倒摄干扰", dependentVariablePlan: "", controlVariablePlan: "", difficulty: "medium", memorySeconds: 60, restSeconds: 30, interferenceSeconds: 30 };
const planContext = {
  state: { fields: planFields },
  planFlow: null,
  chooseRandom: (orders) => orders[0],
  EXTERNAL_EMOTION_VIDEOS: {},
  escapeHtml: String,
  selected: () => "",
  getSelectedMaterialChoice: () => ({ value: "letters" }),
  renderPagedStep: (_, pages) => pages
};
vm.runInNewContext(`${materialBuilders}\n${materialChoice}\n${planFlowSource}\n${plan}`, planContext);
const planPages = vm.runInNewContext('renderPagedPlanStep()', planContext);
assert.deepStrictEqual(Array.from(planPages, (page) => page.title), ["认识实验变量", "变量设计", "实验材料一：倒摄干扰", "实验流程确认", "实验计划"]);
assert.match(planPages[0].content(), /<table[^>]*>[\s\S]*每天浇水的多少[\s\S]*植物的生长高度[\s\S]*种植时间等/);
assert(planPages[2].content().includes("安静休息，不学习新材料") && planPages[2].content().includes('id="openHeadbandGuide"'), "material and headband instructions must share a page");
assert(planPages[1].content().includes('type="radio"') && planPages[1].content().includes('type="checkbox"') && planPages[1].content().includes('placeholder="其他控制变量"'), "variable page must render choice and fill-in inputs");
const retroactiveFlow = planPages[3].content();
assert(retroactiveFlow.includes("休息条件") && retroactiveFlow.includes("倒摄干扰条件") && !retroactiveFlow.includes("高相似条件"));
assert(planContext.planFlow.orders.every((order) => order.slice().sort().join() === "0,1,2" && order.join() !== "0,1,2"), "both exercises must start unsolved");
assert.strictEqual(planPages[3].content(), retroactiveFlow, "revisiting must retain the current order");
assert(!Object.keys(planFields).some((field) => field.startsWith("planFlow")), "exercise state must stay outside the saved plan fields");
planFields.independentVariablePlan = "材料相似性";
planContext.planFlow = null;
const similarityPages = vm.runInNewContext('renderPagedPlanStep()', planContext);
assert.strictEqual(similarityPages[2].title, "实验材料二：相似性干扰");
assert(similarityPages[2].content().includes("相似度较低的干扰材料"));
const similarityFlow = similarityPages[3].content();
assert(similarityFlow.includes("低相似条件") && similarityFlow.includes("高相似条件") && !similarityFlow.includes("休息条件"));
assert(!planPages[4].content().includes('data-field="factor"') && !planPages[4].content().includes('data-field="emotionCondition"'), "parameter page must not repeat factor or emotion controls");
assert(planPages[4].content().includes('data-field="materialChoice"') && planPages[4].content().includes('id="openMaterialGuide"'), "parameter page must offer material selection and examples");
assert.match(planPages[4].content(), /min="60" max="180" data-field="memorySeconds"/);
assert.match(planPages[4].content(), /min="30" max="240" data-field="restSeconds"/);
assert.match(planPages[4].content(), /min="30" max="240" data-field="interferenceSeconds"/);
assert.match(sliceBetween("const defaultState =", "let state = loadState()"), /difficulty: "easy"/);
const materialSelectors = sliceBetween("function getSelectedMaterialPack()", "function splitRecordedItems(value)");
const materialContext = { state: { fields: { factor: "倒摄干扰", materialChoice: "letters", difficulty: "medium" } }, EXTERNAL_EMOTION_VIDEOS: {} };
const selectionSource = sliceBetween("function splitRecordedItems(value)", "function renderMaterialItems(items)");
vm.runInNewContext(`${materialBuilders}\n${materialSelectors}\n${selectionSource}\n${materialChoice}`, materialContext);
const expectedChoices = {
  "倒摄干扰": [["letters", "无意义三字母串", /^[A-Z]{3}$/u], ["numbers", "三位数字组", /^[1-9]{3}$/u]],
  "材料相似性": [["mixed", "高频双字具体名词", /^\p{Script=Han}{2}$/u], ["single", "高频单字名词", /^\p{Script=Han}$/u]]
};
const difficulties = [["easy", 6, 6], ["medium", 8, 8], ["hard", 10, 12]];
for (const [factor, choices] of Object.entries(expectedChoices)) {
  const options = vm.runInNewContext(`PLAN_MATERIAL_OPTIONS[${JSON.stringify(factor)}]`, materialContext);
  assert.deepStrictEqual(Array.from(options, (choice) => choice.value), choices.map(([value]) => value));
  for (const [materialChoice, materialType, pattern] of choices) {
    for (const [difficulty, itemCount, interferenceCount] of difficulties) {
      materialContext.state.fields = { factor, materialChoice, difficulty };
      materialContext.state.records = [];
      const set = vm.runInNewContext('getSelectedDifficultySet()', materialContext);
      assert.strictEqual(set.materialType, materialType);
      assert.strictEqual(set.fullScore, itemCount);
      assert.strictEqual(set.rounds.length, 2);
      assert(set.rounds.every((round) => round.variants.length === 3));
      const seenTargets = new Set();
      for (let index = 0; index < 3; index += 1) {
        const pair = vm.runInNewContext('selectEvidenceMaterials(getSelectedDifficultySet(), "qa")', materialContext);
        assert.strictEqual(pair.length, 2);
        for (const round of pair) {
          assert.strictEqual(round.memoryItems.length, itemCount);
          assert(round.memoryItems.every((item) => pattern.test(item) && !seenTargets.has(item)));
          round.memoryItems.forEach((item) => seenTargets.add(item));
          const expectedInterference = factor === "材料相似性" ? itemCount : round.round === 1 ? 0 : interferenceCount;
          assert.strictEqual(new Set(round.interferenceItems).size, expectedInterference);
          assert(round.interferenceItems.every((item) => !round.memoryItems.includes(item)));
        }
        materialContext.state.records.push(...pair.map((round) => ({ ...round, participant: "qa", ...materialContext.state.fields })));
      }
      assert.strictEqual(seenTargets.size, 6 * itemCount);
      const fourth = vm.runInNewContext('selectEvidenceMaterials(getSelectedDifficultySet(), "qa")', materialContext);
      assert.deepStrictEqual(fourth[0].memoryItems, materialContext.state.records[0].memoryItems, "the fourth run must reuse the oldest pair");
      if (factor === "材料相似性") {
        const banks = vm.runInNewContext(materialChoice === "mixed" ? 'SIMILARITY_CATEGORY_BANKS' : 'SINGLE_CHARACTER_CATEGORY_BANKS', materialContext);
        banks.forEach((bank, index) => {
          const low = set.rounds[0].variants[index];
          const high = set.rounds[1].variants[index];
          assert([...low.memory, ...high.memory, ...high.interference].every((item) => bank.items.includes(item)));
          assert(low.interference.every((item) => bank.unrelated.includes(item) && !bank.items.includes(item)));
          assert.strictEqual(new Set([...low.memory, ...high.memory, ...high.interference]).size, itemCount * 3);
        });
      }
    }
    const details = vm.runInNewContext('renderMaterialGuideDetails(getSelectedMaterialChoice(), state.fields.factor)', materialContext);
    assert.match(details, /初级 6.*中级 8.*高级 10/);
    assert.match(details, /3 套完整大轮材料/);
  }
}
assert.strictEqual(vm.runInNewContext('MATERIAL_SETS["情绪"].sets.hard.fullScore', materialContext), 8);
const planVariableSource = sliceBetween("function updatePlanVariable(element)", "function bindOtherMemberInputs()");
const variableFields = { factor: "倒摄干扰", independentVariablePlan: "", dependentVariablePlan: "", controlVariablePlan: "", emotionCondition: "中性" };
let savedPlan = 0;
const variableContext = {
  state: { fields: variableFields },
  planFlow: { results: [true, true] },
  PLAN_MATERIAL_OPTIONS: { "材料相似性": [{ value: "mixed" }] },
  main: {
    querySelectorAll: (selector) => selector.includes('"dependent"') ? [{ value: "记忆表现（得分与正确率）" }] : [{ value: "测试方式" }],
    querySelector: () => ({ value: "同一教室" })
  },
  syncLegacyFlowFields: () => {},
  saveState: () => { savedPlan += 1; }
};
vm.runInNewContext(planVariableSource, variableContext);
vm.runInNewContext('updatePlanVariable({ dataset: { planVariable: "factor" }, value: "材料相似性" })', variableContext);
assert.strictEqual(variableFields.factor, "材料相似性");
assert.strictEqual(variableFields.independentVariablePlan, "材料相似性");
assert.strictEqual(variableFields.materialChoice, "mixed");
assert.strictEqual(variableFields.emotionCondition, "");
assert.strictEqual(variableContext.planFlow, null, "changing the independent variable must discard the exercise state");
vm.runInNewContext('updatePlanVariable({ dataset: { planVariable: "controlOther" } })', variableContext);
assert.strictEqual(variableFields.dependentVariablePlan, "记忆表现（得分与正确率）");
assert.strictEqual(variableFields.controlVariablePlan, "测试方式、同一教室");
assert.strictEqual(savedPlan, 2, "variable answers must be saved as they change");
const planValidationSource = sliceBetween("function hasCompletePlanVariables()", "function renderProgress()");
const validationFields = { ...planFields, factor: "材料相似性", independentVariablePlan: "材料相似性", dependentVariablePlan: "记忆表现（得分与正确率）", controlVariablePlan: "测试方式" };
const validationContext = { state: { fields: validationFields }, PLAN_FACTORS: ["倒摄干扰", "材料相似性"], MIN_MEMORY_SECONDS: 60, MIN_REST_SECONDS: 30, isDeveloperMode: () => false, isSurveyStepComplete: () => true, hasText: (value) => String(value || "").trim().length > 0, hasValidNumber: (value, min, max) => value !== "" && Number(value) >= min && Number(value) <= max };
vm.runInNewContext(planValidationSource, validationContext);
assert.strictEqual(vm.runInNewContext('validateStep("plan")', validationContext), true, "both factor choices must be able to complete the plan");
for (const field of ["memorySeconds", "restSeconds", "interferenceSeconds"]) {
  validationFields[field] -= 1;
  assert.strictEqual(vm.runInNewContext('validateStep("plan")', validationContext), false, `plan must reject ${field} below its minimum`);
  validationFields[field] += 1;
}
validationFields.factor = "情绪";
assert.strictEqual(vm.runInNewContext('validateStep("plan")', validationContext), false, "legacy emotion factor must not complete a new plan");
validationFields.factor = "材料相似性";
validationFields.controlVariablePlan = "";
assert.strictEqual(vm.runInNewContext('validateStep("plan")', validationContext), false, "plan needs a control-variable answer");
const factorOptionsSource = sliceBetween("function getInterferenceFactorOptions(selectedValue)", "function getMaterialTypeOptions(");
vm.runInNewContext(factorOptionsSource, validationContext);
assert.strictEqual(vm.runInNewContext('getInterferenceFactorOptions("").length', validationContext), 3, "new teammate records must offer only two factors");
assert.strictEqual(vm.runInNewContext('getInterferenceFactorOptions("emotion").length', validationContext), 4, "historical emotion answers must remain visible");
const teamMaterialSource = sliceBetween("function getMaterialTypeOptions(", "function renderTeamResultTable(");
vm.runInNewContext(teamMaterialSource, materialContext);
for (const [factor, expected] of [["retroactive", ["无意义三字母串", "三位数字组"]], ["similarity", ["高频双字具体名词", "高频单字名词"]], ["emotion", ["中性三位数字组"]]]) {
  const options = vm.runInNewContext(`getMaterialTypeOptions(${JSON.stringify(factor)})`, materialContext);
  assert.deepStrictEqual(Array.from(options, (option) => option.value), ["", ...expected], `${factor} teammate materials must match the question bank`);
}
assert.deepStrictEqual(Array.from(vm.runInNewContext('getMaterialTypeOptions("")', materialContext), (option) => option.value), [""], "a teammate factor must be selected before choosing materials");
assert.deepStrictEqual(Array.from(vm.runInNewContext('getMaterialTypeOptions("retroactive", "旧材料")', materialContext), (option) => option.value), ["", "无意义三字母串", "三位数字组", "旧材料"], "saved legacy material values must stay visible");
assert(source.includes("getMaterialTypeOptions(item.interferenceFactor, item.materialType)"), "teammate material dropdown must follow its selected factor");
assert(source.includes('state.fields.otherMemberResults[index].materialType = "";') && source.includes('if (factorChanged) renderApp();'), "switching teammate factors must clear the previous material and refresh options");
assert(source.includes(".time-parameter-grid") && source.includes("grid-template-columns: repeat(3"), "time parameters must share one desktop row");
assert(source.includes('merged.fields.interferenceSeconds = merged.fields.restSeconds;'), "saved rest and interference times must be reconciled on load");
const updateFieldSource = sliceBetween("function updateField(element, field)", "function bindHeadbandModalEvents()");
const fields = { restSeconds: "", interferenceSeconds: "" };
const inputs = { restSeconds: { value: "" }, interferenceSeconds: { value: "" } };
const context = {
  state: { fields },
  main: { querySelectorAll: (selector) => [inputs[selector.match(/data-field="([^"]+)"/)[1]]] },
  saveState() {}
};
vm.runInNewContext(updateFieldSource, context);
vm.runInNewContext('updateField({ type: "number", value: "45" }, "restSeconds")', context);
assert.strictEqual(fields.restSeconds, 45);
assert.strictEqual(fields.interferenceSeconds, 45);
assert.strictEqual(inputs.interferenceSeconds.value, "45");
vm.runInNewContext('updateField({ type: "number", value: "90" }, "interferenceSeconds")', context);
assert.strictEqual(fields.restSeconds, 90);
assert.strictEqual(fields.interferenceSeconds, 90);
assert.strictEqual(inputs.restSeconds.value, "90");
assert(source.includes('html[data-theme="archive"] body.experiment-page .quiz-card p { color: var(--ink); }'), "archive quiz question text must use the theme ink color");
assert(!source.includes("步骤卡片池") && !source.includes("data-flow-") && !source.includes("bindFlowDesigner"), "legacy flow designer must be removed");

const hypothesis = sliceBetween("function renderHypothesisStep()", "function renderPagedPlanStep()");
assert(!hypothesis.includes("renderInquiryCases"), "hypothesis page must not repeat inquiry cases");

const reflection = sliceBetween("function renderPagedReflectionStep()", "function renderAnalysisStep()");
assert(reflection.includes("renderPairedField(title") && reflection.includes("renderGroupTextarea(groupField), false"), "reflection pages must hide duplicate inner subtitles");

const evidence = sliceBetween("function renderEvidenceSetup()", "function renderEvidenceStep()");
assert(evidence.includes("readonly-plan-grid"), "evidence setup must display read-only plan values");
assert(evidence.includes("下一大轮") && evidence.includes("第 ${getNextEvidenceRunNumber()} 大轮"), "evidence setup must show an automatic measurement number");
assert(evidence.includes("返回制定计划修改"), "evidence setup must link back to the plan");
assert(!evidence.includes("roundSelect") && !evidence.includes("participantInput") && !evidence.includes("emotionConditionSelect"), "evidence setup must not duplicate editable plan controls");
assert(!/<label>(自变量|因变量|控制变量)<\/label>/.test(evidence), "evidence setup must omit the three variable fields");
assert(source.includes('id="evidenceSetupDialog"') && !evidence.includes("content: renderEvidenceSetup"), "evidence setup must open as a dialog");
assert(source.includes("getEvidenceRunGroups") && source.includes("getEvidencePageSize") && source.includes("groups.slice(index, index + pageSize)"), "evidence results must be grouped and paged at no more than three per page");
const pairedEvidence = sliceBetween("function getEvidenceRunGroups()", "function getEvidencePageSize()");
const evidenceDifferences = sliceBetween("function summarizeEvidenceDifferences(runs)", "function renderPagedAnalysisStep()");
const record = { participant: "qa", factor: "倒摄干扰", difficulty: "easy", materialType: "无意义三字母串", materialChoice: "letters", fullScore: 4 };
const evidenceContext = {
  state: { studentId: "qa", fields: { factor: record.factor }, records: [
    { ...record, runId: "legacy-a", round: 1, score: 4 },
    { ...record, runId: "legacy-b", round: 2, score: 0 },
    { ...record, measurementId: "paired", round: 2, score: 3, accuracy: 75 },
    { ...record, measurementId: "paired", round: 1, score: 1, accuracy: 25 },
    { ...record, measurementId: "incomplete", round: 1, score: 1 },
    { ...record, measurementId: "other-difficulty", round: 1, factor: "材料相似性", difficulty: "medium", fullScore: 6, score: 4 },
    { ...record, measurementId: "other-difficulty", round: 2, factor: "材料相似性", difficulty: "medium", fullScore: 6, score: 3 }
  ] },
  hasText: (value) => String(value ?? "").trim().length > 0,
  escapeHtml: String
};
vm.runInNewContext(`${pairedEvidence}\n${evidenceDifferences}`, evidenceContext);
assert.strictEqual(vm.runInNewContext('countEvidenceRuns()', evidenceContext), 2, "both factors count, with legacy and unpaired records excluded");
assert.deepStrictEqual(Array.from(vm.runInNewContext('getEvidenceRunGroups().filter((group) => group.number).map((group) => formatEvidenceDifference(group.accuracyDifference))', evidenceContext)), ["-50", "+16.7"]);
assert.strictEqual(vm.runInNewContext('summarizeEvidenceDifferences(getEvidenceRunGroups().filter((group) => group.number)).length', evidenceContext), 2, "rounds are summarized separately by difficulty");
evidenceContext.state.records.push(
  { ...record, measurementId: "new-scale", round: 1, fullScore: 6, score: 5 },
  { ...record, measurementId: "new-scale", round: 2, fullScore: 6, score: 3 }
);
assert.strictEqual(vm.runInNewContext('summarizeEvidenceDifferences(getEvidenceRunGroups().filter((group) => group.number)).length', evidenceContext), 3, "historic and current scores at the same difficulty must retain separate scales");
const variableSelections = { dependentVariablePlan: "得分", controlVariablePlan: "测试方式、记忆时间" };
Object.assign(evidenceContext.state.fields, { difficulty: "easy", materialChoice: "letters", ...variableSelections });
evidenceContext.getSelectedMaterialChoice = () => ({ value: evidenceContext.state.fields.materialChoice });
vm.runInNewContext(sliceBetween("function repeatsLastEvidenceConditions()", "function startRun()"), evidenceContext);
const repeatsLastRun = () => vm.runInNewContext("repeatsLastEvidenceConditions()", evidenceContext);
assert.strictEqual(repeatsLastRun(), false, "older records lack the selected variables needed for an exact match");
evidenceContext.state.records.slice(-2).forEach((entry) => Object.assign(entry, variableSelections));
evidenceContext.state.fields.controlVariablePlan = "记忆时间、测试方式";
assert.strictEqual(repeatsLastRun(), true, "same selections match regardless of order");
for (const [field, value] of [["factor", "材料相似性"], ["materialChoice", "numbers"], ["difficulty", "medium"], ["dependentVariablePlan", "正确率"], ["controlVariablePlan", "测试环境"]]) {
  const original = evidenceContext.state.fields[field];
  evidenceContext.state.fields[field] = value;
  assert.strictEqual(repeatsLastRun(), false, `changing ${field} must allow a different round`);
  evidenceContext.state.fields[field] = original;
}
evidenceContext.state.records.push(...evidenceContext.state.records.slice(-2).map((entry) => ({
  ...entry, measurementId: "latest", difficulty: "hard"
})));
assert.strictEqual(repeatsLastRun(), false, "comparison must use the previous round even when an earlier round matches");
const setupDialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
const repeatDialog = { ...setupDialog };
const dialogElements = {
  evidenceSetupDialog: setupDialog, repeatEvidenceDialog: repeatDialog, editPlanBtn: {},
  confirmStartRunBtn: {}, confirmRepeatedPlanBtn: {}, editRepeatedPlanBtn: {}
};
const setupCalls = [];
const setupContext = {
  document: { getElementById: (id) => dialogElements[id] },
  session: null, state: { currentStep: 0, fields: { factor: record.factor } },
  steps: [{ id: "plan" }, { id: "evidence" }], PLAN_FACTORS: [record.factor],
  renderEvidenceSetup: () => "setup", validateStep: () => true,
  repeatsLastEvidenceConditions: () => false, setStepPageIndex: (...args) => setupCalls.push(args),
  goToStep: (index) => { setupContext.state.currentStep = index; },
  advanceStep: () => { setupContext.state.currentStep += 1; },
  startRun: () => setupCalls.push("start")
};
vm.runInNewContext(sliceBetween("function showEvidenceSetup()", "function repeatsLastEvidenceConditions()"), setupContext);
setupContext.showEvidenceSetup();
assert(setupDialog.open && setupContext.state.currentStep === 0 && !setupCalls.length);
dialogElements.editPlanBtn.onclick();
assert(!setupDialog.open && setupContext.state.currentStep === 0 && !setupCalls.length);
setupContext.showEvidenceSetup();
dialogElements.confirmStartRunBtn.onclick();
assert(!setupDialog.open && setupContext.state.currentStep === 1);
assert.deepStrictEqual(setupCalls.splice(0), ["start"]);
setupContext.repeatsLastEvidenceConditions = () => true;
setupContext.showEvidenceSetup();
dialogElements.confirmStartRunBtn.onclick();
assert(repeatDialog.open && !setupCalls.length);
dialogElements.editRepeatedPlanBtn.onclick({ preventDefault() {} });
assert(!repeatDialog.open && !setupDialog.open && setupContext.state.currentStep === 0);
assert.deepStrictEqual(setupCalls.splice(0), [["plan", 1]]);
setupContext.showEvidenceSetup();
dialogElements.confirmStartRunBtn.onclick();
dialogElements.confirmRepeatedPlanBtn.onclick({ preventDefault() {} });
assert(!repeatDialog.open && !setupDialog.open && setupContext.state.currentStep === 1);
assert.deepStrictEqual(setupCalls, ["start"]);

const resumeCalls = [];
const resumeButton = { addEventListener: (_, listener) => { resumeButton.click = listener; } };
Object.assign(evidenceContext, {
  document: { getElementById: (id) => id === "continueEvidenceBtn" ? resumeButton : null },
  session: null, updateGameUi() {},
  getStepPageCount: () => 5,
  MATERIAL_DIFFICULTY_LABELS: { easy: "初级", medium: "中级", hard: "高级" },
  editEvidencePlan: (pageIndex) => resumeCalls.push(pageIndex),
  showEvidenceSetup: () => resumeCalls.push("setup")
});
vm.runInNewContext(sliceBetween("function bindGameEvents()", "function showEvidenceSetup()") + "\nbindGameEvents();", evidenceContext);
const latestRound = evidenceContext.state.records.slice(-2);
for (const [previous, next] of [["easy", "medium"], ["medium", "hard"], ["hard", "hard"]]) {
  latestRound.forEach((entry) => { entry.difficulty = previous; });
  evidenceContext.state.fields.difficulty = "easy";
  resumeButton.click();
  assert.strictEqual(evidenceContext.state.fields.difficulty, next);
  assert.deepStrictEqual(resumeCalls.splice(0), [4], "continue must open the last planning page before confirmation");
  resumeButton.click();
  assert.strictEqual(evidenceContext.state.fields.difficulty, next, "revisiting without a new measurement must not promote again");
  resumeCalls.length = 0;
}
evidenceContext.state.records = [];
resumeButton.click();
assert.deepStrictEqual(resumeCalls, ["setup"], "starting from the evidence page without results must still open setup");
assert(source.includes("const BETWEEN_CONDITIONS_SECONDS = 30;") && source.includes('runPhase("betweenConditions")'), "first recall must start the fixed rest before the second condition");
assert(source.includes("state.records = [...previousRecords, session.firstRecord, record]"), "both condition records must be committed together");
const judgmentSource = sliceBetween("function renderConclusionJudgment(field)", "function renderPagedConclusionStep()");
vm.runInNewContext(`${judgmentSource}\n${sliceBetween("function renderOptionList(options", "function getInterferenceFactorOptions(")}`, evidenceContext);
assert.match(vm.runInNewContext('renderConclusionJudgment("support")', evidenceContext), /value="" selected>未判断/);
evidenceContext.state.fields.support = "不确定";
assert.match(vm.runInNewContext('renderConclusionJudgment("support")', evidenceContext), /value="不确定" selected>不确定/);

for (const field of ["interferenceFactor", "flowRound1", "flowRound2", "interferenceStagePlan"]) {
  assert(source.includes(field), `legacy compatibility field missing: ${field}`);
}
assert(source.includes("syncLegacyFlowFields"), "legacy flow values must be synchronized automatically");
assert(source.includes('id="headbandGuideModal"') && source.includes('event.key === "Escape"') && source.includes("openButton.focus()"), "headband modal accessibility behavior is incomplete");
assert(source.includes('html[data-theme="archive"] body.experiment-page .variable-table td:first-child'), "archive theme must override the variable label color");

async function checkEvidenceAdvance() {
  const steps = [{ id: "evidence" }, { id: "analysis" }];
  const state = { studentId: "qa", fields: { factor: record.factor }, records: [], currentStep: 0, maxUnlockedStep: 0 };
  const modalIds = [];
  let onClose;
  const dialog = {
    open: false,
    showModal() { this.open = true; },
    addEventListener(_, callback) { onClose = callback; },
    close(choice) { this.open = false; this.returnValue = choice; onClose(); }
  };
  let continued = 0;
  const context = {
    state, steps, MIN_EVIDENCE_RUNS: 2, TARGET_EVIDENCE_RUNS: 3,
    document: { getElementById(id) { modalIds.push(id); return dialog; } },
    window: { isGuestSession: () => false },
    session: null, isDeveloperMode: () => false, isSurveyStepComplete: () => true,
    hasText: Boolean, preparePagedInputLifecycle() {}, saveState() {}, renderApp() {},
    continueEvidenceMeasurement() { continued += 1; }
  };
  vm.runInNewContext(
    pairedEvidence + sliceBetween("function clampStepIndex(value)", "function showStepMessage(message)") +
    sliceBetween("async function goToStep(targetStep)", "function renderProgress()"), context
  );
  const addRound = (measurementId, factor = record.factor, participant = "qa") => {
    state.records.push(...[1, 2].map((round) => ({ ...record, participant, measurementId, factor, round, score: 1 })));
  };
  addRound("different-student", record.factor, "other");
  addRound("first");
  state.currentStep = 1;
  state.maxUnlockedStep = 1;
  context.normalizeStepAccess();
  assert.deepStrictEqual([state.currentStep, state.maxUnlockedStep], [0, 0], "one-round drafts cannot keep access to analysis");

  let navigation = context.goToStep(1);
  assert.strictEqual(modalIds.pop(), "evidenceRequiredDialog");
  dialog.close("continue");
  await navigation;
  assert.strictEqual(state.currentStep, 0, "one complete round must block analysis");

  addRound("second", "材料相似性");
  navigation = context.goNextStep();
  assert.strictEqual(modalIds.pop(), "evidenceAdvanceDialog");
  dialog.close("measure");
  await navigation;
  assert.strictEqual(continued, 1);
  assert.strictEqual(state.currentStep, 0, "continuing from the prompt returns to measurement");
  navigation = context.goNextStep();
  assert.strictEqual(modalIds.pop(), "evidenceAdvanceDialog");
  dialog.close("continue");
  await navigation;
  assert.strictEqual(state.currentStep, 1, "two rounds of different factors can proceed after confirmation");

  addRound("third");
  state.currentStep = 0;
  await context.goNextStep();
  assert.strictEqual(state.currentStep, 1, "a third round counts even when it repeats the first conditions");
  assert.deepStrictEqual(modalIds, [], "three rounds can proceed without a warning");
}

checkEvidenceAdvance().then(() => {
  console.log("interference pagination checks passed");
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
