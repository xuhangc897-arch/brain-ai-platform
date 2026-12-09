"use strict";

const crypto = require("crypto");
const cloudbase = require("@cloudbase/node-sdk");
const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
const db = app.database();
const submissions = db.collection("experiment_submissions");
const legacyRecords = db.collection("experimentRecords");
const teachers = db.collection("teachers");
const students = db.collection("students");
const collections = { experiment_submissions: submissions, experimentRecords: legacyRecords };
const PERSON_FIELDS = ["studentId", "studentName", "className", "groupName"];
const LIST_FIELDS = { _id: true, studentId: true, studentName: true, className: true, groupName: true, uploadedAt: true };
// Leave room for the CloudBase envelope and any additional JSON escaping.
const RESPONSE_BUDGET = 1024 * 1024;
const CHUNK_BYTES = 512 * 1024;

function text(value) { return String(value == null ? "" : value).trim(); }
function body(event) { if (event && typeof event.body === "string") { try { return JSON.parse(event.body); } catch (error) { return {}; } } return event && event.body || event || {}; }
function currentUid() { const context = typeof cloudbase.getCloudbaseContext === "function" ? cloudbase.getCloudbaseContext() : {}; return text(context.TCB_UUID || context.UID || context.OPENID || context.WX_OPENID); }
async function isTeacher() { const uid = currentUid(); if (!uid) return false; const result = await teachers.where({ uid, active: true, role: "teacher" }).limit(1).get(); return Array.isArray(result.data) && Boolean(result.data[0]); }
function timeValue(value) {
  if (value instanceof Date) return value.getTime() || 0;
  if (typeof value === "string") return Date.parse(value) || 0;
  if (value?.$date) return new Date(value.$date).getTime() || 0;
  return Number(value?.seconds || 0) * 1000;
}
function asDashboardRecord(item) {
  const quiz = item.knowledgeQuiz || {}; const attempts = Array.isArray(quiz.attempts) ? quiz.attempts : []; const last = attempts[attempts.length - 1] || {};
  const state = Object.assign({}, item.experimentResults || {}, { studentId: item.studentId, studentName: item.studentName || "", className: item.className || "", groupName: item.groupName || "", fields: item.answers || {}, knowledgeAssessment: item.knowledgeAssessment || null, surveys: { postMeta: item.surveys && item.surveys.meta || {}, cognitiveLoad: item.surveys && item.surveys.cognitiveLoad || {}, inquiryParticipation: item.surveys && item.surveys.inquiryParticipation || {} }, knowledgeQuiz: Object.assign({}, quiz, { history: attempts.map((entry) => Object.assign({}, entry, { submittedAt: entry.timestamp || entry.submittedAt || "" })), submitted: attempts.length > 0, answers: last.answers || {}, score: quiz.finalScore, correctCount: last.correctCount || 0, submittedAt: last.timestamp || last.submittedAt || "", wrongQuestions: last.wrongQuestions || [] }) });
  return { schemaVersion: item.schemaVersion || 1, recordId: item._id || item.recordId || item.submissionId, module: item.experimentId, recordType: "submission", studentId: item.studentId, studentName: item.studentName || "", className: item.className || "", groupName: item.groupName || "", data: Object.assign({}, item, { fullState: state }), payload: Object.assign({}, item, { fullState: state }), clientRecordId: item.clientRecordId || item.submissionId, createdAt: item.submissionTime, uploadedAt: item.uploadedAt, sourceCollection: "experiment_submissions" };
}
function asLegacyDashboardRecord(item) {
  return Object.assign({}, item, {
    recordId: item._id || item.recordId || "",
    sourceCollection: "experimentRecords"
  });
}
async function readMetadata(collection, condition, fields) {
  const records = [];
  for (let skip = 0; ; skip += 100) {
    const result = await collection.where(condition).field(fields).orderBy("_id", "asc").skip(skip).limit(100).get();
    if (result.code || !Array.isArray(result.data)) throw new Error("QUERY_FAILED");
    const page = result.data;
    records.push(...page);
    if (page.length < 100) return records;
  }
}

function asListRecord(item, sourceCollection) {
  return {
    sourceCollection, recordId: item._id, module: item.experimentId || item.module,
    studentId: item.studentId, studentName: item.studentName, className: item.className, groupName: item.groupName,
    uploadedAt: item.uploadedAt, createdAt: item.submissionTime || item.createdAt || item.data?.createdAt,
    submitAction: item.data?.submitAction
  };
}

function compareRecords(left, right) {
  return timeValue(right.uploadedAt || right.createdAt) - timeValue(left.uploadedAt || left.createdAt) ||
    left.sourceCollection.localeCompare(right.sourceCollection) || left.recordId.localeCompare(right.recordId);
}

async function queryPage(input) {
  const referencesOnly = input.action === "references";
  const recordType = referencesOnly && input.recordType === "experiment" ? "experiment" : "submission";
  const module = text(input.module);
  const newCondition = module ? { experimentId: module } : {};
  const legacyCondition = module ? { recordType, module } : { recordType };
  // Read only metadata to merge the collections and filter against current student profiles before paging.
  const [current, legacy, profiles] = await Promise.all([
    recordType === "submission" ? readMetadata(submissions, newCondition, { ...LIST_FIELDS, experimentId: true, submissionTime: true }) : [],
    readMetadata(legacyRecords, legacyCondition, { ...LIST_FIELDS, module: true, createdAt: true, "data.createdAt": true, "data.submitAction": true }),
    readMetadata(students, {}, { studentId: true, name: true, class: true, group: true })
  ]);
  const byStudentId = new Map(profiles.map((student) => [String(student.studentId), student]));
  const personFilters = PERSON_FIELDS.map((key) => [key, text(input[key]).toLocaleLowerCase()]);
  const from = text(input.dateFrom) ? Date.parse(`${text(input.dateFrom)}T00:00:00+08:00`) : -Infinity;
  const to = text(input.dateTo) ? Date.parse(`${text(input.dateTo)}T23:59:59.999+08:00`) : Infinity;
  const matched = current.map((item) => asListRecord(item, "experiment_submissions"))
    .concat(legacy.map((item) => asListRecord(item, "experimentRecords"))).filter((record) => {
      const profile = byStudentId.get(String(record.studentId));
      if (profile) {
        record.studentName = profile.name;
        record.className = profile.class;
        record.groupName = profile.group;
      }
      const time = timeValue(record.uploadedAt || record.createdAt);
      return time >= from && time <= to &&
        personFilters.every(([key, value]) => !value || text(record[key]).toLocaleLowerCase().includes(value));
    }).sort(compareRecords);

  if (referencesOnly) {
    // Continue from the last sort key so a newer submission cannot shift the next export batch.
    const remaining = input.after ? matched.filter((record) => compareRecords(record, input.after) > 0) : matched;
    const page = remaining.slice(0, 500);
    const records = page.map(({ recordId, sourceCollection }) => ({ recordId, sourceCollection }));
    const last = page[page.length - 1];
    const after = remaining.length > page.length
      ? { recordId: last.recordId, sourceCollection: last.sourceCollection, createdAt: last.uploadedAt || last.createdAt }
      : null;
    return { ok: true, records, after };
  }

  const limit = Math.max(1, Math.min(30, Math.floor(Number(input.limit)) || 30));
  const skip = Math.max(0, Math.floor(Number(input.skip)) || 0);
  const page = matched.slice(skip, skip + limit);
  for (let index = 0; index < page.length; index += 6) {
    await Promise.all(page.slice(index, index + 6).map(async (record) => {
      record.detailCount = await readDetailCount(record);
    }));
  }
  return { ok: true, records: page, total: matched.length };
}

async function readDetailCount(record) {
  const fieldsByModule = {
    duel: ["completedRounds"], nback: ["testRuns"], strategies: ["attemptHistory", "records", "strategyScores"],
    poster: ["qaRecords", "questions", "scoreRecords"], screening: ["answered", "answers"], aiChat: ["logs", "logCount"]
  };
  const keys = fieldsByModule[record.module] || ["records"];
  const current = record.sourceCollection === "experiment_submissions";
  const paths = current ? keys.map((key) => `experimentResults.${key}`) :
    keys.flatMap((key) => [`data.fullState.${key}`, `data.${key}`]);
  const fields = Object.fromEntries(paths.map((key) => [key, true]));
  const result = await collections[record.sourceCollection].where({ _id: record.recordId }).field(fields).limit(1).get();
  if (result.code || !Array.isArray(result.data)) throw new Error("QUERY_FAILED");
  const item = result.data[0] || {};
  const data = item.data || {};
  const state = current ? item.experimentResults || {} : data.fullState || data;
  const count = (value) => Array.isArray(value) ? value.length : 0;
  if (record.module === "duel") return (state.completedRounds || []).reduce((total, round) => total + count(round.trials), 0);
  if (record.module === "nback") return count(state.testRuns);
  if (record.module === "strategies") return count(Array.isArray(state.attemptHistory) ? state.attemptHistory : state.records) + count(state.strategyScores);
  if (record.module === "poster") return count(state.qaRecords) + count(state.questions) + count(state.scoreRecords);
  if (record.module === "screening") return state.answered || Object.keys(state.answers || {}).length;
  if (record.module === "aiChat") return Array.isArray(data.logs) ? count(data.logs) : data.logCount || 0;
  return count(state.records);
}

async function readRecord(reference) {
  const { sourceCollection, recordId } = reference || {};
  if (!Object.hasOwn(collections, sourceCollection) || typeof recordId !== "string" || !recordId) return null;
  const result = await collections[sourceCollection].doc(recordId).get();
  if (result.code || !Array.isArray(result.data)) throw new Error("QUERY_FAILED");
  const item = result.data[0];
  if (!item) return null;
  if (sourceCollection === "experiment_submissions") return asDashboardRecord(item);
  return ["submission", "experiment"].includes(item.recordType) ? asLegacyDashboardRecord(item) : null;
}

async function readDetails(references) {
  const items = await Promise.all(references.slice(0, 8).map(readRecord));
  const records = [];
  let size = 0;
  for (const item of items) {
    if (!item) return { ok: false, code: "NOT_FOUND", message: "实验记录不存在，请重新查询。" };
    size += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (size > RESPONSE_BUDGET - 128) break;
    records.push(item);
  }
  return { ok: true, records };
}

async function readChunk(input) {
  const record = await readRecord(input);
  if (!record) return { ok: false, code: "NOT_FOUND", message: "实验记录不存在，请重新查询。" };
  const data = Buffer.from(JSON.stringify(record));
  const version = crypto.createHash("sha256").update(data).digest("hex");
  const offset = Number(input.offset) || 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= data.length || (offset && input.version !== version)) {
    return { ok: false, code: "RECORD_CHANGED", message: "读取期间实验记录已变更，请重试。" };
  }
  const end = Math.min(offset + CHUNK_BYTES, data.length);
  return { ok: true, chunk: data.subarray(offset, end).toString("base64"), version, nextOffset: end < data.length ? end : null };
}

exports.main = async (event) => {
  try {
    if (!await isTeacher()) return { ok: false, code: "FORBIDDEN", message: "当前账号没有教师查看权限。" };
    const input = body(event);
    if (input.action === "details") return await readDetails(Array.isArray(input.references) ? input.references : []);
    if (input.action === "chunk") return await readChunk(input);
    const page = await queryPage(input);
    if (Buffer.byteLength(JSON.stringify(page)) <= RESPONSE_BUDGET) return page;
    return { ok: false, code: "RESPONSE_TOO_LARGE", message: "实验记录摘要过大，请缩小筛选范围。" };
  } catch (error) {
    return { ok: false, code: "QUERY_FAILED", message: "读取实验记录失败。" };
  }
};

exports.__test = { asDashboardRecord, asLegacyDashboardRecord, timeValue };
