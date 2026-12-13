(function (global) {
  "use strict";

  // Each planned round keeps its latest two results. Older drafts have no measurement ID.
  function completedRounds(records, participantId) {
    const results = [];
    for (const round of [1, 2]) {
      const stages = records.filter((record) => Number(record.round) === round);
      const baseline = stages.findLast((record) => Number(record.stage) === 1);
      const strategy = stages.findLast((record) => Number(record.stage) === 2);
      if (!baseline || !strategy || baseline.strategy !== "简单复述" || !strategy.strategy || strategy.strategy === "简单复述") continue;
      if (baseline.measurementId !== strategy.measurementId || baseline.materialType !== strategy.materialType) continue;
      if (baseline.studentId !== strategy.studentId || baseline.participantId !== strategy.participantId) continue;
      if (participantId && baseline.participantId && baseline.participantId !== participantId) continue;
      const total = Number(baseline.itemCount);
      if (!(total > 0) || total !== Number(strategy.itemCount)) continue;
      if (["low", "mid", "high"].some((key) => baseline.difficultyCounts?.[key] !== strategy.difficultyCounts?.[key])) continue;
      if (![baseline, strategy].every((item) => item.correctCount != null && item.correctCount !== "" &&
          Number.isInteger(Number(item.correctCount)) && item.correctCount >= 0 && item.correctCount <= total)) continue;
      const correctDifference = Number(strategy.correctCount) - Number(baseline.correctCount);
      results.push({
        round, baseline, strategy, correctDifference,
        accuracyDifference: Number((correctDifference / total * 100).toFixed(1))
      });
    }
    return results;
  }

  function signed(value) {
    return value > 0 ? `+${value}` : String(value);
  }

  global.BrainStrategyResults = Object.freeze({ completedRounds, signed });
})(window);
