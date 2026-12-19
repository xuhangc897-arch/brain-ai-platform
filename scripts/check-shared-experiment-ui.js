"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const experimentFiles = ["memory.html", "nback.html", "interference.html", "strategies.html"];

function source(relativePath) {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function metaQuestionCount(page) {
  const metaStart = page.indexOf("meta: {");
  const inquiryStart = page.indexOf("inquiry: {", metaStart);
  assert(metaStart >= 0 && inquiryStart > metaStart, "survey definitions must contain meta and inquiry participation sections");
  const metaSection = page.slice(metaStart, inquiryStart);
  const items = metaSection.match(/items:\s*\[([\s\S]*?)\]/);
  assert(items, "metacognition items must be present");
  return (items[1].match(/^\s*"/gm) || []).length;
}

function surveyQuestionCount(page, startMarker, endMarker) {
  const section = page.slice(page.indexOf(startMarker), page.indexOf(endMarker, page.indexOf(startMarker)));
  const items = section.match(/items:\s*\[([\s\S]*?)\]/);
  return items ? (items[1].match(/^\s*"/gm) || []).length : 0;
}

for (const file of experimentFiles) {
  const page = source(file);
  assert.strictEqual(metaQuestionCount(page), 5, `${file}: learning-outcome metacognition survey must have five items`);
  assert.strictEqual(surveyQuestionCount(page, "load: {", "meta: {"), 2, `${file}: cognitive load must have two items`);
  assert(page.includes("你认为刚才科学探究活动的学习材料难度如何？（得分越高，难度越大）"), `${file}: difficulty item must include its scoring explanation`);
  assert(page.includes("你在刚才的科学探究活动中投入了多少心理努力？（得分越高，投入的心理努力越多）"), `${file}: effort item must include its scoring explanation`);
  assert(page.includes('defKey === "load" ? "" :'), `${file}: ten-point options must show each number only once`);
  assert.strictEqual(surveyQuestionCount(page, "inquiry: {", "const KNOWLEDGE_QUIZ"), 9, `${file}: inquiry participation must have nine scored items`);
  assert(page.includes('anchors: "1=完全否，2=较少，3=一般，4=较多，5=完全是"'), `${file}: five-point survey anchors must use the requested labels`);
  assert(page.includes("load: {") && !page.includes("ability: window.BrainInquiryAbilitySurvey"), `${file}: posttest must include cognitive load and exclude inquiry ability`);
  assert(page.includes('summarizeSurvey("cognitiveLoad", "load").complete'), `${file}: cognitive load must be required`);
  assert(page.includes("function getIncompleteStepMessage(stepId)"), `${file}: missing incomplete-page formatter`);
  assert(page.includes("showStepMessage(getIncompleteStepMessage(steps[state.currentStep].id))"), `${file}: validation must include the incomplete page`);
  assert(page.includes('class="quiz-key"') && page.includes('class="quiz-label"'), `${file}: knowledge choices must use qualification-style structure`);
  assert(page.includes('<link rel="stylesheet" href="assets/experiment-theme.css">'), `${file}: knowledge choices must load the shared layout`);
  assert(page.includes('className: "survey-page"'), `${file}: paged surveys must expose the shared ten-column layout hook`);
  assert(!page.includes('showStepMessage("请先完成本步骤内容。")'), `${file}: generic incomplete message must not remain`);
  assert(page.includes("preparePagedInputLifecycle();"), `${file}: pagination lifecycle preparation missing`);
  assert(page.includes("window.TaskRelevance?.beforePageChange();"), `${file}: relevance pre-page hook missing`);
  assert(page.includes("window.TypingSupport?.beforePageChange();"), `${file}: typing support pre-page hook missing`);
  assert(page.includes("window.TaskRelevance?.afterPageRender();"), `${file}: relevance post-render hook missing`);
  assert(page.includes("window.TypingSupport?.afterPageRender();"), `${file}: typing support post-render hook missing`);

  const itemSource = page.slice(page.indexOf("function getSurveyItems(surveyKey, defKey)"), page.indexOf("function renderSurveyForm(surveyKey, defKey)") > 0 ? page.indexOf("function renderSurveyForm(surveyKey, defKey)") : page.indexOf("function renderSurveyForm(surveyKey, defKey, startIndex"));
  const summarySource = page.slice(page.indexOf("function summarizeSurvey(surveyKey, defKey)"), page.indexOf("function isSurveyStepComplete(stepId)"));
  assert(itemSource.startsWith("function getSurveyItems"), `${file}: inquiry attention item helper missing`);
  const answers = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`q${index + 1}`, 3]));
  const context = {
    state: { surveys: { current: { inquiryParticipation: answers } } },
    SURVEY_DEFS: { inquiry: { items: Array.from({ length: 9 }, (_, index) => `原题${index + 1}`) } },
    Math: Object.assign(Object.create(Math), { random: () => 0 }),
    saveState: () => { context.saves += 1; },
    saves: 0
  };
  vm.runInNewContext(itemSource + summarySource, context);
  let items = vm.runInNewContext('getSurveyItems("inquiryParticipation", "inquiry")', context);
  assert.strictEqual(items.length, 10, `${file}: attention item must be added once`);
  assert.strictEqual(items[0].key, "q10", `${file}: attention item must support the first position`);
  assert.strictEqual(context.saves, 1, `${file}: insertion position must be saved once`);
  context.Math.random = () => 0.99;
  items = vm.runInNewContext('getSurveyItems("inquiryParticipation", "inquiry")', context);
  assert.strictEqual(items[0].key, "q10", `${file}: position must survive rerenders`);
  assert.strictEqual(context.saves, 1, `${file}: rerender must not resave a position`);
  answers.attentionPosition = 9;
  items = vm.runInNewContext('getSurveyItems("inquiryParticipation", "inquiry")', context);
  assert.strictEqual(items[9].key, "q10", `${file}: attention item must support a final page`);
  assert.strictEqual(items[8].key, "q9", `${file}: original answer keys must remain stable`);
  assert.strictEqual(context.saves, 1);
  assert.strictEqual(vm.runInNewContext('summarizeSurvey("inquiryParticipation", "inquiry").complete', context), false);
  answers.q10 = 2;
  assert.strictEqual(vm.runInNewContext('summarizeSurvey("inquiryParticipation", "inquiry").complete', context), true, `${file}: wrong attention answer must still allow completion`);
  assert.strictEqual(vm.runInNewContext('summarizeSurvey("inquiryParticipation", "inquiry").total', context), 27, `${file}: attention answer must not affect the scale total`);
}

const nbackPosttest = source("nback.html");
const posttestPagesSource = nbackPosttest.slice(nbackPosttest.indexOf("function renderPosttestStep()"), nbackPosttest.indexOf("function renderSurveyPage(kind)"));
const posttestContext = {
  KNOWLEDGE_QUIZ: { items: Array(20).fill(null) },
  SURVEY_DEFS: { meta: { title: "元认知问卷", items: Array(5).fill(null) }, load: { title: "认知负荷", items: Array(2).fill(null) }, inquiry: { title: "探究参与", items: Array(9).fill(null) } },
  getSurveyItems: (_, key) => Array(key === "meta" ? 5 : key === "load" ? 2 : 10).fill(null),
  renderSurveyForm: (key, _, start, size) => `${key}:${start}:${size}`,
  renderPagedStep: (_, pages) => pages
};
vm.runInNewContext(posttestPagesSource, posttestContext);
const posttestPages = vm.runInNewContext("renderPosttestStep()", posttestContext);
assert.strictEqual(posttestPages.length, 28, "N-back posttest must split all three surveys into short pages");
assert.strictEqual(posttestPages[20].content(), "postMeta:0:3");
assert.strictEqual(posttestPages[21].content(), "postMeta:3:3");
assert.strictEqual(posttestPages[22].content(), "cognitiveLoad:0:3");
assert.strictEqual(posttestPages[23].content(), "inquiryParticipation:0:3");
assert.strictEqual(posttestPages[26].content(), "inquiryParticipation:9:3");

const dashboard = source("admin/dashboard.html");
const sheetSource = dashboard.slice(dashboard.indexOf("function buildSurveySheet(studentLabel"), dashboard.indexOf("function buildKnowledgeQuizSheet(studentLabel"));
const sheetContext = { MEMORY_SURVEY_DEFS: { inquiryParticipation: { title: "探究参与", items: Array(9).fill("原题"), labels: { 3: "一般" } } } };
vm.runInNewContext(sheetSource, sheetContext);
for (const [answer, expected] of [[undefined, "未采集"], [4, "通过"], [2, "未通过"]]) {
  const values = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`q${index + 1}`, 3]));
  if (answer !== undefined) values.q10 = answer;
  const sheet = vm.runInNewContext('buildSurveySheet("学生", state, "inquiryParticipation")', { ...sheetContext, state: { surveys: { inquiryParticipation: values } } })[1];
  assert.strictEqual(sheet[10][3], expected, `teacher export must show ${expected}`);
  assert.strictEqual(sheet[11][2], 27, "teacher export must exclude attention answer from total");
}

const theme = source("assets/experiment-theme.css");
assert(/body\.experiment-page \.quiz-options\s*\{[^}]*grid-template-columns:\s*1fr;/.test(theme), "knowledge choices must use the same single-column layout in all four experiments");
for (const marker of [
  "body.experiment-page .headband-modal,",
  "body.experiment-page .image-modal",
  "z-index: 10050",
  "body.experiment-page.is-focus-mode .memory-partner",
  "body.experiment-page .quiz-key",
  "body.experiment-page .quiz-label",
  "grid-template-columns: repeat(10, minmax(0, 1fr))",
  "body.experiment-page .survey-page .survey-option-card",
  "font-size: 21px",
  "The page header is the single visual title"
]) {
  assert(theme.includes(marker), `shared experiment theme missing: ${marker}`);
}

const submission = source("assets/experiment-submission.js");
assert(submission.includes("index <= 5"), "submission normalization must exclude legacy metacognition q6");

const memory = source("memory.html");
assert(memory.includes(".method-page .method-card {\n      padding: 22px;\n      height: 100%") && memory.includes("align-items: stretch"), "memory method cards must stretch to equal desktop height");
assert(memory.includes('stepId === "plan" && pageIndex === 2 && state.fields.planOrderConfirmed !== true'), "memory plan flow must block its own next-page action");
assert(memory.includes('showStepMessage("请先将实验计划流程调整为正确顺序并确认。")'), "memory plan flow must show a clear ordering message");

const nback = source("nback.html");
const conditionSource = nback.slice(nback.indexOf("function populateConditions()"), nback.indexOf("function startGame()"));
function nbackConditions(experimentDesign, previousCondition = "") {
  const select = { innerHTML: "", value: "" };
  vm.runInNewContext(`${conditionSource}\npopulateConditions();`, {
    state: { fields: { experimentDesign } },
    document: { getElementById: () => select },
    getEvidenceRunGroups: () => previousCondition ? [{ records: [{ conditionLabel: previousCondition }] }] : []
  });
  return { options: Array.from(select.innerHTML.matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g), ([, value, label]) => ({ value, label })), selected: select.value };
}
assert.deepStrictEqual(nbackConditions("N的大小").options, [2, 3, 4, 5, 6].map((n) => ({ value: `${n}-20`, label: `N=${n}，关卡数=20` })));
assert.deepStrictEqual(nbackConditions("关卡数量").options, [15, 20, 25, 30, 35].map((total) => ({ value: `3-${total}`, label: `N=3，关卡数=${total}` })));
assert.strictEqual(nbackConditions("N的大小", "N=2，关卡数=20").selected, "3-20", "N-back must preselect the next N condition");
assert.strictEqual(nbackConditions("关卡数量", "N=3，关卡数=35").selected, "3-15", "N-back must wrap to the first level condition");
const focusPrepSource = nback.slice(nback.indexOf("function showFocusPrep()"), nback.indexOf("function hideFocusPrep()"));
function checkRepeatedCondition(acceptContinue, previousCondition = "N=2，关卡数=20") {
  let focused = false;
  let prepVisible = false;
  const condition = { selectedIndex: 0, options: [{ textContent: "N=2，关卡数=20" }, { textContent: "N=3，关卡数=20" }], focus() { focused = true; } };
  Object.defineProperty(condition, "selectedOptions", { get: () => [condition.options[condition.selectedIndex]] });
  let prompts = 0;
  vm.runInNewContext(`${focusPrepSource}\nshowFocusPrep();`, {
    document: { getElementById: (id) => id === "gameCondition" ? condition : { classList: { add() { prepVisible = true; } } } },
    getEvidenceRunGroups: () => [{ records: [{ conditionLabel: previousCondition }] }],
    window: { confirm: () => { prompts++; return acceptContinue; } },
    state: { fields: { stimulusInterval: 2 } }, clampInterval: Number, saveState() {}
  });
  return { selectedIndex: condition.selectedIndex, prompts, focused, prepVisible };
}
assert.deepStrictEqual(checkRepeatedCondition(true), { selectedIndex: 0, prompts: 1, focused: false, prepVisible: true }, "confirming a repeated condition must continue with that condition");
assert.deepStrictEqual(checkRepeatedCondition(false), { selectedIndex: 0, prompts: 1, focused: true, prepVisible: false }, "canceling a repeated condition must return focus to the condition selector");
assert.deepStrictEqual(checkRepeatedCondition(false, "N=4，关卡数=20"), { selectedIndex: 0, prompts: 0, focused: false, prepVisible: true }, "different consecutive conditions must continue without prompting");
assert(nback.includes('id="newMeasurementBtn">继续测量</button>') && nback.includes('检测到您未完成三轮检测，是否需要进入下一页？') && nback.includes('检测到您连续两次选择同一实验条件，是否继续该实验条件？'), "N-back result navigation and measurement warnings must be present");
assert(!/survey-items\s*\{\s*grid-template-columns:\s*repeat\(3/.test(nback), "N-back survey questions must not use narrow three-column cards");
assert(nback.includes("question: 5") && nback.includes('if (stepId === "question") return 4'), "N-back question pagination must contain five pages");
const nbackQuestion = nback.slice(nback.lastIndexOf("function renderQuestionStep()"), nback.lastIndexOf("function renderHypothesisStep()"));
const materialOne = nbackQuestion.slice(nbackQuestion.indexOf('title: "材料一：工作记忆"'), nbackQuestion.indexOf('title: "材料二：N-back任务"'));
const materialTwo = nbackQuestion.slice(nbackQuestion.indexOf('title: "材料二：N-back任务"'), nbackQuestion.indexOf('title: "材料三与材料四'));
const materialFive = nbackQuestion.slice(nbackQuestion.indexOf('title: "材料五：'), nbackQuestion.indexOf('title: "提出研究问题"'));
assert(materialOne.includes('40×6＝240') && materialOne.includes('维持是“记住当前有用的信息”') && !materialOne.includes('memory-table'), "N-back material one must explain maintenance and updating without the table");
assert(materialTwo.indexOf('memory-table-wrap') > materialTwo.indexOf('看到下一个5时') && materialTwo.indexOf('memory-table-wrap') < materialTwo.indexOf('data-open-image-modal="questionNbackModal"'), "N-back working-memory table must follow material two text and precede the illustration button");
assert(nbackQuestion.indexOf('title: "材料三与材料四') < nbackQuestion.indexOf('title: "材料五：') && nbackQuestion.indexOf('title: "材料五：') < nbackQuestion.indexOf('title: "提出研究问题"'), "N-back material five must appear between materials three and four and the question form");
assert(materialFive.includes('research-question-table') && (materialFive.match(/<tbody><tr>|<\/tr><tr>/g) || []).length === 3 && materialFive.includes('小提示：研究问题不需要提前给出答案'), "N-back material five must include three example rows and the writing prompt");
assert(!nbackQuestion.includes('title: "科学探究案例"') && !nbackQuestion.includes("renderInquiryCases()"), "N-back active question pages must omit inquiry cases");
assert(nbackQuestion.includes('title: "提出研究问题"') && nbackQuestion.includes('renderInquiryScaffold("question")'), "N-back final question page must retain research prompts");
const memoryQuestion = source("memory.html");
const memoryPages = memoryQuestion.slice(memoryQuestion.indexOf("const QUESTION_PAGES = ["), memoryQuestion.indexOf("function renderQuestionStep()"));
assert(memoryQuestion.includes("question: 3") && !memoryPages.includes('title: "科学探究案例"'), "memory question pagination must contain three pages without inquiry cases");
assert(nback.includes('title: "材料三与材料四：控制变量和头环"') && nback.includes("merged-reading-page"), "N-back materials three and four must share one page");
assert(nback.includes(".reading-page .page-card p { margin: 0 0 14px; font-size: 18px; line-height: 1.8; }"), "N-back reading pages must use shared reading typography");

const interference = source("interference.html");
const interferencePlan = interference.slice(interference.indexOf("function renderPagedPlanStep()"), interference.indexOf("function renderPlanStep()"));
assert(interference.includes("plan: 5"), "interference plan pagination must contain five pages");
assert(!interferencePlan.includes("interferenceStagePlan") && !interferencePlan.includes("参与者编号") && !interferencePlan.includes("固定材料条件数"), "interference plan must omit removed controls");
assert(interference.includes("interferenceStagePlan: \"\"") && !interference.includes('["干扰阶段补全文字",state.fields.interferenceStagePlan]'), "interference must read legacy stage text without exporting it");
assert(interference.includes(".time-parameter-grid") && interference.includes("grid-template-columns: repeat(3, minmax(0, 1fr))"), "interference time controls must use three desktop columns");
for (const [file, selector] of [["memory.html", ".question-page-actions"], ["nback.html", ".step-page-actions"], ["interference.html", ".question-page-actions"], ["strategies.html", ".question-page-actions"]]) {
  assert(new RegExp(`${selector.replaceAll(".", "\\.")} #stepNextPage\\s*\\{\\s*margin-left:\\s*auto;`).test(source(file)), `${file}: next-page button must stay at the right edge`);
}
assert(!memoryQuestion.includes("padding-right: 112px"), "memory pagination must not shift the next button left at desktop widths");
const sharedExperimentTheme = source("assets/experiment-theme.css");
assert(!sharedExperimentTheme.includes("has-virtual-agent .question-page-actions") && !sharedExperimentTheme.includes("has-virtual-agent .step-page-actions"), "shared virtual-agent styles must not shift pagination controls left");
assert(sharedExperimentTheme.includes("has-virtual-agent .evidence-page .actions"), "evidence actions must retain their existing virtual-agent spacing");

const strategies = source("strategies.html");
assert.match(interference, /\.is-memorizing \.material-block\s*\{[^}]*user-select: none/);
assert(interference.includes('classList.toggle("is-memorizing", phase === "memory")'));
assert.match(strategies, /\.memory-items\s*\{[^}]*user-select: none/);
for (const page of [interference, strategies]) {
  assert.match(page, /addEventListener\("copy",[^}]*session\?\.phase === "memory"[^}]*preventDefault\(\)/);
}
assert(!interference.includes('id="recallVoiceBtn"'));
assert(strategies.includes('id="recallVoiceBtn"') && strategies.includes('addEventListener("click", toggleRecallVoice)'));
{
  const fields = {
    recallInput: { value: "fish", dispatchEvent() {} },
    recallVoiceBtn: { setAttribute() {}, querySelector: () => ({}) },
    recallVoiceStatus: {}, submitRecallBtn: {}
  };
  const voice = {
    session: { phase: "memory" }, recallVoice: null, Event,
    document: { getElementById: id => fields[id] },
    window: { VoiceAssistant: { createSession(callbacks) {
      return {
        isSupported: () => true, getState: () => "recording",
        start: () => callbacks.onStateChange("recording"),
        stop: () => callbacks.onStateChange("finalizing"),
        destroy: () => callbacks.onStateChange("idle"), ...callbacks
      };
    } } }
  };
  vm.runInNewContext(strategies.slice(strategies.indexOf("function clearRecallVoice()"), strategies.indexOf("function startCountdown(")), voice);
  voice.toggleRecallVoice();
  assert.strictEqual(voice.recallVoice, null);
  voice.session.phase = "recall";
  voice.toggleRecallVoice();
  assert(fields.submitRecallBtn.disabled);
  voice.recallVoice.onFinal(" tiger ");
  voice.toggleRecallVoice();
  assert(fields.submitRecallBtn.disabled, "wait for the final transcript before submission");
  voice.recallVoice.onFinal("basket");
  voice.recallVoice.onStateChange("completed");
  assert.strictEqual(fields.recallInput.value, "fish\ntiger\nbasket");
  assert(!fields.submitRecallBtn.disabled);
}
assert(strategies.includes("plan: 7") && !strategies.includes('title: "材料五：突袭测试与结果"'), "strategy plan pagination must contain seven pages");
const strategyPlan = {
  state: { fields: { strategy1: "情景关联", strategy2: "主动回忆", round1MemorySeconds: 65, round2MemorySeconds: 95, round1RelaxSeconds: 35, round2RelaxSeconds: 45 } },
  renderPagedStep: (_, pages) => pages, renderStudyOrder() {}, renderHeadbandPlanPage() {}, renderStrategyRecommendationPage() {}, renderRoundOverview() {},
  escapeHtml: String, renderMaterialTypeSelect: field => field, getPlannedItemCount: () => 6, renderDifficultyControl: (_, label) => label
};
vm.runInNewContext(strategies.slice(strategies.indexOf("function renderPlanStep()"), strategies.indexOf("function renderHeadbandPlanPage()")) +
  strategies.slice(strategies.indexOf("function renderRoundPlanCard("), strategies.indexOf("function getStageLabel(")), strategyPlan);
const planPages = strategyPlan.renderPlanStep();
assert.strictEqual(planPages.length, 7);
for (const round of [1, 2]) {
  const html = planPages[4 + round].content();
  assert.match(html, /材料类型[\s\S]*记忆时间[\s\S]*放松时间[\s\S]*题目总数[\s\S]*初级[\s\S]*中级[\s\S]*高级/);
  for (const param of ["MaterialType", "MemorySeconds", "RelaxSeconds"]) assert(html.includes(`round${round}${param}`));
}
assert(/title: "材料五：主动提取实验设计"[^\n]+\n\s*\{ title: "还原两组实验步骤", content: renderStudyOrder \}/.test(strategies), "sorting must immediately follow the material-five reading");
const studyBoardStart = strategies.indexOf("function studyOrderCorrect()");
const studyBoardSource = strategies.slice(strategies.indexOf("const STUDY_BLOCKS"), strategies.indexOf("const RECOMMENDED_MATERIALS")) +
  strategies.slice(studyBoardStart, strategies.indexOf("function renderStudyOrder()", studyBoardStart));
const studyBoard = { state: { fields: { studyOrder: [] } } };
vm.runInNewContext(studyBoardSource, studyBoard);
for (const [order, correct] of [
  [[null, null, null, null, null, null], false],
  [[2, 3, 0, 5, 1, null], false],
  [[2, 1, 0, 5, 3, 4], false],
  [[0, 3, 2, 5, 1, 4], false],
  [[2, 3, 0, 2, 1, 4], false],
  [[2, 3, 0, 5, 1, 4], true],
  [[5, 3, 4, 2, 1, 0], true]
]) {
  studyBoard.state.fields.studyOrder = order;
  assert.strictEqual(studyBoard.studyOrderCorrect(), correct, "both columns must have the correct order and consume six distinct blocks");
}
assert(strategies.includes(".plan-reading-page { font-size: 18px; line-height: 1.8; }"), "strategy plan must use shared reading typography");
assert(/\.material-match-page \.reading-card p \{[^}]*font-size: 17px; line-height: 1\.7;/.test(strategies), "strategy matching must use the enlarged reading typography");
const strategyInteractions = strategies.slice(strategies.indexOf("function bindQuestionStrategyEvents()"), strategies.indexOf("function bindGameEvents()"));
assert(strategyInteractions.includes("target.dataset.dropPreview") && !strategyInteractions.includes("renderStep()"), "strategy selection and drag previews must update in place");
const strategyQuestion = {};
vm.runInNewContext(strategies.slice(strategies.indexOf("function hasQuestionPair("), strategies.indexOf("function getStrategyExplanations()")), Object.assign(strategyQuestion, {
  EXPERIMENT_STRATEGIES: ["主动回忆", "情景关联"],
  state: { fields: { questionStrategy: "主动回忆", questionStrategy2: "情景关联" } },
  escapeHtml: String, renderInquiryScaffold: () => "", renderStrategyChoice: () => ""
}));
const researchQuestionHtml = strategyQuestion.renderResearchQuestionPage();
assert.strictEqual((researchQuestionHtml.match(/data-question-slot=/g) || []).length, 2, "research question needs two drop targets");
assert(researchQuestionHtml.indexOf("相比简单复述，") < researchQuestionHtml.indexOf("data-question-slot=") && researchQuestionHtml.includes("相比简单复述，"), "the research question must start with the control comparison");
for (const [second, valid] of [["", false], ["主动回忆", false], ["情景关联", true]]) {
  assert.strictEqual(strategyQuestion.hasQuestionPair({ questionStrategy: "主动回忆", questionStrategy2: second }), valid);
}
assert(strategies.includes("accent-color: var(--primary)") && strategies.includes("::-webkit-slider-thumb") && strategies.includes("::-moz-range-thumb"), "strategy difficulty sliders must use the active theme color");
assert(strategies.includes("思考：为什么有的材料适合一种策略，而有的材料适合另一种策略？"), "strategy recommendation must include the reflection prompt");
assert(strategies.includes("中文释义用于辅助记忆，回忆时不需要写出中文。") && strategies.includes("作答顺序不限"), "strategy memory and recall must explain English-only responses and free order");
assert.match(strategies, /class="memory-instruction"><strong>\$\{escapeHtml\(session.strategy\)\}<\/strong>[\s\S]*?renderItems\(session.items\)[\s\S]*?<small class="memory-tip">/);
const puzzle = {
  session: { phase: "relax", puzzlePairs: [], puzzleHits: 0, puzzleAttempts: 0 },
  document: { getElementById: () => ({}) },
  window: { setTimeout(callback, delay) { assert.strictEqual(delay, 160); this.advance = callback; } }
};
vm.runInNewContext(strategies.slice(strategies.indexOf("const PUZZLE_PAIRS"), strategies.indexOf("const EXPERIMENT_STRATEGIES")) +
  strategies.slice(strategies.indexOf("function renderPuzzle("), strategies.indexOf("function showRecall()")), puzzle);
const puzzleGrid = {};
const seenPairs = new Set();
const puzzleClick = index => puzzleGrid.onclick?.({ target: { closest: () => ({ dataset: { index }, classList: { add() {} } }) } });
puzzle.renderPuzzle(puzzleGrid);
for (let index = 0; index < 30; index++) {
  const cells = [...puzzleGrid.innerHTML.matchAll(/data-index="\d+">([^<]+)<\/button>/g)].map(match => match[1]);
  assert.strictEqual(cells.length, 54);
  assert.strictEqual(new Set(cells).size, 2);
  const target = cells.findIndex(value => cells.indexOf(value) === cells.lastIndexOf(value));
  assert(target >= 0, "each puzzle needs one distinct cell");
  seenPairs.add([...new Set(cells)].sort().join(""));
  puzzleClick((target + 1) % cells.length);
  puzzleClick(target);
  puzzleClick(target);
  assert.strictEqual(puzzle.session.puzzleHits, index + 1);
  assert.strictEqual(puzzle.session.puzzleAttempts, (index + 1) * 2);
  puzzle.window.advance();
}
assert.strictEqual(seenPairs.size, 30, "use all pairs before repeating");
assert.strictEqual(typeof puzzleGrid.onclick, "function", "continue after exhausting the pool");
puzzle.session.phase = "recall";
puzzleGrid.innerHTML = "";
puzzle.window.advance();
assert.strictEqual(puzzleGrid.innerHTML, "", "a delayed puzzle must not interrupt recall");
assert(strategies.includes("各项答案之间可用逗号（中文或英文均可）、顿号、空格或换行分隔。") && strategies.includes('aria-describedby="recallInstructions"'), "recall must show the supported separators alongside the input");
assert(strategies.includes('html[data-theme="archive"] body.experiment-page .combination-progress-item:not(.is-complete)') && strategies.includes('html[data-theme="archive"] body.experiment-page .memory-item') && strategies.includes('html[data-theme="archive"] body.experiment-page .quiz-card p'), "strategy archive screens must replace blue accents");
const strategyPageSource = strategies.slice(strategies.indexOf("function getStepPageCount(stepId)"), strategies.indexOf("function renderPagedStep(stepId, pages)")) +
  strategies.slice(strategies.indexOf("function renderEvidenceStep()"), strategies.indexOf("function getNextEvidenceAssignment()"));
for (const [attemptCount, scoreCount] of [[0, 0], [4, 1], [7, 4]]) {
  const context = {
    state: { attemptHistory: Array(attemptCount).fill({}), strategyScores: Array(scoreCount).fill({}) },
    renderPagedStep: (_, pages) => pages,
    renderEvidenceStartPage() {}
  };
  vm.runInNewContext(strategyPageSource, context);
  const pages = vm.runInNewContext('renderEvidenceStep()', context);
  assert(!pages.some(page => page.title === "长时记忆策略评分"), "strategy scoring belongs in a modal");
  if (scoreCount) assert.match(pages[2].title, /^评分历史/);
  assert.strictEqual(pages.length, 2 + Math.ceil(scoreCount / 3), "individual attempts must not add result pages");
  assert.strictEqual(pages.length, vm.runInNewContext('getStepPageCount("evidence")', context), "strategy evidence page count must match its rendered pages");
}
const strategyScoringSource = strategies.slice(strategies.indexOf("function normalizeRecallValue(value, type)"), strategies.indexOf("function updateGameUi(totalSeconds)"));
const resultCardSource = strategies.slice(strategies.indexOf("function renderStrategyRecallDetails("), strategies.indexOf("const TEAM_ROUND_METRICS"));
const scoringContext = {
  getRecordMaterialDetails: (record) => record.itemDetails,
  getRoundLabel: () => "",
  getStageLabel: () => "",
  formatDifficultyCounts: () => "",
  MATERIAL_TYPE_LABELS: { word: "英文单词" },
  BrainPlatform: { time: { formatBeijing: () => "" } },
  state: { fields: {}, studentId: "test" },
  escapeHtml: (value) => String(value ?? "").replaceAll("<", "&lt;")
};
vm.runInNewContext(strategyScoringSource + resultCardSource, scoringContext);
const words = ["cat", "dog", "book", "chair", "bridge"].map((answer) => ({ answer, type: "word" }));
const idioms = ["山清水秀", "欢天喜地", "七上八下"].map((answer) => ({ answer, type: "idiom" }));
const poems = ["海内存知己。", "落红不是无情物。", "床前明月光，疑是地上霜。", "山重水复疑无路，柳暗花明又一村。"].map((answer) => ({ answer, type: "poem" }));
const score = (recall, items) => Array.from(scoringContext.scoreRecall(recall, items), ([index, response]) => [index, response]);
assert.deepStrictEqual(score("ＢＲＩＤＧＥ，dog、book chair\ncat,cat", words), [[4, "ＢＲＩＤＧＥ"], [1, "dog"], [2, "book"], [3, "chair"], [0, "cat"]]);
assert.deepStrictEqual(score("catastrophe doggy 123cat book2", words), [], "substrings and extra letters or digits must not count");
assert.deepStrictEqual(score("欢天喜地　七上八下，山清水秀、山清水秀", idioms).map(([index]) => index), [1, 2, 0]);
assert.deepStrictEqual(score("床前明月光, 疑是地上霜、落红不是无情物\n山重水复疑无路柳暗花明又一村；海内存知己", poems).map(([index]) => index), [2, 1, 3, 0]);
assert.deepStrictEqual(score("床前明月光、疑是地上霜\n床前明月光 疑是地上霜", poems), [[2, "床前明月光、疑是地上霜"]], "a complete poem may use separators, and repeated answers count only once");
assert.deepStrictEqual(score("疑是地上霜，床前明月光；山重水复疑无路", poems), [], "reversing or omitting the halves of a poem does not complete that answer");
assert.deepStrictEqual(score("", words), [], "empty input has no matches");
const resultCard = (orderRequired, recall) => scoringContext.renderStrategyRecallDetails({ orderRequired, recall, itemDetails: words.slice(0, 2), materialType: "word" });
assert.strictEqual((resultCard(false, "dog\ncat").match(/trial-result-row is-correct/g) || []).length, 2, "the result card must use unordered scoring for free recall");
assert.strictEqual((resultCard(true, "dog；cat").match(/trial-result-row is-correct/g) || []).length, 0, "ordered historical records must keep their original result detail");
assert(resultCard(false, "<dog>").includes("&lt;dog>"), "the result card must escape the original submission");

const strategyResultsWindow = {};
vm.runInNewContext(source("assets/strategy-results.js"), { window: strategyResultsWindow });
const roundResultsContext = {
  ...scoringContext,
  BrainStrategyResults: strategyResultsWindow.BrainStrategyResults,
  getRoundLabel: (round) => round === 1 ? "第一大轮" : "第二大轮",
  state: {
    studentId: "test",
    fields: { teammate1Id: "2049", teammate1Round1CorrectDifference: 0, teammate1Round1AccuracyDifference: -16.7, teammate1AvgCorrect: 99 },
    records: [],
    attemptHistory: [{ strategy: "旧测量" }]
  }
};
roundResultsContext.getCompletedRounds = () => roundResultsContext.BrainStrategyResults.completedRounds(roundResultsContext.state.records, "test");
const roundResultsSource = strategies.slice(strategies.indexOf("function renderEvidenceRoundResults("), strategies.indexOf("function getNextEvidenceAssignment()")) +
  strategies.slice(strategies.indexOf("const TEAM_ROUND_METRICS"), strategies.indexOf("function getSystemInfoSheet(")) +
  strategies.slice(strategies.indexOf("function renderAnalysisSummaryPage()"), strategies.indexOf("function renderScoreHistoryCard("));
vm.runInNewContext(strategyScoringSource + resultCardSource + roundResultsSource, roundResultsContext);
function roundPair(round, firstScore, secondScore) {
  return [firstScore, secondScore].map((correctCount, index) => ({
    round, stage: index + 1, studentId: "test", participantId: "test", measurementId: `run-${round}`,
    strategy: index ? (round === 1 ? "情景关联" : "主动回忆") : "简单复述",
    materialType: "word", itemCount: 6, correctCount, itemDetails: [], difficultyCounts: { low: 2, mid: 2, high: 2 }
  }));
}
roundResultsContext.state.records = [...roundPair(1, 2, 1), ...roundPair(2, 4, 4)];
const scoreContext = { state: { strategyScores: [] }, getCompletedRounds: () => strategyResultsWindow.BrainStrategyResults.completedRounds(roundResultsContext.state.records) };
vm.runInNewContext(strategies.slice(strategies.indexOf("const scoreFields ="), strategies.indexOf("function renderScoreRow(")), scoreContext);
const first = { round: 1, strategyName: "情景关联", measurementId: "run-1", scoreAccuracy: 3, scoreUse: 5, scoreConfidence: 1 };
assert.strictEqual(scoreContext.getPendingScore().round, 1);
scoreContext.state.strategyScores.push(first);
assert.strictEqual(scoreContext.getPendingScore().round, 2);
const second = { ...first, round: 2, strategyName: "主动回忆", measurementId: "run-2" };
scoreContext.state.strategyScores.push(second);
for (const invalid of [0, "", null, 2.5, 6]) {
  second.scoreConfidence = invalid;
  assert.strictEqual(scoreContext.getPendingScore().round, 2);
}
second.scoreConfidence = 5;
assert.strictEqual(scoreContext.getPendingScore(), null);
first.measurementId = "previous-attempt";
assert.strictEqual(scoreContext.getPendingScore().round, 1, "a retake requires a new score");
scoreContext.state.strategyScores.push({ strategyName: first.strategyName, scoreAccuracy: 2, scoreUse: 3, scoreConfidence: 4 });
assert.strictEqual(scoreContext.getPendingScore(), null, "an old draft can reuse its matching unlinked score");
roundResultsContext.state.records[1].scoreTotal = null;
assert.strictEqual(scoreContext.getPendingScore().round, 1, "unlinked scores must not bypass new attempts");
const roundCards = roundResultsContext.renderEvidenceRoundResults();
assert.strictEqual((roundCards.match(/class="run-result-card"/g) || []).length, 2, "evidence must display one card per main round");
assert.match(roundCards, /<h4>第一大轮<\/h4>[\s\S]+<h4>第二大轮<\/h4>/);
assert(!roundCards.includes("旧测量") && !roundCards.includes("第一小轮"), "retakes and individual small rounds must not appear as separate cards");
const differenceSummary = roundResultsContext.renderAnalysisSummaryPage();
assert.match(differenceSummary, /第一大轮[\s\S]+<strong>-1<\/strong>[\s\S]+<strong>-16\.7<\/strong>/, "differences must use the original paired correct counts");
assert.match(differenceSummary, /第二大轮[\s\S]+<strong>0<\/strong>[\s\S]+<strong>0<\/strong>/, "zero is a valid difference");
assert(!/平均|bar-|chart/.test(differenceSummary), "analysis shows paired differences without averages or bars");
const groupTable = roundResultsContext.renderTeamResultTable();
assert.match(groupTable, /teammate1Round1CorrectDifference" value="0"/);
assert.match(groupTable, /teammate1Round1AccuracyDifference" value="-16\.7"/);
assert.match(groupTable, /teammate1Round2AccuracyDifference" value=""/);
assert(!/平均|99/.test(groupTable), "legacy averages cannot be used as teammate differences");
const [, groupRows] = JSON.parse(JSON.stringify(roundResultsContext.getTeamResultSheet()));
assert.deepStrictEqual(groupRows[1], ["本人", "test", -1, -16.7, 0, 0]);
assert.deepStrictEqual(groupRows[2], ["组员1", "2049", 0, -16.7, "", ""]);
roundResultsContext.state.records = roundPair(1, 2, 1).slice(0, 1);
assert.strictEqual((roundResultsContext.renderAnalysisSummaryPage().match(/待完成测量/g) || []).length, 2, "unpaired records must not appear as zero differences");

for (const file of [
  "cloudfunctions/generateLearningDiagnosis/index.js",
  "cloudfunctions/generateExperimentMemory/index.js",
  "cloudfunctions/getLearningDiagnosis/index.js"
]) {
  const cloudSource = source(file);
  assert(cloudSource.includes("postMeta: 5"), `${file}: metacognition completion count must be five`);
  assert(!cloudSource.includes("postMeta: 6"), `${file}: legacy six-question requirement must be removed`);
}

console.log("Shared four-experiment UI and five-question survey contracts passed.");
