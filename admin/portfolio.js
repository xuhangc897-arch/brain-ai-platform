(() => {
  "use strict";
  const get = id => document.getElementById(id);
  const classes = get("classes");
  const rows = get("rows");
  const status = get("status");
  const summary = get("summary");
  const labels = { pending: "待确认", confirmed: "已关联", conflict: "需核查" };
  const messages = {
    BATCH_TOO_LARGE: "单人记录过大，请单独核对该学生的原始提交。",
    CANVAS_FAILED: "页面绘制失败，请关闭其他标签页后再试。",
    INCOMPLETE: "页数与人数不符，请核对个人档案。",
    ROSTER_CONFLICT: "名单有重复或缺失的学号，请核对学生名单后重新读取。",
    FORBIDDEN: "请使用有该班级权限的教师账号登录。",
    NO_CLASSES: "当前教师尚未分配档案班级，请联系管理员配置 portfolioClasses。",
    IDENTITY_CONFLICT: "无法核对在册身份，请重新读取并检查学生名单。",
    NOT_FOUND: "该学生已不在当前名单中，请重新读取。",
    STALE: "记录已变化，请重新读取并核对。",
    INVALID_INPUT: "当前关联无法执行，请重新读取并核对。"
  };
  let view;
  let busy = false;
  function add(parent, tag, content, className = "") {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = content;
    parent.append(el);
    return el;
  }
  let checking = false;
  const detail = get("detail");
  const student = get("student");
  function selectMode(inquiry) {
    if (busy) return;
    checking = inquiry;
    get("linksHint").hidden = get("filter").hidden = inquiry;
    get("inquiryHint").hidden = get("viewInquiry").hidden = get("batchPanel").hidden = !inquiry;
    for (const [key, selected] of [["linksMode", !inquiry], ["inquiryMode", inquiry]]) {
      get(key).className = selected ? "" : "light";
      get(key).setAttribute("aria-pressed", String(selected));
    }
    get("keyword").value = "";
    if (view) status.textContent = "";
    render();
  }
  function renderRoster(keyword) {
    const previous = student.value;
    const matches = view.members.filter(m => [m.name, ...m.sourceIds].some(v => v.toLowerCase().includes(keyword)));
    filtered = matches;
    updateExport();
    student.replaceChildren(...matches.map(m =>
      new Option(m.studentId + "　" + m.name + "　（已提交 " + m.experiments.length + "/4）", m.studentId)));
    if (matches.some(m => m.studentId === previous)) student.value = previous;
    get("openInquiry").disabled = !matches.length;
    summary.textContent = matches.length ? "找到 " + matches.length + " 名学生" : "没有匹配的学生";
  }
  const all = get("exportAll");
  const subset = get("exportMatches");
  const cancel = get("cancelExport");
  const meter = get("batchProgress");
  const note = get("batchNote");
  const download = get("download");
  let filtered = [];
  let controller;
  function clearExport() {
    if (download.hasAttribute("href")) URL.revokeObjectURL(download.href);
    download.removeAttribute("href");
    download.hidden = true;
    note.textContent = "";
  }
  function describe(n) {
    return n + " 人 · " + (2 * n) + " 页";
  }
  function identityNotice(members) {
    const ids = new Map(members.map(m => [m.studentId, m]));
    const missing = members.filter(m => !m.name).map(m => m.studentId);
    const conflicts = view.rows.filter(row => row.status === "conflict" && ids.has(row.oldId));
    const lines = [];
    if (missing.length) lines.push("在册学号 " + missing.join("、") + " 缺少姓名，请补全名单后重新读取。");
    const legacy = conflicts.filter(row => !Array.isArray(ids.get(row.oldId).withheld));
    if (legacy.length) lines.push("学号 " + legacy.map(row => row.oldId).join("、") +
      " 的历史提交存在身份冲突。请更新 portfolioIdentityAdmin 云函数后重新读取。");
    const affected = members.filter(m => m.withheld?.length);
    if (affected.length) {
      lines.push("以下学号有姓名不符或缺失的提交，已排除这些提交。每位学生仍保留两页。");
      for (const m of affected) {
        const modules = m.withheld.map(id => window.BrainExperimentRegistry.get(id)?.label || id);
        lines.push(m.studentId + " " + m.name + " · " + modules.join("、"));
      }
    }
    const others = view.rows.filter(r => r.status !== "confirmed" &&
      !conflicts.includes(r) && (members.length === view.members.length || ids.has(r.currentId) || ids.has(r.linkedId)));
    if (others.length) lines.push("未采用的历史学号 " + others.map(r => r.oldId).join("、") + "，请在「学号关联」中核对。");
    return { text: lines.join("\n"), blocked: Boolean(missing.length || legacy.length) };
  }
  function updateExport() {
    const total = view?.members.length || 0;
    const notice = get("identityNotice");
    notice.textContent = view && checking ? identityNotice(view.members).text : "";
    notice.hidden = !notice.textContent;
    all.textContent = "导出全班 PDF" + (total ? "（" + describe(total) + "）" : "");
    subset.hidden = !filtered.length || filtered.length === total || !total;
    subset.textContent = "导出筛选结果（" + describe(filtered.length) + "）";
    const problem = !view ? "" : !view.batchVersion ? "请先更新档案云函数，再重新读取名单。" :
      view.rosterCount !== total ? messages.ROSTER_CONFLICT : "";
    if (problem) note.textContent = problem;
    all.disabled = subset.disabled = busy || !total || Boolean(problem);
  }
  function lockInquiry(lock) {
    busy = lock;
    for (const control of [classes, student, get("keyword"), get("refresh"), get("linksMode"), get("inquiryMode")]) {
      control.disabled = lock;
    }
    get("openInquiry").disabled = lock || !view || !student.value;
    updateExport();
  }
  async function startExport(wholeClass) {
    if (busy || !checking || !view || all.disabled) return;
    const members = wholeClass ? view.members : filtered;
    if (!members.length) return;
    const className = classes.value;
    const review = identityNotice(members);
    if (review.blocked) {
      clearExport();
      note.textContent = "暂时无法导出。" + review.text;
      return;
    }
    if (review.text && !window.confirm(review.text + "\n继续导出" +
      (wholeClass ? "全班" : "筛选结果") + "（" + describe(members.length) + "）？")) return;
    clearDetail();
    status.textContent = "";
    lockInquiry(true);
    controller = new AbortController();
    meter.value = 0;
    meter.max = members.length;
    meter.hidden = cancel.hidden = cancel.disabled = false;
    note.textContent = "正在准备导出…";
    let sorted = [];
    try {
      sorted = window.BrainPortfolioBatch.ordered(members);
      const result = await window.BrainPortfolioBatch.generate({
        className, members: sorted, version: view.batchVersion, call, signal: controller.signal,
        progress(done, stage) {
          meter.value = done;
          note.textContent = stage + "，已完成 " + done + " / " + members.length + " 人。";
        }
      });
      download.href = URL.createObjectURL(result.file);
      download.download = ("个人探究档案_" + className + (wholeClass ? "_全班" : "_筛选") + "_" +
        members.length + "人_" + 2 * members.length + "页.pdf").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
      download.hidden = false;
      note.textContent = "已生成 " + describe(members.length) + "。未提交 " + result.missing +
        " 项实验，需核对 " + result.flagged + " 项。若下载未开始，请点击下方链接。";
      download.click();
    } catch (error) {
      clearExport();
      const code = controller.signal.aborted ? "CANCELLED" : error.message;
      const layoutError = /^(正面|背面|姓名|学号|班级|小组|四个实验)/.test(code);
      if (["FORBIDDEN", "NO_CLASSES"].includes(code)) {
        view = null;
        filtered = [];
        student.replaceChildren();
        summary.textContent = "";
        get("login").hidden = code !== "FORBIDDEN";
      }
      note.textContent = code === "CANCELLED" ? "已取消，未生成文件。" : "导出已停止，未生成文件。" +
        (layoutError ? "学号 " + sorted[meter.value]?.studentId + " 的档案需要核对。" + code :
          messages[code] || "请检查网络，重新读取名单后再试。");
    } finally {
      controller = null;
      meter.hidden = cancel.hidden = true;
      lockInquiry(false);
    }
  }
  all.onclick = () => startExport(true);
  subset.onclick = () => startExport(false);
  cancel.onclick = () => {
    controller?.abort();
    cancel.disabled = true;
    note.textContent = "正在取消导出…";
  };
  window.addEventListener("pagehide", () => { controller?.abort(); clearExport(); });
  function clearDetail() {
    clearExport();
    document.body.classList.remove("folio-open");
    detail.replaceChildren();
  }
  function addPreview(head, profile) {
    const actions = add(head, "div", "", "folio-actions");
    const toggle = add(actions, "button", "预览双面 A4");
    const print = add(actions, "button", "打印 / 另存 PDF", "light");
    const note = add(head, "p", "", "note");
    const sheets = add(detail, "div", "");
    sheets.id = "sheets";
    print.hidden = true;
    toggle.onclick = () => {
      if (!print.hidden) {
        sheets.replaceChildren();
        document.body.classList.remove("folio-open");
        print.hidden = true;
        toggle.textContent = "预览双面 A4";
        note.textContent = "";
        return;
      }
      try {
        globalThis.BrainPortfolioSheets.preview(sheets, profile);
        document.body.classList.add("folio-open");
        print.hidden = false;
        toggle.textContent = "收起预览";
        note.textContent = "打印时选择 A4 纵向、实际大小、双面长边翻转，关闭浏览器页眉和页脚。";
      } catch (error) {
        sheets.replaceChildren();
        note.textContent = /^(正面|背面|姓名|学号|班级|小组|四个实验)/.test(error.message) ?
          error.message : "预览生成失败，请重新读取记录。";
      }
    };
    print.onclick = () => { if (!print.hidden && sheets.childElementCount === 2) window.print(); };
  }
  function renderInquiry(profile) {
    const head = add(detail, "article", "");
    add(head, "h2", profile.name + "　" + profile.studentId);
    add(head, "p", "班级 " + profile.className + "　小组 " + (profile.group || "未填") +
      "　已提交 " + profile.sections.filter(s => s.count).length + "/4");
    const waiting = view.rows.filter(r => r.currentId === profile.studentId && r.status !== "confirmed");
    if (waiting.length) add(head, "p", "还有历史学号尚未关联，请在「学号关联」中核对。", "warning");
    addPreview(head, profile);
    for (const s of profile.sections) {
      const card = add(detail, "article", "", "evidence");
      const title = add(card, "div", "", "title");
      add(title, "h2", s.label);
      add(title, "span", s.status, "tag " + (s.warnings.length ? "conflict" : !s.count ? "muted" : "confirmed"));
      if (!s.count) {
        if (s.identityHold) add(card, "p", s.warnings.join("，"), "warning");
        continue;
      }
      const date = s.submittedAt ? new Date(s.submittedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false }) + " 北京时间" : "时间未记录";
      add(card, "p", "来源学号 " + s.sourceId + "　共 " + s.count + " 次提交　采用 " + date, "note");
      if (s.warnings.length) add(card, "p", s.warnings.join("，"), "warning");
      function answer(label, personal, group) {
        add(card, "h3", label);
        add(card, "p", personal || "未填写");
        if (group) add(card, "p", "小组记录　" + group, "note");
      }
      answer("研究问题", s.question, s.groupQuestion);
      answer("研究假设", s.hypothesis, s.groupHypothesis);
      add(card, "h3", "探究过程");
      const v = s.variables;
      if (v.fromDesign) add(card, "p", "以下变量依据任务设计列出。", "note");
      for (const [label, field] of [["自变量", v.independent], ["因变量", v.dependent], ["控制变量", v.control]]) {
        add(card, "p", label + "　" + (field || "未记录"));
      }
      if (s.runs.length) {
        const list = add(card, "ol", "");
        s.runs.forEach(run => add(list, "li", run.text));
      }
      answer("研究结论", s.conclusion, s.groupConclusion);
      if (s.support) add(card, "p", "对假设的判断　" + s.support, "note");
    }
  }
  async function openInquiry() {
    if (busy || !checking || !view || !student.value) return;
    const selected = view.members.find(m => m.studentId === student.value);
    if (!selected) return;
    const review = identityNotice([selected]);
    if (review.blocked) {
      clearDetail();
      status.textContent = review.text;
      return;
    }
    clearDetail();
    lockInquiry(true);
    status.textContent = "正在读取四次实验记录…";
    try {
      const result = await call({ action: "inquiry", className: classes.value, studentId: student.value });
      if (result.inquiry.studentId !== student.value || result.inquiry.className !== classes.value) throw Error("STALE");
      renderInquiry(window.BrainInquiryPortfolio.build(result.inquiry));
      status.textContent = "";
    } catch (error) {
      clearDetail();
      if (["FORBIDDEN", "NO_CLASSES"].includes(error.message)) {
        view = null;
        student.replaceChildren();
        summary.textContent = "";
        get("login").hidden = error.message !== "FORBIDDEN";
      }
      status.textContent = messages[error.message] || "读取失败，请重新读取名单后再试。";
    } finally {
      lockInquiry(false);
    }
  }
  get("linksMode").onclick = () => selectMode(false);
  get("inquiryMode").onclick = () => selectMode(true);
  get("openInquiry").onclick = openInquiry;
  student.onchange = () => { clearDetail(); status.textContent = ""; };
  function render() {
    clearDetail();
    rows.replaceChildren();
    if (!view) return;
    const keyword = get("keyword").value.trim().toLowerCase();
    if (checking) return renderRoster(keyword);
    const filter = get("filter").value;
    const count = key => view.rows.filter(row => row.status === key).length;
    const complete = view.members.filter(member => member.experiments.length === 4).length;
    summary.textContent = '在册 ' + view.members.length + ' 人，四次均有提交 ' + complete +
      ' 人。待确认 ' + count("pending") + ' 条，已关联 ' + count("confirmed") + ' 条，需核查 ' + count("conflict") + ' 条。';
    for (const row of view.rows) {
      if (filter && row.status !== filter) continue;
      const owner = view.members.find(m => m.studentId === row.oldId);
      if (![row.name, row.oldId, row.currentId, row.linkedId, owner?.name || ""].some(v => v.toLowerCase().includes(keyword))) continue;
      const card = add(rows, "article", "");
      const title = add(card, "div", "", "title");
      add(title, "h2", row.name || "未记录姓名");
      add(title, "span", labels[row.status], "tag " + row.status);
      const info = add(card, "div", "", "info");
      function field(label, value) {
        const cell = add(info, "div", "");
        add(cell, "span", label);
        add(cell, "strong", value || "—");
      }
      field("原学号", row.oldId);
      field(owner ? "当前在册学生" : "名单学号", owner ? owner.studentId + " " + owner.name : row.currentId);
      field(owner?.withheld?.length ? "已排除异名提交的实验" : "原学号的实验记录", (owner?.withheld?.length ? owner.withheld : row.modules).map(id => window.BrainExperimentRegistry.get(id)?.label || id).join("、"));
      const groups = row.groups.map(v => v || "未填").join("、") || "无";
      const currentGroup = owner ? owner.group : row.currentGroup;
      const changed = owner ? row.groups.some(g => g !== currentGroup) : row.groupChanged;
      add(card, "p", "原小组 " + groups + "　/　名单小组 " + (currentGroup || "未填") +
        (changed ? "　小组有变化，请核实组员。" : ""), changed ? "warning" : "");
      if (row.reason) add(card, "p", row.reason + (row.linkedId ? "（已暂停关联至 " + row.linkedId + "）" : ""), "warning");
      const revoke = Boolean(row.linkedId);
      if (!revoke && row.status !== "pending") continue;
      const target = row.linkedId || row.currentId;
      const member = view.members.find(m => m.studentId === target);
      const total = new Set([...(member?.experiments || []), ...row.modules]).size;
      const actions = add(card, "div", "", "actions");
      add(actions, "span", row.status === "conflict" ? "本次档案汇总不使用该关联" :
        (revoke ? "已关联" : "确认后") + " · 共覆盖 " + total + " 次实验（按实验去重）");
      const button = add(actions, "button", revoke ? "撤销关联" : "确认关联", revoke ? "light" : "");
      button.onclick = () => {
        if (busy) return;
        const prompt = revoke ? "撤销原学号 " + row.oldId + " 与 " + target + " 的档案关联？" :
          "确认" + row.name + "的原学号 " + row.oldId + " 和名单学号 " + target + " 属于同一人？" +
          (row.groupChanged ? "\n两次登记的小组不同，请核实后再确认。" : "");
        if (window.confirm(prompt)) load({ action: revoke ? "revoke" : "confirm", oldId: row.oldId,
          currentId: target, revision: row.revision, fingerprint: row.fingerprint });
      };
    }
    if (!rows.children.length) add(rows, "p", view.rows.length ? "没有符合筛选条件的记录。" : "本班暂无需要关联的历史学号。").id = "empty";
  }

  async function call(data) {
    const response = await window.app.callFunction({ name: "portfolioIdentityAdmin", data });
    const result = response?.result || response;
    if (!result?.ok) throw new Error(result?.code || "REQUEST_FAILED");
    return result;
  }
  async function load(change) {
    if (busy) return;
    busy = true;
    view = null;
    filtered = [];
    clearDetail();
    updateExport();
    student.replaceChildren();
    get("openInquiry").disabled = true;
    rows.replaceChildren();
    summary.textContent = "";
    get("login").hidden = true;
    classes.disabled = get("refresh").disabled = true;
    status.textContent = change ? "正在保存决定…" : "正在核对学生名单和历史学号…";
    let saved = false;
    try {
      if (!change) {
        const chosen = classes.value;
        const result = await call({ action: "classes" });
        classes.replaceChildren(...result.classes.map(name => new Option(name, name)));
        if (result.classes.includes(chosen)) classes.value = chosen;
      } else {
        await call({ ...change, className: classes.value });
        saved = true;
      }
      view = await call({ action: "list", className: classes.value });
      render();
      status.textContent = saved ? (change.action === "confirm" ? "已确认关联。" : "已撤销关联。") : "";
    } catch (error) {
      get("login").hidden = error.message !== "FORBIDDEN";
      status.textContent = saved ? "决定已保存，列表刷新失败，请重新读取。" :
        messages[error.message] || (change ? "保存状态未知，请重新读取后核对。" : "读取失败，请检查网络和档案云函数配置后重试。");
    } finally {
      busy = false;
      updateExport();
      classes.disabled = get("refresh").disabled = false;
    }
  }
  classes.onchange = get("refresh").onclick = () => load();
  get("keyword").oninput = get("filter").onchange = render;
  window.addEventListener("pageshow", event => { if (event.persisted) load(); });
  load();
})();
