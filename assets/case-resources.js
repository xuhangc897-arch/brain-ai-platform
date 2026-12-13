(function (global) {
  "use strict";

  const common = ["assets/experiment-registry.js", "assets/platform-core.js", "auth.js", "assets/experiment-theme.js"];
  const submission = ["assets/experiment-bridge.js", "assets/experiment-integration.js", "assets/experiment-submission.js"];
  const experiment = [
    "assets/experiment-theme.css", "assets/headband-guide.js", "assets/knowledge-assessment.js",
    "assets/experiment-uploader.js", "assets/experiment-page-runtime.js",
    "assets/ai-assistant.css?v=ai-chat-reliable-20261125", "assets/voice-assistant.css", "assets/memory-partner.css"
  ];
  const specific = {
    screening: [...submission, "assets/experiment-theme.css", "assets/knowledge-pretest.js", "assets/knowledge-assessment.js", "assets/inquiry-ability-survey.js"],
    memory: [...submission, ...experiment, "assets/knowledge-post-memory.js", "assets/learning-behavior-tracker.js"],
    nback: [...submission, ...experiment, "assets/knowledge-post-nback.js", "assets/learning-behavior-tracker.js"],
    interference: [...submission, ...experiment, "assets/knowledge-post-interference.js", "assets/learning-behavior-tracker.js"],
    strategies: [...submission, ...experiment, "assets/knowledge-post-strategy.js", "assets/strategy-results.js", "assets/learning-behavior-tracker.js"],
    poster: [...submission, ...experiment.filter((resource) => resource !== "assets/headband-guide.js"),
      "assets/knowledge-posttest.js", "assets/inquiry-ability-survey.js", "assets/report-archive.js",
      "assets/student-memory.js", "assets/learning-diagnosis.js"],
    duel: ["assets/experiment-submission.js"]
  };

  function resourcesFor(caseId) {
    const entry = global.BrainExperimentRegistry.get(caseId);
    if (!entry || !specific[caseId]) return [];
    return [...new Set([entry.route, ...common, ...specific[caseId]])];
  }

  function prefetch(caseId) {
    const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (connection?.saveData) return;
    resourcesFor(caseId).forEach((resource) => {
      if (document.querySelector(`link[rel="prefetch"][href="${resource}"]`)) return;
      const link = document.createElement("link");
      link.rel = "prefetch";
      link.href = resource;
      document.head.appendChild(link);
    });
  }

  global.BrainCaseResources = Object.freeze({ resourcesFor, prefetch });
})(window);
