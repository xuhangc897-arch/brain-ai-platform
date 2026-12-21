(function (global) {
  "use strict";

  const { completedRounds, signed } = global.BrainStrategyResults;
  const number = v => ["string", "number"].includes(typeof v) && String(v).trim() && Number.isFinite(Number(v)) ? Number(v) : null;
  const decimal = v => Number(v.toFixed(1));
  const join = (...parts) => parts.filter(Boolean).join(" · ");

  function groups(rows, key) {
    const byId = new Map();
    rows.forEach((row, index) => {
      const id = key(row, index);
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(row);
    });
    return [...byId.values()];
  }

  function capacities(rows) {
    return groups(rows, (r, i) => r.runId ? "id:" + r.runId : "legacy:" + (r.runNumber ?? i)).map(group => {
      const last = group.at(-1);
      const below = last.capacityStatus === "below_start";
      const capacity = below ? null : number(last.finalCapacity);
      const result = below ? "未达到起始长度" + (last.startLength ? "（" + last.startLength + " 个）" : "") :
        capacity == null ? "容量未记录" : "记忆容量 " + capacity + " 个";
      return { capacity, below, method: last.method, material: last.material, result, valid: capacity != null, text: join(last.method, last.material, result) };
    });
  }

  function nbackRuns(rows) {
    let legacy = 0;
    return groups(rows, (r, i) => {
      if (r.runId) return "id:" + r.runId;
      const previous = rows[i - 1];
      if (!previous || previous.runId || r.conditionLabel !== previous.conditionLabel ||
          r.stimulusType !== previous.stimulusType || Number(r.trialNumber) <= Number(previous.trialNumber)) legacy++;
      return "legacy:" + legacy;
    }).map(group => {
      const first = group[0];
      const missed = group.filter(r => r.recordType === "miss" || r.isMissed === true || r.isCorrect === "miss").length;
      const answered = group.filter(r => (!r.recordType || r.recordType === "answer") &&
        r.isMissed !== true && [true, false, "true", "false"].includes(r.isCorrect));
      const correct = answered.filter(r => r.isCorrect === true || r.isCorrect === "true").length;
      const accuracy = answered.length ? Math.round(correct / answered.length * 100) : null;
      const label = first.conditionLabel || join(first.n && "N=" + first.n, first.totalTrials && first.totalTrials + "关");
      const result = accuracy == null ? (missed ? "全部漏答" : "无有效作答") :
        "答对 " + correct + "/" + answered.length + "（" + accuracy + "%）";
      return { material: first.stimulusType, condition: label, answered: answered.length, correct, missed, accuracy, valid: accuracy != null,
        text: join(first.stimulusType, label, result, "漏答 " + missed + " 题") };
    });
  }

  function scoreText(score, total) {
    return score == null || !(total > 0) || score < 0 || score > total ? "得分待核对" :
      score + "/" + total + "（" + decimal(score / total * 100) + "%）";
  }

  function interferenceRuns(rows) {
    return groups(rows, (r, i) => r.measurementId ? "id:" + r.measurementId : "legacy:" + i).map(group => {
      group.sort((a, b) => a.round - b.round);
      const [a, b] = group;
      const scores = group.map(r => number(r.score ?? r.correctCount));
      const total = number(a.fullScore);
      const valid = Boolean(group.length === 2 && a.measurementId && Number(a.round) === 1 && Number(b.round) === 2 &&
        ["factor", "difficulty", "materialChoice", "materialType"].every(k => a[k] === b[k]) &&
        total > 0 && total === number(b.fullScore) && scores.every(s => s != null && s >= 0 && s <= total));
      const difference = valid ? scores[0] - scores[1] : null;
      const points = valid ? decimal(difference / total * 100) : null;
      const results = group.map((r, i) => join(r.condition, scoreText(scores[i], number(r.fullScore)), r.blank && "回忆空白"));
      return { valid, scores, total, difference, points, results, material: join(a.materialType, a.difficultyLabel), text: join(a.materialType, a.difficultyLabel,
        results.join("，"), valid ? "先测减后测 " + signed(difference) + " 分（" + signed(points) + " 个百分点）" : "未配对") };
    });
  }

  function strategyRuns(rows) {
    return groups(rows, (r, i) => r.measurementId ? "id:" + r.measurementId : "legacy:" + (r.round ?? i)).map(group => {
      const first = group[0];
      const pair = group.length === 2 && completedRounds(group)[0];
      const results = group.slice().sort((a,b) => a.stage - b.stage).map(r =>
        join(r.strategy, scoreText(number(r.correctCount), number(r.itemCount)), r.blank && "回忆空白"));
      return { round: first.round, results, material: first.materialTypeLabel || first.materialType, valid: !!pair, difference: pair ? pair.correctDifference : null,
        points: pair ? pair.accuracyDifference : null, text: join(first.round && "第" + first.round + "大轮",
          first.materialTypeLabel || first.materialType, results.join("，"),
          pair ? "策略减复述 " + signed(pair.correctDifference) + " 题（" + signed(pair.accuracyDifference) + " 个百分点）" : "未配对") };
    });
  }

  const builders = { memory: capacities, nback: nbackRuns, interference: interferenceRuns, strategies: strategyRuns };
  function summarize(section) {
    const { trials = [], ...data } = section;
    const entry = global.BrainExperimentRegistry.get(data.id);
    const label = "实验" + entry.order + "　" + entry.label;
    const warnings = data.identityHold ? ["同一学号有姓名不符或缺失的提交，已排除"] : [];
    if (!data.count) return { ...data, label, status: data.identityHold ? "身份待核" : "未提交", runs: [], warnings };
    const runs = builders[data.id](trials);
    if (data.excluded) warnings.push("已排除参与者编号不符的记录");
    if (!runs.length) warnings.push("已提交，未找到本人测量记录");
    else if (runs.some(r => !r.valid)) {
      if (data.id === "memory") warnings.push("部分测量未得到容量值");
      else if (data.id === "nback") warnings.push("存在无有效作答的轮次");
      else warnings.push("存在无法配对的测量");
    }
    if (trials.some(r => r.blank)) warnings.push(trials.every(r => r.blank) ? "回忆内容全部为空" : "部分回忆内容为空");
    if (!data.question && !data.groupQuestion) warnings.push("研究问题未填写");
    if (!data.hypothesis && !data.groupHypothesis) warnings.push("研究假设未填写");
    if (!data.conclusion && !data.groupConclusion) warnings.push("结论未填写");
    return { ...data, label, runs, warnings, status: warnings.length ? "需核对" : "已整理" };
  }
  global.BrainInquiryPortfolio = Object.freeze({
    build(inquiry) {
      return { ...inquiry, sections: inquiry.sections.map(summarize) };
    }
  });
})(window);
