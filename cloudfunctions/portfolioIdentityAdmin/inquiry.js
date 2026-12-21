"use strict";

const { experiments, text } = require("./identity");
const value = v => ["string", "number", "boolean"].includes(typeof v) ? v : null;
const first = (...items) => items.map(item => text(value(item))).find(Boolean) || "";
const joined = (...items) => items.filter(Boolean).join("、");
const checked = v => v === true || v === "true";
const list = v => Array.isArray(v) ? v.filter(r => r && typeof r === "object") : [];

function inquiryText(id, f) {
  const memory = id === "memory";
  const nback = id === "nback";
  const strategies = id === "strategies";
  // The later experiments use question_individual for brainstorming, not the final question.
  const question = nback ? first(f.researchQuestion, f.question, f.question_individual) :
    first(f.question, memory ? f.question_individual : "");
  const groupQuestion = memory || nback ? first(f.researchQuestion_group, f.question_group) : "";
  const hypotheses = strategies ? [first(f.hypothesis1), first(f.hypothesis2)].filter(Boolean).join("\n") : "";
  const hypothesis = first(hypotheses, f.hypothesis, f.hypothesis_individual);
  const groupHypothesis = strategies ?
    first([first(f.hypothesis1_group), first(f.hypothesis2_group)].filter(Boolean).join("\n"), f.hypothesis_group) :
    first(f.hypothesis_group);
  const raw = first(f.conclusion_individual);
  const match = raw.match(/(?:^|\n)(?:最终)?结论[：:]\s*([\s\S]*)$/);
  const conclusion = first(f.finalConclusion, f.conclusion, match?.[1],
    /^(短时记忆容量约为|结论是否|假设是否|与假设是否)/.test(raw) ? "" : raw);
  const groupConclusion = first(f.finalConclusion_group, f.conclusion_group);
  return {
    question, groupQuestion: groupQuestion === question ? "" : groupQuestion,
    hypothesis, groupHypothesis: groupHypothesis === hypothesis ? "" : groupHypothesis,
    conclusion, groupConclusion: groupConclusion === conclusion ? "" : groupConclusion,
    support: first(f.hypothesisRelation, f.conclusionSupported, f.support)
  };
}

function variables(id, f) {
  if (id === "memory") return {
    independent: first(f.independentVariable), dependent: first(f.dependentVariable),
    control: joined(checked(f.controlContent) && "随机生成材料，呈现速度一致", first(f.controlOther))
  };
  if (id === "nback") return {
    independent: first(f.independentVariable, f.experimentDesign),
    dependent: joined(checked(f.dependentMemory) && "工作记忆表现（正确率）", checked(f.dependentBrain) && "大脑活动水平"),
    control: joined(checked(f.controlContentType) && "记忆材料类型", first(f.controlOther))
  };
  if (id === "interference") return {
    independent: first(f.independentVariablePlan, f.factor), dependent: first(f.dependentVariablePlan),
    control: first(f.controlVariablePlan)
  };
  return {
    independent: "记忆策略", dependent: "正确个数和回忆率",
    control: "同一大轮的材料类型、题数和难度配置", fromDesign: true
  };
}

// Only project the inputs used to build the four summaries. Never send free recall, tests or survey answers.
const fields = {
  memory: "runId runNumber method material startLength finalCapacity capacityStatus",
  nback: "runId trialNumber conditionLabel n totalTrials stimulusType recordType isCorrect isMissed",
  interference: "measurementId round factor materialType materialChoice difficulty difficultyLabel condition fullScore score correctCount",
  strategies: "measurementId round stage strategy materialType materialTypeLabel itemCount correctCount"
};
function project(id, record) {
  const row = Object.fromEntries(fields[id].split(" ").map(k => [k, value(record[k])]));
  if (id === "nback" && !row.recordType && record.response === "漏答") row.recordType = "miss";
  if (id === "strategies") {
    row.difficultyCounts = Object.fromEntries(["low", "mid", "high"].map(k => [k, value(record.difficultyCounts?.[k])]));
  }
  if (id === "interference" || id === "strategies") {
    row.blank = typeof record.recall === "string" && !record.recall.trim();
  }
  return row;
}

function time(record) {
  const t = record.uploadedAt || record.submissionTime || record.createdAt;
  const ms = t?.seconds != null ? Number(t.seconds) * 1000 : new Date(t?.$date ?? t).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function selectSources(member, className, metadata) {
  const allowed = metadata.filter(r => r.className === className && member.sourceIds.includes(text(r.studentId))
    && text(r.studentName) === member.name && member.name);
  return experiments.map(id => {
    const versions = allowed.filter(r => (r.experimentId || r.module) === id)
      .sort((a, b) => time(b) - time(a) || Number(!!b.experimentId) - Number(!!a.experimentId) ||
        text(a._id).localeCompare(text(b._id)));
    return { id, count: versions.length, selected: versions[0] };
  });
}

function section(source, record) {
  const { id, count, selected } = source;
  if (!selected) return { id, count: 0 };
  if (!record || record._id !== selected._id || record.studentId !== selected.studentId ||
      record.className !== selected.className || record.studentName !== selected.studentName ||
      (record.experimentId || record.module) !== id || time(record) !== time(selected)) throw Error("STALE");
  const data = record.experimentId ? record : record.payload || record.data || {};
  const state = data.fullState || data;
  const answers = { ...state.fields, ...data.answers };
  const results = { ...state, ...data.experimentResults };
  const history = id === "strategies" && list(results.attemptHistory).length > 0;
  const raw = history ? results.attemptHistory : id === "nback" ? results.testRuns : results.records;
  const rows = list(raw);
  const own = rows.filter(r => [r.studentId, r.subject, r.participant, r.participantId]
    .every(v => !text(v) || text(v) === text(record.studentId)) &&
    (!text(r.className) || text(r.className) === text(record.className)));
  return {
    id, count, sourceId: text(record.studentId), submittedAt: time(record) || null,
    ...inquiryText(id, answers), variables: variables(id, answers),
    excluded: rows.length - own.length, trials: own.map(r => project(id, r))
  };
}

async function readInquiry(db, member, className, metadata) {
  const sources = selectSources(member, className, metadata);
  const sections = await Promise.all(sources.map(async source => {
    const r = source.selected;
    if (!r) return section(source);
    const current = Boolean(r.experimentId);
    const result = await db.collection(current ? "experiment_submissions" : "experimentRecords")
      .doc(r._id).get();
    const record = result.data?.[0];
    if (result.code || (!current && record?.recordType !== "submission")) throw Error("STALE");
    return section(source, record);
  }));
  for (const item of sections) {
    if (member.withheld.includes(item.id)) item.identityHold = true;
  }
  return { schemaVersion: 1, studentId: member.studentId, name: member.name, group: member.group, className, sections };
}

module.exports = { readInquiry, selectSources, section };
