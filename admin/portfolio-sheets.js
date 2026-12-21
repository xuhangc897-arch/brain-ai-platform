(function (global) {
  "use strict";

  // All coordinates are in printer's points. Preview and print use the same two vector pages.
  const width = 210 * 72 / 25.4, height = 297 * 72 / 25.4;
  const left = 36, right = width - left, span = right - left;
  const navy = "#17394D", brown = "#924519", ink = "#213643", grey = "#485F6B";
  const rule = "#B6C6CA", tint = "#E8F0F2";
  const clean = s => String(s ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "  ").trim();
  function lengthOf(s, size) {
    let units = 0;
    for (const c of s) {
      units += /[ -~]/.test(c) ? /[ilI.,' :|]/.test(c) ? .38 : /[MW@%]/.test(c) ? 1.03 : .68 : 1.02;
    }
    return units * size;
  }

  function lines(value, available, size) {
    const result = [];
    for (const paragraph of clean(value).split("\n")) {
      let line = "";
      for (const c of paragraph) {
        if (line && lengthOf(line + c, size) > available) {
          const split = /[。？！，、）】；：%”]/.test(c) || /[（【“]$/.test(line) ? -1 : line.length;
          const prefix = Array.from(line);
          line = split === -1 && prefix.length > 1 ? prefix.pop() : "";
          result.push(prefix.join(""));
        }
        line += c;
      }
      result.push(line);
    }
    return result;
  }

  function resultsTable(s) {
    const signed = global.BrainStrategyResults.signed;
    if (s.id === "memory") return {
      headings: ["测量", "方法", "记忆材料", "测量结果"], widths: [55, 110, 138, span - 303],
      rows: s.runs.map((r, i) => [i + 1, r.method, r.material, r.result])
    };
    if (s.id === "nback") return {
      headings: ["轮次", "材料", "实验条件", "答对 / 作答", "漏答", "正确率"],
      widths: [44, 75, span - 326, 78, 48, 81],
      rows: s.runs.map((r, i) => [i + 1, r.material, r.condition, r.correct + " / " + r.answered, r.missed,
        r.valid ? r.accuracy + "%" : r.missed ? "全部漏答" : "无有效作答"])
    };
    const strategy = s.id === "strategies";
    const hasUnpaired = s.runs.some(r => !r.valid);
    return {
      headings: ["轮次", "材料", hasUnpaired ? "记录 A" : strategy ? "简单复述" : "先测条件",
        hasUnpaired ? "记录 B" : strategy ? "所选策略" : "后测条件",
        strategy ? "策略减复述" : "先测减后测"],
      widths: [44, 96, 134, 134, span - 408],
      rows: s.runs.map((r, i) => {
        const repeat = strategy && r.round && s.runs.slice(0, i).some(prev => prev.round === r.round);
        const diff = r.valid ? signed(r.difference) + (strategy ? " 题" : " 分") + "\n" + signed(r.points) + " 个百分点" : "未配对";
        // An incomplete historic measurement has no inferable baseline or order.
        const pair = r.valid ? r.results.map((v, k) => strategy && !hasUnpaired && k === 0 ? v.replace(/^简单复述 · /, "") :
          v.replace(" · ", "\n")) : [r.results.join("\n"), "—"];
        return [strategy && r.round ? r.round + (repeat ? "\n重测" : "") : i + 1, r.material, ...pair, diff];
      })
    };
  }

  function painter() {
    const items = [];
    function text(x, y, value, size, color = ink, bold = false, align = "start", max = null) {
      items.push({ type: "text", x, y, value: String(value), size, color, bold, align, max });
    }
    function line(x, y, x2, y2, color = rule, weight = .6) {
      items.push({ type: "line", x, y, x2, y2, color, weight });
    }
    function box(x, y, w, h, color) { items.push({ type: "rect", x, y, w, h, color }); }
    return { items, text, line, box };
  }

  function drawCase(section, style) {
    const { items, text, line, box } = painter();
    const { size, gap, pad } = style;
    const rowHeight = size * style.leading;
    const small = Math.max(9, size - 1);
    const entry = global.BrainExperimentRegistry.get(section.id);
    const number = String(entry.order).padStart(2, "0");
    text(left, 15, "CASE " + number, 11, brown, true);
    line(left + 56, 3, left + 56, 17, brown, 1.3);
    text(left + 68, 15, entry.label, 14, navy, true);
    const count = section.runs.length;
    const held = !section.count && section.identityHold;
    const note = held ? "身份待核" : !section.count ? "未提交" : count ? "共 " + count + " 次测量记录" : "未记录测量结果";
    text(right, 14, note, 9.5, grey, false, "end");
    line(left, 23, right, 23, navy, 1);
    let y = 23 + gap;
    function field(label, value, minor = false) {
      const font = minor ? small : size;
      const leading = minor ? small * style.leading : rowHeight;
      const chunks = lines(value || "未填写", span - 70, font);
      text(left, y + font, label, small, minor ? grey : navy, !minor);
      for (const chunk of chunks) {
        text(left + 68, y + font, chunk, font, minor ? grey : ink, false, "start", span - 68);
        y += leading;
      }
      y += minor ? gap * .65 : gap;
    }
    if (!section.count) {
      field("提交情况", held ? "本次实验的记录归属待核实，暂未收录。" : "未找到本次实验的提交记录。");
      return { items, height: y };
    }
    function answer(label, value, group) {
      field(label, value);
      if (group && group !== value) field("小组记录", group, true);
    }
    answer("研究问题", section.question, section.groupQuestion);
    answer("研究假设", section.hypothesis, section.groupHypothesis);
    const v = section.variables;
    const variables = [["自变量", v.independent], ["因变量", v.dependent], ["控制变量", v.control]];
    if (style.expanded) {
      text(left, y + size, "探究过程", small, navy, true);
      variables.forEach(([key, value], i) => {
        text(left + 68, y + size, key, small, grey);
        const content = (value || "未记录") + (i === 0 && v.fromDesign ? "（依据任务设计）" : "");
        for (const chunk of lines(content, span - 127, size)) {
          text(left + 123, y + size, chunk, size, ink, false, "start", span - 123);
          y += rowHeight;
        }
        y += 2;
      });
      y += gap - 2;
    } else {
      field("探究过程", (v.fromDesign ? "依据任务设计，" : "") +
        variables.map(([key, value]) => key + "　" + (value || "未记录")).join("　/　"));
    }
    if (count) {
      const { headings, widths, rows } = resultsTable(section);
      const leading = small * 1.28;
      [headings, ...rows].forEach((row, index) => {
        const cells = row.map((value, c) => lines(value ?? "—", widths[c] - 9, small));
        const h = Math.max(...cells.map(cell => cell.length)) * leading + pad * 2;
        if (index === 0 || index % 2 === 0) box(left, y, span, h, index === 0 ? tint : "#F6F8F8");
        let x = left;
        cells.forEach((cell, c) => {
          const top = y + (h - cell.length * leading) / 2 + small;
          cell.forEach((chunk, j) => text(x + widths[c] / 2, top + j * leading, chunk, small,
            index === 0 ? navy : ink, index === 0, "middle", widths[c] - 6));
          x += widths[c];
        });
        y += h;
        line(left, y, right, y);
      });
      y += gap;
    } else field("测量结果", "已提交，未找到本人测量记录。", true);
    answer("研究结论", section.conclusion, section.groupConclusion);
    if (section.support) field("假设判断", section.support, true);
    return { items, height: y };
  }

  const styles = [
    { size: 10.5, gap: 13, pad: 7, leading: 1.65, expanded: true },
    { size: 10.5, gap: 9, pad: 4, leading: 1.5, expanded: true },
    { size: 10.5, gap: 9, pad: 4, leading: 1.55 },
    { size: 10.5, gap: 6, pad: 3, leading: 1.45 },
    { size: 10, gap: 5, pad: 2.5, leading: 1.4 },
    { size: 9.5, gap: 4, pad: 2, leading: 1.32 },
    { size: 9, gap: 3, pad: 1.5, leading: 1.25 }
  ];

  function side(profile, index) {
    const { items, text, box, line } = painter();
    const sections = profile.sections.slice(index * 2, index * 2 + 2);
    const first = 108, bottom = 793, between = 14;
    const usable = bottom - first - between;
    let blocks, style;
    for (style of styles) {
      blocks = sections.map(section => drawCase(section, style));
      if (blocks[0].height + blocks[1].height <= usable) break;
    }
    if (blocks[0].height + blocks[1].height > usable) {
      throw new Error((index ? "背面" : "正面") + "内容在 9 磅下仍超出一页，请先核对原文或重测记录。");
    }
    box(left, 31, 4, 24, brown);
    text(left + 13, 49, "记忆侦探社", 18.5, navy, true);
    text(left + 112, 49, "·  个人探究档案", 18.5, navy, true);
    text(right, 38, "MEMORY DETECTIVE AGENCY", 9, brown, true, "end");
    text(right, 54, index ? "背面    03 — 04" : "正面    01 — 02", 10, navy, true, "end");
    line(left, 64, right, 64, navy, 1.6);
    const meta = [["姓名", profile.name], ["学号", profile.studentId], ["班级", profile.className], ["小组", profile.group]];
    meta.forEach(([key, val], i) => {
      const x = left + span / 4 * i;
      const value = clean(val) || "未填";
      if (lengthOf(value, 9) > span / 4 - 36 || value.includes("\n")) throw new Error(key + "过长，请核对名单后再预览。");
      text(x, 83, key, 9.5, grey);
      text(x + 30, 83, value, 10.5, navy, true, "start", span / 4 - 36);
    });
    line(left, 92, right, 92);
    const half = Math.min(usable - blocks[1].height, Math.max(usable / 2, blocks[0].height));
    blocks.forEach((block, i) => {
      const offset = first + (i ? half + between : 0);
      for (const item of block.items) {
        item.y += offset;
        if (item.type === "line") item.y2 += offset;
        items.push(item);
      }
    });
    line(left, 800, right, 800, navy, .9);
    text(left, 816, "记忆侦探社    /    个人探究档案", 9, grey);
    text(right, 816, index ? "02   /   02" : "01   /   02", 10, navy, true, "end");
    return { items, width, height, fontSize: style.size };
  }

  function layout(profile) {
    if (profile.sections.length !== 4 || !profile.sections.every((s, i) =>
      global.BrainExperimentRegistry.get(s.id)?.order === i + 1)) throw Error("四个实验的顺序或数量异常，请重新读取。");
    return [side(profile, 0), side(profile, 1)];
  }

  function render(page, index) {
    function svgNode(tag, attrs) {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
      return node;
    }
    const svg = svgNode("svg", {
      viewBox: "0 0 " + width + " " + height, class: "folio-sheet", role: "img",
      "aria-label": index ? "探究档案背面，实验三和四" : "探究档案正面，实验一和二"
    });
    for (const item of page.items) {
      const { type, x, y, color } = item;
      if (type === "text") {
        const node = svgNode(type, { x, y, fill: color, "font-size": item.size,
          "font-weight": item.bold ? 700 : 400, "text-anchor": item.align });
        node.textContent = item.value;
        if (item.max) node.dataset.max = item.max;
        svg.append(node);
      } else if (type === "rect") svg.append(svgNode(type, { x, y, width: item.w, height: item.h, fill: color }));
      else svg.append(svgNode(type, { x1: x, y1: y, x2: item.x2, y2: item.y2, stroke: color, "stroke-width": item.weight }));
    }
    return svg;
  }
  function preview(host, profile) {
    host.replaceChildren();
    const pages = layout(profile);
    host.replaceChildren(...pages.map(render));
    for (const node of host.querySelectorAll("text[data-max]")) {
      if (node.getComputedTextLength() > Number(node.dataset.max)) {
        node.setAttribute("textLength", node.dataset.max);
        node.setAttribute("lengthAdjust", "spacingAndGlyphs");
      }
    }
  }
  global.BrainPortfolioSheets = Object.freeze({ layout, preview });
})(window);
