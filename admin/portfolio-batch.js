(function (global) {
  "use strict";

  // A single reusable 300 dpi page. All text is drawn locally with the same coordinates as the preview.
  async function rasterize(canvas, page) {
    canvas.width = Math.round(page.width * 300 / 72);
    canvas.height = Math.round(page.height * 300 / 72);
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx || ctx.isContextLost?.()) throw Error("CANVAS_FAILED");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(canvas.width / page.width, canvas.height / page.height);
    for (const item of page.items) {
      ctx.fillStyle = item.color;
      if (item.type === "rect") {
        ctx.fillRect(item.x, item.y, item.w, item.h);
      } else if (item.type === "line") {
        ctx.strokeStyle = item.color;
        ctx.lineWidth = item.weight;
        ctx.beginPath();
        ctx.moveTo(item.x, item.y);
        ctx.lineTo(item.x2, item.y2);
        ctx.stroke();
      } else if (item.type === "text") {
        ctx.font = (item.bold ? "700 " : "400 ") + item.size + 'px "Microsoft YaHei", DengXian, "PingFang SC", sans-serif';
        ctx.textAlign = item.align === "middle" ? "center" : item.align === "end" ? "right" : "left";
        if (item.max) ctx.fillText(item.value, item.x, item.y, item.max);
        else ctx.fillText(item.value, item.x, item.y);
      } else throw Error("CANVAS_FAILED");
    }
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.95));
    if (ctx.isContextLost?.() || !jpeg?.size || jpeg.type !== "image/jpeg") throw Error("CANVAS_FAILED");
    return jpeg;
  }

  // PDF 1.7, one DCT image per sheet. The only variable text in PDF syntax is numeric.
  // Keep binary data in Blobs so a large class never needs 78 uncompressed canvases.
  function pdfWriter() {
    const chunks = [];
    const offsets = [0];
    const pages = [];
    let size = 0;
    function append(value) {
      chunks.push(value);
      size += typeof value === "string" ? value.length : value.size;
    }
    function object(id, dictionary, stream) {
      offsets[id] = size;
      append(id + " 0 obj\n<< " + dictionary);
      if (stream) {
        append(" /Length " + (stream.size ?? stream.length) + " >>\nstream\n");
        append(stream);
        append("\nendstream\n");
      } else append(" >>\n");
      append("endobj\n");
    }
    append("%PDF-1.7\n");
    append(new Blob([new Uint8Array([37, 226, 227, 207, 211, 10])]));
    return {
      add(page, jpeg, canvas) {
        const id = 3 + 3 * pages.length;
        const dimensions = page.width.toFixed(4) + " " + page.height.toFixed(4);
        pages.push(id + " 0 R");
        object(id, "/Type /Page /Parent 2 0 R /MediaBox [0 0 " + dimensions +
          "] /Resources << /XObject << /Im " + (id + 1) + " 0 R >> >> /Contents " + (id + 2) + " 0 R");
        object(id + 1, "/Type /XObject /Subtype /Image /Width " + canvas.width + " /Height " + canvas.height +
          " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode", jpeg);
        object(id + 2, "", "q\n" + page.width.toFixed(4) + " 0 0 " + page.height.toFixed(4) + " 0 0 cm\n/Im Do\nQ");
      },
      finish(expected) {
        if (!expected || pages.length !== expected || expected % 2) throw Error("INCOMPLETE");
        object(1, "/Type /Catalog /Pages 2 0 R /ViewerPreferences << /Duplex /DuplexFlipLongEdge /PrintScaling /None >>");
        object(2, "/Type /Pages /Count " + pages.length + " /Kids [" + pages.join(" ") + "]");
        const xref = size;
        append("xref\n0 " + offsets.length + "\n0000000000 65535 f \n");
        for (const offset of offsets.slice(1)) append(String(offset).padStart(10, "0") + " 00000 n \n");
        append("trailer\n<< /Size " + offsets.length + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n");
        return new Blob(chunks, { type: "application/pdf" });
      }
    };
  }

  function ordered(members) {
    const collator = new Intl.Collator("zh-CN", { numeric: true });
    return members.slice().sort((a, b) => collator.compare(a.studentId, b.studentId) ||
      a.studentId.localeCompare(b.studentId));
  }

  async function generate({ className, members, version, call, signal, progress }) {
    const roster = ordered(members);
    if (!version || !roster.length || new Set(roster.map(m => m.studentId)).size !== roster.length) throw Error("STALE");
    const check = () => { if (signal.aborted) throw Error("CANCELLED"); };
    const canvas = document.createElement("canvas");
    const pdf = pdfWriter();
    let done = 0;
    let batchSize = 4;
    let missing = 0;
    let flagged = 0;
    try {
      await document.fonts?.ready;
      while (done < roster.length) {
        check();
        const part = roster.slice(done, done + batchSize);
        progress(done, "读取实验记录");
        check();
        let result;
        try {
          result = await call({ action: "batch", className, batchVersion: version, studentIds: part.map(m => m.studentId) });
        } catch (error) {
          if (error.message !== "BATCH_TOO_LARGE" || batchSize === 1) throw error;
          batchSize = Math.floor(batchSize / 2);
          continue;
        }
        check();
        if (result.batchVersion !== version || result.inquiries?.length !== part.length) throw Error("STALE");
        for (const [i, member] of part.entries()) {
          const data = result.inquiries[i];
          if (!data || data.studentId !== member.studentId || data.name !== member.name || data.group !== member.group ||
              data.className !== className || data.schemaVersion !== 1 ||
              data.sections.some(s => Boolean(s.count) !== member.experiments.includes(s.id) ||
                Boolean(s.identityHold) !== Boolean(member.withheld?.includes(s.id)) ||
                (s.count && !member.sourceIds.includes(s.sourceId)))) throw Error("STALE");
          const profile = global.BrainInquiryPortfolio.build(data);
          missing += profile.sections.filter(s => !s.count && !s.identityHold).length;
          flagged += profile.sections.filter(s => s.warnings.length).length;
          progress(done, "排版并生成 PDF");
          const pages = global.BrainPortfolioSheets.layout(profile);
          if (pages.length !== 2) throw Error("INCOMPLETE");
          for (const page of pages) {
            check();
            const jpeg = await rasterize(canvas, page);
            check();
            pdf.add(page, jpeg, canvas);
          }
          done++;
        }
      }
      progress(done, "核对名单和页数");
      check();
      const current = await call({ action: "list", className });
      check();
      if (current.batchVersion !== version) throw Error("STALE");
      return { file: pdf.finish(roster.length * 2), missing, flagged };
    } finally {
      canvas.width = canvas.height = 1;
    }
  }

  global.BrainPortfolioBatch = Object.freeze({ generate, ordered });
})(window);
