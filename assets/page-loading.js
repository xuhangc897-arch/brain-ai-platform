(function (global) {
  "use strict";

  const startedAt = performance.now();
  const style = document.createElement("style");
  style.textContent = `
    #pageLoading { width:min(420px,calc(100vw - 40px));box-sizing:border-box;padding:30px;border:1px solid #b68d52;border-radius:14px;background:#fff8e9;color:#302518;font:16px/1.7 system-ui,sans-serif;box-shadow:0 24px 80px #0005; }
    #pageLoading::backdrop { background:#14130feb; }
    #pageLoading h2 { margin:0 0 12px;font-size:22px; }
    #pageLoading p { margin:8px 0; }
    #pageLoading .loading-track { height:4px;background:#dfd1b8;margin:22px 0;overflow:hidden; }
    #pageLoading .loading-track::after { content:"";display:block;width:35%;height:100%;background:#93672e;animation:page-loading 1.4s ease-in-out infinite alternate; }
    #pageLoading .loading-time { color:#6c604e;font-size:14px;min-height:24px; }
    #pageLoading .loading-actions { display:flex;flex-wrap:wrap;gap:12px;margin-top:18px; }
    #pageLoading [hidden] { display:none!important; }
    #pageLoading button,#pageLoading a { display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 14px;border:1px solid #93672e;border-radius:6px;font:inherit;color:inherit;background:transparent;text-decoration:none;cursor:pointer; }
    @keyframes page-loading { from { transform:translateX(0); } to { transform:translateX(185%); } }
    @media(prefers-reduced-motion:reduce) { #pageLoading .loading-track::after { animation:none;width:100%;opacity:.5; } }
  `;
  document.head.appendChild(style);

  const root = document.createElement("dialog");
  root.id = "pageLoading";
  root.setAttribute("aria-labelledby", "pageLoadingTitle");
  root.innerHTML = `<h2 id="pageLoadingTitle">正在准备页面</h2>
    <p class="loading-stage" role="status" aria-live="polite">正在加载页面组件…</p>
    <div class="loading-track" aria-hidden="true"></div>
    <p class="loading-time" aria-hidden="true"></p>
    <p class="loading-help" role="status" hidden></p>
    <div class="loading-actions" hidden><button type="button">重新加载</button><a href="index.html">返回首页</a></div>`;
  const stageText = root.querySelector(".loading-stage");
  const elapsedText = root.querySelector(".loading-time");
  const help = root.querySelector(".loading-help");
  const actions = root.querySelector(".loading-actions");
  let waiting = true;
  let startupComplete = false;
  let failed = false;
  let waitingSince = startedAt;
  let timer = null;
  let destination = "";
  let readyMs = null;
  let navigationReadyMs = null;

  function mount() {
    if (!document.body) return false;
    if (!root.isConnected) document.body.prepend(root);
    if (waiting && !root.open) root.showModal();
    return true;
  }

  function updateElapsed() {
    const seconds = Math.floor((performance.now() - waitingSince) / 1000);
    elapsedText.textContent = seconds >= 3 ? `已等待 ${seconds} 秒` : "";
    if (!failed && seconds >= 8) {
      help.hidden = false;
      help.textContent = seconds >= 20
        ? "等待时间较长，可继续等待或重新加载。本地已保存的进度会保留。"
        : "加载时间较长，请继续等待。";
    }
    if (seconds >= 20) actions.hidden = false;
  }

  function startTimer() {
    global.clearInterval(timer);
    timer = global.setInterval(updateElapsed, 1000);
  }

  function stage(message) {
    if (waiting && !failed) stageText.textContent = message;
  }

  function show(message) {
    waiting = true;
    failed = false;
    waitingSince = performance.now();
    destination = "";
    help.hidden = true;
    actions.hidden = true;
    elapsedText.textContent = "";
    stage(message);
    mount();
    startTimer();
  }

  function ready() {
    if (failed) return;
    waiting = false;
    startupComplete = true;
    global.clearInterval(timer);
    if (root.open) root.close();
    if (readyMs === null) {
      readyMs = Math.round(performance.now() - startedAt);
      navigationReadyMs = Math.round(performance.now());
      performance.mark("brain:page-ready");
    }
  }

  function fail() {
    if (!waiting || failed) return;
    failed = true;
    stageText.textContent = "页面准备失败，请重新加载后再试。";
    help.hidden = false;
    help.textContent = "本地已保存的进度会保留；本次加载没有完成。";
    actions.hidden = false;
    mount();
  }

  root.addEventListener("cancel", (event) => event.preventDefault());
  root.querySelector("button").addEventListener("click", () => {
    if (destination) global.location.href = destination;
    else global.location.reload();
  });
  global.addEventListener("error", (event) => {
    if (startupComplete) return;
    const target = event.target;
    if (target === global || (target?.tagName === "SCRIPT" && !target.defer) ||
        (target?.tagName === "LINK" && target.rel === "stylesheet" && !target.hasAttribute("data-optional-style"))) fail();
  }, true);
  global.addEventListener("unhandledrejection", () => {
    if (!startupComplete) fail();
  });
  global.addEventListener("pagehide", () => global.clearInterval(timer));
  global.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    if (startupComplete) {
      failed = false;
      ready();
    } else startTimer();
  });

  if (!mount()) {
    const observer = new MutationObserver(() => {
      if (mount()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  startTimer();
  performance.mark("brain:loading-start");
  global.BrainPageLoading = Object.freeze({
    stage, show, ready, fail,
    navigate(route, label) {
      show(`正在进入${label || "实验页面"}…`);
      destination = route;
      performance.mark("brain:case-navigation");
      // Give the browser a frame to display feedback before navigation.
      global.requestAnimationFrame(() => global.setTimeout(() => { global.location.href = route; }, 0));
    },
    getTimings: () => ({ readyMs, navigationReadyMs })
  });
})(window);
