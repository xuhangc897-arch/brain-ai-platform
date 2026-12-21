"use strict";

const crypto = require("node:crypto");
const experiments = ["memory", "nback", "interference", "strategies"];
const text = value => String(value ?? "").trim();
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

function groupBy(items, key) {
  const groups = new Map();
  for (const item of items) {
    const id = text(item[key]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(item);
  }
  return groups;
}

// Only called on the server. Never use a browser-supplied association to resolve a submission.
function buildPortfolio(className, students, submissions, decisions) {
  const roster = students.filter(s => text(s.class) === className && text(s.studentId));
  const accounts = groupBy(students, "studentId");
  const names = groupBy(roster, "name");
  const history = groupBy(submissions.filter(r => text(r.className) === className &&
    experiments.includes(r.experimentId || r.module) && text(r.studentId)), "studentId");
  const latest = new Map();
  for (const d of decisions) {
    if (d.className !== className) continue;
    if (d.schemaVersion !== 1 || !Number.isSafeInteger(d.revision) || d.revision < 1) throw Error("BAD_REVISION");
    if (!latest.has(d.oldId) || latest.get(d.oldId).revision < d.revision) latest.set(d.oldId, d);
  }
  const rows = [];
  const members = new Map();
  for (const student of roster) {
    const id = text(student.studentId);
    if (accounts.get(id).length === 1) members.set(id, { studentId: id, name: text(student.name), group: text(student.group), sourceIds: [id], experiments: new Set(), withheld: new Set() });
  }
  const sourceIds = new Set([...history.keys(), ...latest.keys()]);
  for (const oldId of sourceIds) {
    const records = history.get(oldId) || [];
    const decision = latest.get(oldId);
    const confirmed = decision?.action === "confirm";
    const originalNames = [...new Set(records.map(r => text(r.studentName)))].sort();
    const name = originalNames.length === 1 ? originalNames[0] : "";
    const groups = [...new Set(records.map(r => text(r.groupName)))].sort();
    const modules = experiments.filter(id => records.some(r => (r.experimentId || r.module) === id));
    const owner = members.get(oldId);
    // A reused number can have both genuine and unrelated submissions. Never link
    // it to a different account while it is in use, even if the name matches one.
    if (owner) {
      for (const record of records) {
        const matches = owner.name && text(record.studentName) === owner.name;
        (matches ? owner.experiments : owner.withheld).add(record.experimentId || record.module);
      }
      if (!owner.withheld.size && !confirmed) continue;
    }
    if (!records.length && !confirmed) continue;
    const candidates = name ? names.get(name) || [] : [];
    const target = candidates.length === 1 ? candidates[0] : null;
    const currentId = text(target?.studentId);
    const currentGroup = text(target?.group);
    const fingerprint = digest([className, oldId, originalNames, groups, target?._id, currentId, currentGroup,
      records.map(r => [r.experimentId || r.module, r._id]).sort()]);
    let reason = "";
    if (!records.length) reason = "历史提交已不存在";
    else if (owner?.withheld.size) reason = "在册学号 " + oldId + "（" + (owner.name || "姓名缺失") +
      "）有姓名不符或缺失的历史提交，已排除这些提交。";
    else if (accounts.has(oldId)) reason = "原学号仍被账号占用";
    else if (!name) reason = "历史姓名缺失或不一致";
    else if (candidates.length > 1) reason = "班内有同名学生";
    else if (!target || !members.has(currentId)) reason = "未找到唯一的在册学号";
    else if (confirmed && (decision.fingerprint !== fingerprint || decision.currentId !== currentId)) {
      reason = "资料或提交有变化，请先撤销再核对";
    }
    const status = reason ? "conflict" : confirmed ? "confirmed" : "pending";
    rows.push({
      oldId, name: originalNames.join(" / "), groups, modules, currentId, currentGroup,
      status, reason, fingerprint, revision: decision?.revision || 0,
      linkedId: confirmed ? decision.currentId : "",
      groupChanged: !!target && groups.some(group => group !== currentGroup)
    });
    if (status === "confirmed") {
      const member = members.get(currentId);
      member.sourceIds.push(oldId);
      for (const id of modules) member.experiments.add(id);
    }
  }
  return {
    rows: rows.sort((a, b) => a.oldId.localeCompare(b.oldId)),
    members: Array.from(members.values(), member => ({
      studentId: member.studentId, name: member.name, group: member.group, sourceIds: member.sourceIds,
      experiments: experiments.filter(id => member.experiments.has(id)),
      withheld: experiments.filter(id => member.withheld.has(id))
    }))
  };
}

module.exports = { buildPortfolio, digest, text, experiments };
