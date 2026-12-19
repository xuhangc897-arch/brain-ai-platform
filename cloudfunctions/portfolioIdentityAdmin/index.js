"use strict";

const cloudbase = require("@cloudbase/node-sdk");
const { buildPortfolio, digest, text } = require("./identity");
const { readInquiry } = require("./inquiry");
const db = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV }).database();
const links = db.collection("portfolio_identity_decisions");
const metadata = { _id: true, updatedAt: true, uploadedAt: true, studentId: true, studentName: true, className: true, groupName: true };

async function readAll(collection, where, fields) {
  const items = [];
  for (let skip = 0; ; skip += 100) {
    const response = await collection.where(where).field(fields).orderBy("_id", "asc").skip(skip).limit(100).get();
    if (response.code || !Array.isArray(response.data)) throw Error("QUERY_FAILED");
    items.push(...response.data);
    if (response.data.length < 100) return items;
  }
}

async function snapshot(className, requestedId, batch) {
  const [students, current, legacy, decisions] = await Promise.all([
    readAll(db.collection("students"), {}, { _id: true, studentId: true, name: true, class: true, group: true }),
    readAll(db.collection("experiment_submissions"), { className }, { ...metadata, experimentId: true, submissionTime: true }),
    readAll(db.collection("experimentRecords"), { className, recordType: "submission" }, { ...metadata, module: true, createdAt: true }),
    readAll(links, { className }, { className: true, oldId: true, currentId: true, action: true,
      schemaVersion: true, fingerprint: true, revision: true })
  ]);
  const records = current.concat(legacy);
  const view = buildPortfolio(className, students, records, decisions);
  const roster = students.filter(s => text(s.class) === className);
  view.rosterCount = roster.length;
  // Bind all batches to the roster, resolved associations and versions of the submissions.
  view.batchVersion = digest([className, view, records.map(r => [
    r._id, r.studentId, r.studentName, r.updatedAt, r.groupName, r.experimentId || r.module, r.uploadedAt, r.submissionTime || r.createdAt
  ])]);
  if (batch) {
    if (view.batchVersion !== batch.version) return fail("STALE");
    if (view.rosterCount !== view.members.length) return fail("ROSTER_CONFLICT");
    const members = batch.ids.map(id => view.members.find(m => m.studentId === id));
    if (members.some(m => !m)) return fail("NOT_FOUND");
    if (members.some(m => !m.name || view.rows.some(r => r.oldId === m.studentId && r.status === "conflict"))) {
      return fail("IDENTITY_CONFLICT");
    }
    const inquiries = [];
    for (const member of members) {
      const inquiry = await readInquiry(db, member, className, records);
      inquiries.push(inquiry);
      if (Buffer.byteLength(JSON.stringify(inquiries)) > 900 * 1024) return fail("BATCH_TOO_LARGE");
    }
    return { ok: true, batchVersion: view.batchVersion, inquiries };
  }
  if (requestedId === undefined) return view;
  const member = view.members.find(m => m.studentId === requestedId);
  if (!member) return fail("NOT_FOUND");
  const blocked = view.rows.some(row => row.oldId === requestedId && row.status === "conflict");
  if (blocked) return fail("IDENTITY_CONFLICT");
  const inquiry = await readInquiry(db, member, className, records);
  return { ok: true, inquiry };
}

const fail = code => ({ ok: false, code });
exports.main = async (event = {}) => {
  try {
    const context = cloudbase.getCloudbaseContext() || {};
    const uid = text(context.TCB_UUID || context.UID || context.OPENID || context.WX_OPENID);
    if (!uid) return fail("FORBIDDEN");
    const auth = await db.collection("teachers").where({ uid, role: "teacher", active: true })
      .field({ portfolioClasses: true }).limit(1).get();
    const teacher = auth.data?.[0];
    if (auth.code || !teacher) return fail("FORBIDDEN");
    const classes = Array.isArray(teacher.portfolioClasses)
      ? [...new Set(teacher.portfolioClasses.filter(v => typeof v === "string").map(text).filter(Boolean))] : [];
    if (!classes.length) return fail("NO_CLASSES");
    const { action, className, oldId, currentId, revision, fingerprint } = event;
    if (action === "classes") return { ok: true, classes };
    if (!classes.includes(className)) return fail("FORBIDDEN");
    if (action === "batch") {
      const ids = event.studentIds;
      if (!Array.isArray(ids) || !ids.length || ids.length > 4 || new Set(ids).size !== ids.length ||
          ids.some(id => typeof id !== "string" || !id.trim()) || typeof event.batchVersion !== "string") {
        return fail("INVALID_INPUT");
      }
      return await snapshot(className, undefined, { ids, version: event.batchVersion });
    }
    if (action === "inquiry") {
      if (typeof event.studentId !== "string" || !event.studentId.trim()) return fail("INVALID_INPUT");
      return await snapshot(className, event.studentId);
    }
    if (!["list", "confirm", "revoke"].includes(action)) return fail("INVALID_INPUT");
    const view = await snapshot(className);
    if (action === "list") return { ok: true, ...view };
    const row = view.rows.find(r => r.oldId === oldId);
    if (!row || revision !== row.revision || fingerprint !== row.fingerprint) return fail("STALE");
    if (action === "confirm" ? row.status !== "pending" || row.currentId !== currentId :
        !row.linkedId || currentId !== row.linkedId) return fail("INVALID_INPUT");

    // Append-only. A stale or concurrent request cannot overwrite another decision.
    const next = revision + 1;
    const _id = digest([className, oldId, next]);
    const result = await links.add({
      _id, schemaVersion: 1, className, oldId, currentId, fingerprint,
      action, revision: next, teacherUid: uid, decidedAt: db.serverDate()
    });
    if (result.code) return fail("SAVE_FAILED");
    return { ok: true, revision: next };
  } catch (error) {
    return fail(error.message === "STALE" ? "STALE" : "REQUEST_FAILED");
  }
};

exports.snapshot = snapshot;
