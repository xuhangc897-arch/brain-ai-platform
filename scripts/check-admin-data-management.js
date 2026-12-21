"use strict";

const assert = require("assert");
const Module = require("module");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function matches(document, condition) {
  return Object.entries(condition || {}).every(([key, value]) => document[key] === value);
}

function createMock(initial, currentUid = "teacher-1") {
  const stores = Object.fromEntries(Object.entries(initial).map(([name, values]) => [name, new Map(values.map((value) => [value._id, clone(value)]))]));
  let uid = currentUid;
  function collection(name) {
    if (!stores[name]) stores[name] = new Map();
    const store = stores[name];
    function query(condition = {}) {
      let offset = 0;
      let maximum = Infinity;
      let order = null;
      let fields = null;
      return {
        orderBy(key, direction) { order = { key, direction }; return this; },
        skip(value) { offset = Number(value) || 0; return this; },
        limit(value) { maximum = Number(value) || 0; return this; },
        field(value) { fields = value; return this; },
        async get() {
          let values = Array.from(store.values()).filter((item) => matches(item, condition));
          if (order) values.sort((left, right) => String(left[order.key] || "").localeCompare(String(right[order.key] || "")) * (order.direction === "desc" ? -1 : 1));
          let page = values.slice(offset, offset + maximum);
          if (fields) page = page.map((item) => {
            const projected = { _id: item._id };
            for (const field of Object.keys(fields)) {
              const keys = field.split(".");
              const value = keys.reduce((parent, key) => parent?.[key], item);
              if (value === undefined) continue;
              let target = projected;
              for (const key of keys.slice(0, -1)) target = target[key] ||= {};
              target[keys.at(-1)] = value;
            }
            return projected;
          });
          return { data: clone(page) };
        }
      };
    }
    return {
      async add(document) {
        if (store.has(document._id)) throw Error("DUPLICATE");
        store.set(document._id, clone(document));
        return { id: document._id };
      },
      where(condition) { return query(condition); },
      orderBy(key, direction) { return query().orderBy(key, direction); },
      doc(id) {
        return {
          async get() { return { data: store.has(id) ? [clone(store.get(id))] : [] }; },
          async set(document) { store.set(id, Object.assign({ _id: id }, clone(document))); return {}; },
          async update(changes) { store.set(id, Object.assign({}, store.get(id), clone(changes))); return {}; },
          async remove() { store.delete(id); return {}; }
        };
      }
    };
  }
  const sdk = {
    SYMBOL_CURRENT_ENV: "test",
    getCloudbaseContext: () => ({ TCB_UUID: uid }),
    init: () => ({ database: () => ({ collection, serverDate: () => ({ $date: "2026-08-08T00:00:00.000Z" }) }) })
  };
  return { sdk, stores, setUid(value) { uid = value; } };
}

function load(relativePath, sdk) {
  const filename = path.join(root, relativePath);
  delete require.cache[require.resolve(filename)];
  const originalLoad = Module._load;
  Module._load = function(request, parent, isMain) {
    if (request === "@cloudbase/node-sdk") return sdk;
    return originalLoad.call(this, request, parent, isMain);
  };
  try { return require(filename); } finally { Module._load = originalLoad; }
}

function baseData() {
  return {
    answers: {},
    experimentResults: {},
    knowledgeQuiz: { attempts: [] },
    surveys: {},
    reflections: {},
    aiSummary: { usageCount: 0 }
  };
}

(async () => {
  const mock = createMock({
    teachers: [{ _id: "t1", uid: "teacher-1", active: true, role: "teacher" }],
    students: [
      { _id: "s2", studentId: "002", name: "李同学", class: "一班", group: "2组", password: "secret-2" },
      { _id: "s1", studentId: "001", name: "王同学", class: "一班", group: "1组", password: "secret-1" }
    ],
    experiment_submissions: [],
    ai_chat_records: [
      { _id: "ai-1", studentId: "001", studentName: "王同学", className: "一班", groupName: "1组", experimentId: "memory", question: "测试", answer: "回答", timestamp: "2026-08-08T10:30:00.000Z" }
    ],
    student_memories: [
      { _id: "memory-1", studentId: "001", studentName: "王同学", className: "一班", groupName: "1组", experimentId: "memory", updatedAt: "2026-08-08T10:30:00.000Z" }
    ],
    learning_diagnoses: [
      { _id: "diagnosis-1", recordType: "version", studentId: "001", studentName: "王同学", className: "一班", groupName: "1组", generatedAt: "2026-08-08T10:30:00.000Z" }
    ],
    experimentRecords: [
      { _id: "legacy-good", recordType: "submission", module: "memory" },
      { _id: "legacy-ai", recordType: "submission", module: "aiChat" }
    ]
  });

  const getStudents = load("cloudfunctions/getStudentsAdmin/index.js", mock.sdk);
  mock.setUid("");
  assert.strictEqual((await getStudents.main({ limit: 1 })).code, "FORBIDDEN");
  mock.setUid("teacher-1");
  const firstPage = await getStudents.main({ limit: 1, skip: 0 });
  assert.strictEqual(firstPage.ok, true);
  assert.strictEqual(firstPage.records[0].studentId, "001");
  assert.strictEqual(firstPage.hasMore, true);
  assert.strictEqual(Object.prototype.hasOwnProperty.call(firstPage.records[0], "password"), false);
  const filteredStudents = await getStudents.main({ studentId: "002", name: "李同学", class: "一班", group: "2组" });
  assert.strictEqual(filteredStudents.records.length, 1);
  assert.strictEqual(filteredStudents.records[0].studentId, "002");
  assert.strictEqual((await getStudents.main({ name: "不存在" })).records.length, 0);
  assert.strictEqual((await getStudents.main({ studentId: "00" })).records.length, 2);
  assert.strictEqual((await getStudents.main({ name: "李" })).records[0].studentId, "002");
  assert.strictEqual((await getStudents.main({ class: "一" })).records.length, 2);
  assert.strictEqual((await getStudents.main({ group: "2" })).records[0].studentId, "002");

  const updateStudent = load("cloudfunctions/updateStudentAdmin/index.js", mock.sdk);
  mock.setUid("");
  assert.strictEqual((await updateStudent.main({ studentId: "002", name: "李同学", class: "二班", group: "2组" })).code, "FORBIDDEN");
  mock.setUid("teacher-1");
  assert.strictEqual((await updateStudent.main({ studentId: "002", name: "李同学", class: "二班", group: "2组" })).code, "UPDATED");
  assert.strictEqual(mock.stores.students.get("s2").class, "二班");
  assert.strictEqual(mock.stores.students.get("s2").password, "secret-2");
  assert.strictEqual((await updateStudent.main({ studentId: "002", name: "李同学", class: "二班", group: "2组", password: "new-secret" })).code, "UPDATED");
  assert.strictEqual(mock.stores.students.get("s2").password, "new-secret");

  const deleteStudent = load("cloudfunctions/deleteStudentAdmin/index.js", mock.sdk);
  assert.strictEqual((await deleteStudent.main({ studentId: "missing" })).code, "NOT_FOUND");
  assert.strictEqual((await deleteStudent.main({ studentId: "002" })).code, "DELETED");
  assert.strictEqual(mock.stores.students.has("s2"), false);
  mock.stores.students.set("duplicate-a", { _id: "duplicate-a", studentId: "001" });
  assert.strictEqual((await deleteStudent.main({ studentId: "001" })).code, "DUPLICATE_STUDENT_ID");
  mock.stores.students.delete("duplicate-a");

  const createRecord = load("cloudfunctions/createExperimentRecordAdmin/index.js", mock.sdk);
  assert.strictEqual((await createRecord.main({ studentId: "001", experimentId: "memory", submissionTime: "bad", data: baseData() })).code, "INVALID_SUBMISSION_TIME");
  const created = await createRecord.main({ studentId: "001", experimentId: "memory", submissionTime: "2026-08-08T10:30", data: baseData() });
  assert.strictEqual(created.code, "CREATED");
  const stored = mock.stores.experiment_submissions.get(created.recordId);
  assert.strictEqual(stored.studentName, "王同学");
  assert.strictEqual(stored.adminCreated, true);
  assert.strictEqual(stored.createdByUid, "teacher-1");
  const updateRecord = load("cloudfunctions/updateExperimentRecordAdmin/index.js", mock.sdk);
  const edited = baseData();
  edited.answers = { question: "修正答案" };
  mock.setUid("");
  assert.strictEqual((await updateRecord.main({ sourceCollection: "experiment_submissions", recordId: created.recordId, data: edited })).code, "FORBIDDEN");
  mock.setUid("teacher-1");
  assert.strictEqual((await updateRecord.main({ sourceCollection: "experiment_submissions", recordId: created.recordId, data: edited })).code, "UPDATED");
  assert.strictEqual(mock.stores.experiment_submissions.get(created.recordId).answers.question, "修正答案");
  assert.strictEqual(mock.stores.experiment_submissions.get(created.recordId).studentId, "001");

  const submissionAdmin = load("cloudfunctions/getExperimentSubmissionsAdmin/index.js", mock.sdk);
  assert.strictEqual((await submissionAdmin.main({ studentName: "王同学", groupName: "1组" })).records.length, 1);
  assert.strictEqual((await submissionAdmin.main({ studentName: "王" })).records.length, 1);
  assert.strictEqual((await submissionAdmin.main({ studentId: "00" })).records.length, 1);
  assert.strictEqual((await submissionAdmin.main({ studentName: "其他同学" })).records.length, 0);
  const bulkMock = createMock({
    teachers: [{ _id: "t1", uid: "teacher-1", active: true, role: "teacher" }],
    students: [{ _id: "s1", studentId: "001", name: "更新姓名", class: "三班", group: "1组" }],
    experiment_submissions: Array.from({ length: 501 }, (_, index) => ({
      _id: `bulk-${index}`, studentId: index === 500 ? "101" : "001", studentName: index === 500 ? "历史学生" : "旧姓名",
      experimentId: "screening", experimentResults: { answered: 12 }, uploadedAt: "2026-08-08T10:30:00.000Z"
    })),
    experimentRecords: [{ _id: "legacy-run", recordType: "submission", module: "memory", studentId: "001",
      uploadedAt: { $date: "2026-08-09T10:30:00.000Z" }, data: { submitAction: "generateReport", fullState: { records: [{}, {}] } } }]
  });
  const bulkAdmin = load("cloudfunctions/getExperimentSubmissionsAdmin/index.js", bulkMock.sdk);
  const firstRecordPage = await bulkAdmin.main({ exportAll: true });
  assert.strictEqual(firstRecordPage.records.length, 30);
  assert.strictEqual(firstRecordPage.total, 502);
  assert.strictEqual(firstRecordPage.records[0].recordId, "legacy-run");
  assert.strictEqual(firstRecordPage.records[0].detailCount, 2);
  assert.strictEqual(firstRecordPage.records[0].submitAction, "generateReport");
  assert.strictEqual(firstRecordPage.records[1].detailCount, 12);
  assert(firstRecordPage.records.every((record) => !record.data && !record.payload));
  const secondPage = await bulkAdmin.main({ skip: 30 });
  assert.strictEqual(secondPage.records.length, 30);
  assert.strictEqual(secondPage.total, 502);
  assert.strictEqual(new Set([...firstRecordPage.records, ...secondPage.records].map((record) => record.recordId)).size, 60);
  const filtered = await bulkAdmin.main({ module: "screening", studentName: "更新", studentId: "00", className: "三", groupName: "1", skip: 480 });
  assert.strictEqual(filtered.total, 500);
  assert.strictEqual(filtered.records.length, 20);
  assert.strictEqual((await bulkAdmin.main({ studentName: "历史" })).total, 1);
  assert.strictEqual((await bulkAdmin.main({ studentName: "旧姓名" })).total, 0);
  const aiAdmin = load("cloudfunctions/getAiChatRecordsAdmin/index.js", mock.sdk);
  assert.strictEqual((await aiAdmin.main({ studentName: "王同学", sourceModule: "memory" })).records.length, 1);
  assert.strictEqual((await aiAdmin.main({ groupName: "1" })).records.length, 1);
  assert.strictEqual((await aiAdmin.main({ studentName: "王同学", sourceModule: "nback" })).records.length, 0);
  const memoryAdmin = load("cloudfunctions/getStudentMemoriesAdmin/index.js", mock.sdk);
  assert.strictEqual((await memoryAdmin.main({ studentName: "王同学", groupName: "1组" })).records.length, 1);
  assert.strictEqual((await memoryAdmin.main({ className: "一" })).records.length, 1);
  const diagnosisAdmin = load("cloudfunctions/getLearningDiagnosesAdmin/index.js", mock.sdk);
  assert.strictEqual((await diagnosisAdmin.main({ studentName: "王同学", groupName: "1组" })).records.length, 1);
  assert.strictEqual((await diagnosisAdmin.main({ studentId: "00" })).records.length, 1);
  Object.assign(mock.stores.experimentRecords.get("legacy-good"), { studentId: "001", studentName: "王同学", className: "一班", groupName: "1组" });
  const legacyRecordsAdmin = load("cloudfunctions/getExperimentRecords/index.js", mock.sdk);
  assert.strictEqual((await legacyRecordsAdmin.main({ studentId: "00" })).records.length, 1);
  assert.strictEqual((await legacyRecordsAdmin.main({ exportAll: true })).records.length, 2);
  const deleteRecord = load("cloudfunctions/deleteExperimentRecordAdmin/index.js", mock.sdk);
  assert.strictEqual((await deleteRecord.main({ sourceCollection: "student_memories", recordId: "x" })).code, "INVALID_COLLECTION");
  assert.strictEqual((await deleteRecord.main({ sourceCollection: "experimentRecords", recordId: "legacy-ai" })).code, "NOT_FORMAL_SUBMISSION");
  assert.strictEqual((await deleteRecord.main({ sourceCollection: "experimentRecords", recordId: "legacy-good" })).code, "DELETED");
  assert.strictEqual((await deleteRecord.main({ sourceCollection: "experiment_submissions", recordId: created.recordId })).code, "DELETED");
  const legacyView = submissionAdmin.__test.asLegacyDashboardRecord({ _id: "legacy-id", recordType: "submission", module: "memory" });
  assert.strictEqual(legacyView.recordId, "legacy-id");
  assert.strictEqual(legacyView.sourceCollection, "experimentRecords");

  const initStudentsSource = fs.readFileSync(path.join(root, "admin/initStudents.html"), "utf8");
  const dashboardSource = fs.readFileSync(path.join(root, "admin/dashboard.html"), "utf8");
  assert(initStudentsSource.includes('href="../index.html"'));
  assert(initStudentsSource.includes('name: "getStudentsAdmin"'));
  assert(initStudentsSource.includes('id="studentIdFilter"'));
  assert(initStudentsSource.includes('id="exportStudentsBtn"'));
  assert(initStudentsSource.includes('id="openExcelImportBtn"'));
  assert(initStudentsSource.includes('"导入成功！"'));
  assert(initStudentsSource.includes('name: "deleteStudentAdmin"'));
  assert(initStudentsSource.includes('name: "updateStudentAdmin"'));
  assert(dashboardSource.includes('name: "createExperimentRecordAdmin"'));
  assert(dashboardSource.includes('name: "deleteExperimentRecordAdmin"'));
  assert(dashboardSource.includes('name: "updateExperimentRecordAdmin"'));
  assert(!initStudentsSource.includes('window.db.collection("students")'));
  assert(!dashboardSource.includes('window.db.collection("experiment_submissions")'));

  const loadStudentsCode = initStudentsSource.slice(initStudentsSource.indexOf("    async function loadStudents()"), initStudentsSource.indexOf("    function openDeleteStudentDialog"));
  const accountRows = Array.from({ length: 105 }, (_, index) => ({ studentId: String(index + 1).padStart(3, "0"), name: index === 104 ? "新姓名" : "其他", class: "三班", group: "2组" }));
  let exportedWorkbook = null;
  const studentPage = { isLoggedIn: true, studentPrevBtn: {}, studentNextBtn: {}, exportStudentsBtn: {}, studentListStatus: {}, STUDENT_PAGE_SIZE: 100,
    studentPageSkip: 0, studentHasMore: false, currentStudents: [], filteredStudents: [], renderStudentList() {}, getErrorMessage: (error) => error.message,
    assertXlsxLoaded() {}, XLSX: { utils: { aoa_to_sheet: (rows) => ({ rows }), book_new: () => ({}), book_append_sheet: (workbook, sheet) => { workbook.sheet = sheet; } },
      writeFile: (workbook, filename) => { exportedWorkbook = { workbook, filename }; } },
    studentFilters: { studentId: { value: "" }, name: { value: "新姓" }, class: { value: "" }, group: { value: "" } },
    window: { app: { async callFunction({ data }) { return { result: { ok: true, records: accountRows.slice(data.skip, data.skip + data.limit), hasMore: data.skip + data.limit < accountRows.length } }; } } } };
  vm.createContext(studentPage);
  await vm.runInContext(`${loadStudentsCode}\nloadStudents()`, studentPage);
  assert.strictEqual(studentPage.currentStudents.length, 1);
  assert.strictEqual(studentPage.currentStudents[0].studentId, "105");
  assert.strictEqual(studentPage.studentListStatus.textContent, "共找到 1 个学生账号。");
  vm.runInContext("exportStudents()", studentPage);
  assert.strictEqual(exportedWorkbook.filename, "学生名单.xlsx");
  assert.deepStrictEqual(Array.from(exportedWorkbook.workbook.sheet.rows[0]), ["学号", "姓名", "班级", "小组"]);
  assert.strictEqual(exportedWorkbook.workbook.sheet.rows.length, 2);
  assert.deepStrictEqual(Array.from(exportedWorkbook.workbook.sheet.rows[1]), ["105", "新姓名", "三班", "2组"]);
  studentPage.studentFilters.name.value = "";
  await vm.runInContext("loadStudents()", studentPage);
  vm.runInContext("exportStudents()", studentPage);
  assert.strictEqual(exportedWorkbook.workbook.sheet.rows.length, 106, "导出应包含筛选后的全部分页");
  assert.strictEqual(exportedWorkbook.workbook.sheet.rows[1][0], "001", "学号应保持文本前导零");
  studentPage.studentFilters.name.value = "不存在的学生";
  await vm.runInContext("loadStudents()", studentPage);
  exportedWorkbook = null;
  vm.runInContext("exportStudents()", studentPage);
  assert.strictEqual(exportedWorkbook, null, "空筛选结果不应生成文件");

  const recordQueryCode = dashboardSource.slice(dashboardSource.indexOf("    function withCurrentProfile("), dashboardSource.indexOf("    async function loadRecords("));
  const oldRecord = { studentId: "105", studentName: "旧姓名", className: "旧班", groupName: "1组", createdAt: "2026-08-08T10:30:00.000Z",
    data: { studentId: "105", studentName: "旧姓名", className: "旧班", groupName: "1组", fullState: { studentId: "105", studentName: "旧姓名", className: "旧班", groupName: "1组" } } };
  const recordPage = { studentProfiles: new Map([["105", { studentId: "105", name: "新姓名", class: "三班", group: "2组" }]]),
    window: { app: { async callFunction({ data }) { assert.strictEqual(data.studentId, "105"); return { result: { ok: true, records: [clone(oldRecord), { studentId: "1105", studentName: "新姓名" }] } }; } } } };
  vm.createContext(recordPage);
  const queryRecords = vm.runInContext(`${recordQueryCode}\nfetchAiRecords`, recordPage);
  const linkedRecords = await queryRecords({ module: "aiChat", recordType: "submission", studentId: "", studentName: "新姓", className: "", groupName: "", limit: 100 });
  assert.strictEqual(linkedRecords.length, 1);
  assert.strictEqual(linkedRecords[0].studentName, "新姓名");
  assert.strictEqual(linkedRecords[0].className, "三班");
  assert.strictEqual(linkedRecords[0].groupName, "2组");
  assert.strictEqual(linkedRecords[0].data.fullState.studentName, "新姓名");
  assert.strictEqual(linkedRecords[0].data.fullState.groupName, "2组");
  assert.strictEqual(oldRecord.studentName, "旧姓名");
  const actions = [];
  const exportPage = { studentProfiles: new Map(), TextDecoder, atob, window: { app: { async callFunction({ name, data }) {
    assert.strictEqual(name, "getExperimentSubmissionsAdmin");
    actions.push(data.action);
    const result = await bulkAdmin.main(data);
    assert(Buffer.byteLength(JSON.stringify(JSON.stringify(result))) < 6_000_000, "CloudBase 响应连同 JSON 转义须低于 6MB");
    return { result };
  } } } };
  vm.createContext(exportPage);
  const exportRecords = vm.runInContext(`${recordQueryCode}\nfetchExperimentExport`, exportPage);
  const exported = await exportRecords({ recordType: "submission", studentName: "更新" });
  assert.strictEqual(exported.length, 501, "导出须跨引用分页读取全部筛选结果");
  assert.strictEqual(new Set(exported.map((record) => record.recordId)).size, 501);
  assert.strictEqual(exported[0].data.fullState.records.length, 2);
  assert.strictEqual(exported[1].data.fullState.answered, 12);
  assert.strictEqual(actions.filter((action) => action === "references").length, 2);

  const longAnswer = '汉字😀"\\\n'.repeat(530_000);
  bulkMock.stores.experiment_submissions.get("bulk-500").answers = { question: longAnswer };
  const largeExport = await exportRecords({ studentName: "历史" });
  assert.strictEqual(largeExport.length, 1);
  assert.strictEqual(largeExport[0].data.fullState.fields.question, longAnswer);
  assert(actions.filter((action) => action === "chunk").length > 1);
  bulkMock.setUid("");
  assert.strictEqual((await bulkAdmin.main({ action: "details", references: [{ recordId: "bulk-500", sourceCollection: "experiment_submissions" }] })).code, "FORBIDDEN");
  const duelSheetCode = dashboardSource.slice(dashboardSource.indexOf("    function buildDuelTrialSheet("), dashboardSource.indexOf("    async function exportExcel()"));
  const duelSheet = vm.runInNewContext(`${duelSheetCode}\nbuildDuelTrialSheet`, {});
  const duelRows = duelSheet([{ module: "duel", studentId: "105", recordId: "run-1", data: { experimentResults: {
    formId: 9, completedRounds: [{ round: 1, practice: false, restudyEvents: [], trials: [
      { trialIndex: 1, itemId: "W01", jol: { value: 6, events: [{ reactionMs: 123 }], confirmationReactionMs: 150 },
        recognitionReactionMs: 456, confidenceEvents: [{ reactionMs: 789 }], withdrawn: true,
        correctBeforeWithdrawal: true, correctAfterWithdrawal: null, score: 0, withdrawalDecision: { reactionMs: 345 } }
    ] }] } } }])[0][1];
  assert.strictEqual(duelRows.length, 2);
  assert.strictEqual(duelRows[1][14], 123);
  assert.strictEqual(duelRows[1][18], 456);
  assert.strictEqual(duelRows[1][21], 789);
  assert.strictEqual(duelRows[1][22], "撤回");
  assert.strictEqual(duelRows[1][24], 1);
  assert.strictEqual(duelRows[1][25], "");

  const cloudbaseConfig = JSON.parse(fs.readFileSync(path.join(root, "cloudbase.json"), "utf8"));
  const configuredFunctions = new Set(cloudbaseConfig.functions.map((item) => item.name));
  ["getStudentsAdmin", "deleteStudentAdmin", "updateStudentAdmin", "createExperimentRecordAdmin", "deleteExperimentRecordAdmin", "updateExperimentRecordAdmin"].forEach((name) => assert(configuredFunctions.has(name)));

  const portfolioMock = createMock({
    teachers: [{ _id: "t", uid: "teacher-1", active: true, role: "teacher", portfolioClasses: ["A"] }],
    students: [{ _id: "s", studentId: "001", name: "甲", class: "A", group: "2" },
      { _id: "b", studentId: "002", name: "乙", class: "B", group: "3" }],
    experimentRecords: [{ _id: "legacy", studentId: "009", studentName: "甲", className: "A",
      groupName: "1", recordType: "submission", module: "memory" }],
    experiment_submissions: Array.from({ length: 101 }, (_, i) => ({
      _id: "r" + i, studentId: "001", studentName: "甲", className: "A", groupName: "2",
      experimentId: i === 99 ? "strategies" : "nback", answers: { secret: "never-return" }
    }))
  });
  const portfolio = load("cloudfunctions/portfolioIdentityAdmin/index.js", portfolioMock.sdk);
  const list = () => portfolio.main({ action: "list", className: "A" });
  for (const uid of ["", "student"]) {
    portfolioMock.setUid(uid);
    assert.strictEqual((await list()).code, "FORBIDDEN");
  }
  portfolioMock.setUid("teacher-1");
  assert.strictEqual((await portfolio.main({ action: "list", className: "B" })).code, "FORBIDDEN");
  assert.deepStrictEqual((await portfolio.main({ action: "classes" })).classes, ["A"]);
  const initial = await list();
  assert.strictEqual(initial.rows.length, 1);
  assert.strictEqual(initial.rows[0].groupChanged, true);
  assert.deepStrictEqual(initial.members[0].experiments, ["nback", "strategies"]);
  assert(!JSON.stringify(initial).includes("never-return"));
  const request = { action: "inquiry", className: "A", studentId: "001", sourceIds: ["009", "002"] };
  assert.strictEqual((await portfolio.main({ ...request, className: "B" })).code, "FORBIDDEN");
  assert.strictEqual((await portfolio.main({ ...request, studentId: "002" })).code, "NOT_FOUND");
  assert.strictEqual((await portfolio.main({ ...request, studentId: "" })).code, "INVALID_INPUT");
  assert.strictEqual((await portfolio.main(request)).inquiry.sections[0].count, 0);
  const database = portfolioMock.stores;
  database.experimentRecords.get("legacy").data = { fullState: {
    fields: { question: "容量是多少？", finalConclusion: "约5个", reflection_individual: "never-return" },
    records: [{ runId: "one", finalCapacity: 5 }, { runId: "one", finalCapacity: 5 },
      { runId: "two", capacityStatus: "below_start", finalCapacity: 0 }, { studentId: "002", finalCapacity: 9 }]
  } };
  const latest = database.experiment_submissions.get("r100");
  latest.uploadedAt = "2026-12-01T00:00:00Z";
  latest.answers.researchQuestion = "N 如何影响表现？";
  latest.experimentResults = { testRuns: [
    { runId: "1", recordType: "observe", isCorrect: null },
    { runId: "1", recordType: "answer", isCorrect: true },
    { runId: "1", recordType: "answer", isCorrect: false },
    { runId: "1", recordType: "miss", isCorrect: "miss" },
    { runId: "2", response: "漏答", isCorrect: false }
  ] };
  const strategy = (stage, n, measurementId) => ({ round: 1, stage, measurementId,
    strategy: stage === 1 ? "简单复述" : "主动回忆", correctCount: n, itemCount: 6, recall: "never-return" });
  database.experiment_submissions.get("r99").experimentResults = {
    attemptHistory: [strategy(1, 2, "m1"), strategy(2, 5, "m1"), strategy(1, 3, "m2"), strategy(2, 2, "m2")],
    records: [strategy(1, 3, "m2"), strategy(2, 2, "m2")]
  };
  const context = { window: {} };
  for (const file of ["assets/experiment-registry.js", "assets/strategy-results.js", "admin/portfolio-data.js"]) {
    vm.runInNewContext(fs.readFileSync(path.join(root, file), "utf8"), context);
  }
  const buildInquiry = context.window.BrainInquiryPortfolio.build;
  const confirm = { ...initial.rows[0], className: "A", action: "confirm" };
  assert.strictEqual((await portfolio.main({ ...confirm, currentId: "002" })).code, "INVALID_INPUT");
  const simultaneous = await Promise.all([portfolio.main(confirm), portfolio.main(confirm)]);
  assert.strictEqual(simultaneous.filter(result => result.ok).length, 1);
  assert.strictEqual((await portfolio.main(confirm)).code, "STALE");
  const linked = await list();
  assert.deepStrictEqual(linked.members[0].sourceIds, ["001", "009"]);
  assert.deepStrictEqual(linked.members[0].experiments, ["memory", "nback", "strategies"]);
  const batch = { action: "batch", className: "A", studentIds: ["001"], batchVersion: linked.batchVersion };
  const requestBatch = options => portfolio.main({ ...batch, ...options });
  assert.strictEqual(linked.rosterCount, 1);
  assert.strictEqual((await requestBatch({ batchVersion: initial.batchVersion })).code, "STALE");
  assert.strictEqual((await requestBatch({ className: "B" })).code, "FORBIDDEN");
  assert.strictEqual((await requestBatch({ studentIds: ["002"] })).code, "NOT_FOUND");
  for (const studentIds of [[], ["001", "001"], ["001", "2", "3", "4", "5"], [1]]) {
    assert.strictEqual((await requestBatch({ studentIds })).code, "INVALID_INPUT");
  }
  portfolioMock.setUid("student");
  assert.strictEqual((await requestBatch()).code, "FORBIDDEN");
  portfolioMock.setUid("teacher-1");
  const response = await portfolio.main(request);
  assert.deepStrictEqual((await requestBatch({ sourceIds: ["002"] })).inquiries, [response.inquiry]);
  database.experimentRecords.get("legacy").updatedAt = 2;
  assert.strictEqual((await requestBatch()).code, "STALE");
  delete database.experimentRecords.get("legacy").updatedAt;
  assert(response.ok && !JSON.stringify(response).includes("never-return"));
  const [capacity, working, missing, comparison] = buildInquiry(response.inquiry).sections;
  assert.strictEqual(capacity.sourceId, "009");
  assert.strictEqual(capacity.runs.length, 2);
  assert.strictEqual(capacity.runs[0].capacity, 5);
  assert.strictEqual(capacity.runs[1].capacity, null);
  assert.strictEqual(capacity.excluded, 1);
  assert.strictEqual(working.count, 100);
  assert.strictEqual(working.question, latest.answers.researchQuestion);
  assert.strictEqual(working.runs[0].accuracy, 50);
  assert.strictEqual(working.runs[0].missed, 1);
  assert.strictEqual(working.runs[1].accuracy, null);
  assert.strictEqual(working.runs[1].missed, 1);
  assert.strictEqual(missing.status, "未提交");
  assert.strictEqual(comparison.runs.length, 2);
  assert.strictEqual(comparison.runs[0].points, 50);
  assert.strictEqual(comparison.runs[1].points, -16.7);
  const interference = { _id: "pair", className: "A", studentId: "001", studentName: "甲", experimentId: "interference",
    answers: { conclusion_individual: "结论是否可信：是" }, experimentResults: { records: [
      { measurementId: "pair", round: 2, score: 2, fullScore: 6 },
      { measurementId: "pair", round: 1, score: 4, fullScore: 6 },
      { round: 1, score: 0, fullScore: 6 }
    ] } };
  database.experiment_submissions.set("pair", interference);
  const pair = buildInquiry((await portfolio.main(request)).inquiry).sections[2];
  assert.strictEqual(pair.runs[0].points, 33.3);
  assert.strictEqual(pair.runs[1].points, null);
  assert.strictEqual(pair.conclusion, "");
  interference.experimentResults.records = [];
  const noRuns = buildInquiry((await portfolio.main(request)).inquiry).sections[2];
  assert.strictEqual(noRuns.status, "需核对");
  assert.strictEqual(noRuns.runs.length, 0);
  database.experiment_submissions.delete("pair");
  // A current number can have other names in both collections. Keep only that
  // owner's own submissions and confirmed old number, including across batches.
  const reused = [
    { _id: "different", studentId: "001", studentName: "乙", experimentId: "memory" },
    { _id: "blank", studentId: "001", studentName: "", experimentId: "interference" },
    { _id: "other", studentId: "003", studentName: "甲", experimentId: "strategies" },
    { _id: "own", studentId: "003", studentName: "丙", experimentId: "memory",
      answers: { question: "本人提交" } }
  ];
  database.students.set("current", { _id: "current", studentId: "003", name: "丙", class: "A" });
  for (const row of reused) database.experiment_submissions.set(row._id, {
    className: "A", uploadedAt: 555, answers: { question: "do-not-copy" }, ...row
  });
  database.experimentRecords.set("mismatch", { _id: "mismatch", studentId: "003", studentName: "甲",
    className: "A", recordType: "submission", module: "memory", createdAt: 999,
    data: { answers: { question: "do-not-copy" } } });
  const checked = await list();
  assert.deepStrictEqual(checked.rows.filter(r => r.status === "conflict").map(r => r.oldId), ["001", "003"]);
  const owner = checked.members.find(m => m.studentId === "003");
  assert.deepStrictEqual(owner.experiments, ["memory"]);
  assert.deepStrictEqual(owner.withheld, ["memory", "strategies"]);
  assert.deepStrictEqual(checked.members.find(m => m.studentId === "001").sourceIds, ["001", "009"]);
  const readBoth = () => requestBatch({ batchVersion: checked.batchVersion, studentIds: ["001", "003"] });
  const combined = await readBoth();
  assert(combined.ok && !JSON.stringify(combined).includes("do-not-copy"));
  assert.strictEqual(combined.inquiries[0].sections[0].sourceId, "009");
  assert.strictEqual(combined.inquiries[0].sections[0].count, 1);
  assert.strictEqual(combined.inquiries[0].sections[2].identityHold, true);
  const single = await portfolio.main({ ...request, studentId: "003" });
  assert.deepStrictEqual(single.inquiry, combined.inquiries[1]);
  const reviewed = buildInquiry(single.inquiry);
  assert.strictEqual(reviewed.sections[0].question, "本人提交");
  assert.strictEqual(reviewed.sections[0].count, 1);
  assert.strictEqual(reviewed.sections[1].status, "未提交");
  assert.strictEqual(reviewed.sections[3].status, "身份待核");
  assert.strictEqual(reviewed.sections[3].count, 0);
  assert.strictEqual((await portfolio.main({ ...checked.rows.find(r => r.oldId === "003"),
    action: "confirm", className: "A" })).code, "INVALID_INPUT");
  database.students.get("current").name = "";
  assert.strictEqual((await readBoth()).code, "STALE");
  assert.strictEqual((await requestBatch({ studentIds: ["003"], batchVersion: (await list()).batchVersion })).code, "IDENTITY_CONFLICT");
  database.students.delete("current");
  database.experimentRecords.delete("mismatch");
  reused.forEach(r => database.experiment_submissions.delete(r._id));
  const { students, experimentRecords, portfolio_identity_decisions: decisions } = portfolioMock.stores;
  students.set("duplicate", { _id: "duplicate", studentId: "003", name: "甲", class: "A" });
  const conflict = await list();
  assert.strictEqual(conflict.rows[0].status, "conflict");
  assert.deepStrictEqual(conflict.members.find(member => member.studentId === "001").sourceIds, ["001"]);
  assert(conflict.members.every(member => !member.sourceIds.includes("009")));
  assert((await portfolio.main({ ...conflict.rows[0], currentId: "001", className: "A", action: "revoke" })).ok);
  students.delete("duplicate");
  assert.strictEqual((await list()).rows[0].status, "pending");
  assert.strictEqual(decisions.size, 2);
  assert.strictEqual((await portfolio.main(request)).inquiry.sections[0].count, 0);
  assert.strictEqual(experimentRecords.get("legacy").studentId, "009");
  students.set("occupied", { _id: "occupied", studentId: "009", name: "丙", class: "B" });
  assert.strictEqual((await list()).rows[0].status, "conflict");
  portfolioMock.stores.teachers.get("t").portfolioClasses = [];
  assert.strictEqual((await list()).code, "NO_CLASSES");
  assert(configuredFunctions.has("portfolioIdentityAdmin"));
  require("./check-portfolio-sheets");
  await require("./check-portfolio-batch")();
  const portfolioHtml = fs.readFileSync(path.join(root, "admin/portfolio.html"), "utf8");
  assert(portfolioHtml.includes("portfolio-sheets.js") && portfolioHtml.includes("break-before:page"));

  console.log("Teacher student and experiment record management checks passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
