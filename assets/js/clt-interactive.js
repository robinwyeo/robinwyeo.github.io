(function () {
  "use strict";

  // The same asset also runs the seeded simulation in a dedicated worker.
  if (typeof window === "undefined") {
    self.onmessage = ({data}) => self.postMessage(calculate(data.config, data.n));
    return;
  }

  if (window.renderCLTInteractivePlot) return;
  const source = document.currentScript?.src;

  function addStyles() {
    if (document.getElementById("clt-widget-styles")) return;
    const style = document.createElement("style");
    style.id = "clt-widget-styles";
    style.textContent = `
      .clt-widget {
        border:1px solid #cfdae2; border-radius:8px; margin:1.5rem 0; padding:1rem;
        background:#fff; color:#1e3346; --clt-accent:#08776f;
      }
      .clt-widget__controls {
        display:flex; flex-wrap:wrap; gap:.75rem; align-items:center; margin-bottom:.75rem;
      }
      .clt-widget__controls label { color:inherit }
      .clt-widget__controls label span {
        font-variant-numeric:tabular-nums; color:var(--clt-accent); background:#e4f4f1; border-radius:5px;
        box-shadow:0 0 0 2px #e4f4f1;
      }
      .clt-widget__controls input[type=range] {
        max-width:420px; width:100%; accent-color:var(--clt-accent); cursor:ew-resize;
        background:transparent; border-color:transparent; box-shadow:none; transition:none;
      }
      .clt-widget__status { color:#506679; font-size:.9rem; font-variant-numeric:tabular-nums }
      .clt-widget__canvas-wrap {
        height:420px; display:flex; flex-direction:column; font:12px/1.4 system-ui,sans-serif;
        box-shadow:inset 0 1px #e3ebef;
      }
      .clt-widget__title { padding:10px 0 4px; text-align:center; font-size:16px; font-weight:650; text-wrap:balance }
      .clt-widget__plot { flex:1; min-height:0; position:relative }
      .clt-widget__plot svg {
        display:block; width:100%; height:100%; fill:#506679; cursor:crosshair;
        touch-action:pan-y pinch-zoom; user-select:none; font-variant-numeric:tabular-nums;
      }
      .clt-widget__plot svg > * { pointer-events:none }
      .clt-widget__legend { display:flex; flex-wrap:wrap; justify-content:center; column-gap:8px }
      .clt-widget__legend button {
        display:flex; align-items:center; gap:7px; font:inherit; font-weight:500; appearance:none; color:inherit;
        padding:7px 8px; min-height:34px; background:#f2f6f8; border:0; border-radius:5px; cursor:pointer;
      }
      .clt-widget__legend button::before {
        content:""; width:22px; height:10px; border-radius:2px; background:var(--clt-fill);
      }
      .clt-widget__legend button:last-child::before {
        height:0; border-top:2px dashed #1e3346; border-radius:0; background:none;
      }
      .clt-widget__legend button[aria-pressed=false] { background:none; color:#506679; text-decoration:line-through }
      .clt-widget__legend button[aria-pressed=false]::before { opacity:.4 }
      .clt-widget__legend button:hover, .clt-widget__legend button:focus-visible { background:#e4f4f1 }
      .clt-widget__legend button:active { background:#cce9e4 }
      .clt-widget :focus-visible { outline:2px solid var(--clt-accent); outline-offset:2px }
      .clt-widget__tip {
        position:absolute; pointer-events:none; width:236px; max-width:100%; box-sizing:border-box;
        padding:9px 12px; border-radius:7px; color:white; background:#1e3346;
        box-shadow:0 3px 12px #1e334626; font-variant-numeric:tabular-nums;
      }
      .clt-widget__tip div { display:flex; justify-content:space-between; gap:12px; margin-top:4px }
      .clt-widget__tip div:first-child { margin:0 0 6px; color:#abefe4; font-weight:600 }
      .clt-widget__tip b { white-space:nowrap }
    `;
    document.head.appendChild(style);
  }

  function seededRandom(seed) {
    return function () {
      seed |= 0;
      seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normalPdf(x, mean, std) {
    var z = (x - mean) / std;
    return Math.exp(-0.5 * z * z) / (std * Math.sqrt(2 * Math.PI));
  }

  function drawStandardNormal(rng) {
    var u = 1 - rng();
    var v = 1 - rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function drawSampleMean(distribution, n, rng) {
    var i;
    var sum = 0;

    if (distribution === "dice") {
      for (i = 0; i < n; i += 1) {
        sum += Math.floor(rng() * 6) + 1;
      }
      return sum / n;
    }

    if (distribution === "exponential") {
      for (i = 0; i < n; i += 1) {
        sum += -Math.log(1 - rng());
      }
      return sum / n;
    }

    if (distribution === "mixture") {
      var rightCount = 0;
      for (i = 0; i < n; i += 1) {
        if (rng() < 0.7) {
          rightCount += 1;
        }
      }
      var leftCount = n - rightCount;
      var rightSum = rightCount * 5 + Math.sqrt(rightCount) * 2 * drawStandardNormal(rng);
      var leftSum = leftCount * -4 + Math.sqrt(leftCount) * drawStandardNormal(rng);
      return (rightSum + leftSum) / n;
    }

    throw new Error("Unknown CLT distribution: " + distribution);
  }

  function quantile(sortedValues, p) {
    var idx = Math.min(sortedValues.length - 1, Math.max(0, Math.floor(p * sortedValues.length)));
    return sortedValues[idx];
  }

  function buildHistogram(values, bins, preferredRange) {
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var min = preferredRange ? preferredRange[0] : quantile(sorted, 0.005);
    var max = preferredRange ? preferredRange[1] : quantile(sorted, 0.995);
    var padding = (max - min) * 0.025 || 1;
    min -= padding;
    max += padding;

    var binWidth = (max - min) / bins;
    var counts = Array.from({ length: bins }, function () { return 0; });
    var included = 0;

    values.forEach(function (value) {
      if (value < min || value > max) {
        return;
      }
      var idx = Math.min(bins - 1, Math.floor((value - min) / binWidth));
      counts[idx] += 1;
      included += 1;
    });

    var histogram = counts.map(function (count, idx) {
      return {
        x: min + (idx + 0.5) * binWidth,
        y: count / (included * binWidth)
      };
    });

    return { histogram: histogram, min: min, max: max };
  }

  function simulate(config, n) {
    var rng = seededRandom((config.seed || 1) + n * 1009);
    var trials = config.trials || 5000;
    var maxTrials = config.maxTrials || 5000;
    if (trials > maxTrials) {
      trials = maxTrials;
    }
    var values = [];
    var useApprox = (n * trials) > 1500000;

    if (useApprox) {
      var approxSd = config.popStd / Math.sqrt(n);
      for (var j = 0; j < trials; j += 1) {
        values.push(config.popMean + approxSd * drawStandardNormal(rng));
      }
      return values;
    }

    for (var i = 0; i < trials; i += 1) {
      values.push(drawSampleMean(config.distribution, n, rng));
    }
    return values;
  }

  function calculate(config, n) {
    const values = simulate(config, n);
    const range = config.distribution === "dice" && n === 1 ? [0.5, 6.5] : null;
    return {n, hist:buildHistogram(values, config.bins || 60, range), trials:values.length};
  }

  // Choose legible tick intervals without changing the simulated range.
  function tickStep(span, target) {
    const raw = span / target;
    const unit = 10 ** Math.floor(Math.log10(raw));
    return unit * [1, 2, 2.5, 5, 10].find(step => step >= raw / unit);
  }

  function tick(value) {
    return Number(value.toFixed(5));
  }

  function density(value) {
    return value > 0 && value < 0.001 ? value.toPrecision(2) : value.toFixed(3);
  }

  window.renderCLTInteractivePlot = function (containerId, config) {
    const container = document.getElementById(containerId);
    if (!container || container.querySelector(".clt-widget")) return;
    addStyles();

    const bins = config.bins || 60;
    container.innerHTML = `
      <div class="clt-widget" role="group">
        <div class="clt-widget__controls">
          <label for="${containerId}-slider"><strong>Sample size n:</strong> <span id="${containerId}-value" aria-hidden="true"></span></label>
          <input id="${containerId}-slider" type="range" min="1" max="250" step="1"
                 aria-controls="${containerId}-canvas" aria-describedby="${containerId}-status">
          <span id="${containerId}-status" class="clt-widget__status"></span>
        </div>
        <div class="clt-widget__canvas-wrap">
          <div class="clt-widget__title" id="${containerId}-title"></div>
          <div class="clt-widget__plot">
            <svg id="${containerId}-canvas" tabindex="0" role="slider" aria-label="Sample mean"
                 aria-describedby="${containerId}-title" aria-valuemin="1" aria-valuemax="${bins}"></svg>
            <div class="clt-widget__tip" aria-hidden="true" hidden></div>
          </div>
          <div class="clt-widget__legend">
            <button type="button" aria-controls="${containerId}-canvas" aria-pressed="true">Simulated sample means</button>
            <button type="button" aria-controls="${containerId}-canvas" aria-pressed="true">CLT normal approximation</button>
          </div>
        </div>
      </div>`;

    const widget = container.querySelector(".clt-widget");
    const slider = widget.querySelector("input");
    const valueLabel = widget.querySelector("label span");
    const status = widget.querySelector(".clt-widget__status");
    const title = widget.querySelector(".clt-widget__title");
    const svg = widget.querySelector("svg");
    const tip = widget.querySelector(".clt-widget__tip");
    const [bars, curve] = widget.querySelectorAll("button");
    widget.setAttribute("aria-label", config.title);
    widget.style.setProperty("--clt-fill", config.fillColor);
    slider.value = config.nDefault || 30;

    const cache = new Map();
    const left = 58, top = 14;
    let width, bottom, binWidth, y, hist, se, marker, index;
    let showBars = true, showCurve = true;
    let displayed, keyboard, tipLeft, tipBelow;

    function draw() {
      width = svg.clientWidth - left - 16;
      bottom = svg.clientHeight - 44;
      if (width <= 0 || bottom <= top) return;
      const samples = hist.histogram;
      const span = hist.max - hist.min;
      binWidth = width / bins;
      const normalLine = Array.from({length:161}, (_, i) =>
        normalPdf(hist.min + span * i / 160, config.popMean, se));
      const peak = Math.max(showBars ? Math.max(...samples.map(bin => bin.y)) : 0,
                            showCurve ? Math.max(...normalLine) : 0);
      const yStep = tickStep(peak, 6);
      const rows = Math.ceil(peak * 1.03 / yStep);
      y = value => bottom - (bottom - top) * value / (rows * yStep);
      const xStep = config.distribution === "dice" && displayed === 1
        ? 1 : tickStep(span, Math.max(4, Math.min(10, Math.round(width / 46))));

      let content = "";
      for (let i = 0; i <= rows; i++) {
        const pos = y(i * yStep);
        content += `<line x1="${left}" x2="${left + width}" y1="${pos}" y2="${pos}" stroke="${i ? "#e1e9ee" : "#a9b9c6"}"/>
          <text x="${left - 8}" y="${pos + 4}" text-anchor="end">${tick(i * yStep)}</text>`;
      }
      for (let i = Math.ceil(hist.min / xStep); i <= Math.floor(hist.max / xStep); i++) {
        const pos = left + width * (i * xStep - hist.min) / span;
        content += `<text x="${pos}" y="${bottom + 18}" text-anchor="middle">${tick(i * xStep)}</text>`;
      }
      content += `<g fill="#1e3346" text-anchor="middle" font-weight="600">
        <text x="${left + width / 2}" y="${bottom + 38}">Sample mean</text>
        <text transform="translate(12 ${(top + bottom) / 2}) rotate(-90)">Density</text></g>`;
      if (showBars) {
        const gap = Math.min(1, binWidth * 0.15);
        content += '<g fill="var(--clt-fill)">';
        samples.forEach((bin, i) => {
          content += `<rect x="${left + i * binWidth + gap / 2}" y="${y(bin.y)}"
            width="${binWidth - gap}" height="${bottom - y(bin.y)}"/>`;
        });
        content += "</g>";
      }
      if (showCurve) {
        const points = normalLine.map((v, i) => `${left + i * width / 160},${y(v)}`).join(" ");
        content += `<polyline fill="none" stroke="#1e3346" stroke-width="2.25" stroke-dasharray="6 5" points="${points}"/>`;
      }
      svg.innerHTML = content + '<g aria-hidden="true"></g>';
      marker = svg.lastElementChild;
      inspect(index, keyboard && document.activeElement === svg);
    }

    // Match both series at the centre of the same bin, even when the bar is empty.
    function inspect(i, visible, pointerY) {
      if (!marker) return;
      index = Math.max(0, Math.min(bins - 1, i));
      const bin = hist.histogram[index];
      const normal = normalPdf(bin.x, config.popMean, se);
      const half = (hist.max - hist.min) / bins / 2;
      const range = (bin.x - half).toFixed(3) + " – " + (bin.x + half).toFixed(3);
      const rows = [["Sample mean", range]];
      if (showBars) rows.push([bars.textContent, density(bin.y)]);
      if (showCurve) rows.push([curve.textContent, density(normal)]);
      svg.setAttribute("aria-valuenow", index + 1);
      svg.setAttribute("aria-valuetext", rows.map(row => row.join(" ")).join(", "));

      const first = tip.hidden;
      tip.hidden = !visible;
      if (!visible) {
        marker.replaceChildren();
        return;
      }
      const x = left + (index + 0.5) * binWidth;
      marker.innerHTML = `<line x1="${x}" x2="${x}" y1="${top}" y2="${bottom}" stroke="#08776f" stroke-dasharray="3 3"/>
        ${showBars ? `<rect x="${x - binWidth / 2}" y="${y(bin.y)}" width="${binWidth}" height="${bottom - y(bin.y)}" fill="var(--clt-fill)"/>` : ""}
        ${showCurve ? `<circle cx="${x}" cy="${y(normal)}" r="4" stroke="#1e3346" stroke-width="2" fill="white"/>` : ""}`;
      tip.innerHTML = rows.map(([label, value]) => `<div>${label}<b>${value}</b></div>`).join("");
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      // Stay on the same side while scrubbing until the tooltip would hit an edge.
      const canLeft = x >= w + 12;
      const canRight = x + w + 12 <= svg.clientWidth;
      if (first || !canLeft || !canRight) tipLeft = !canRight || (canLeft && x > svg.clientWidth / 2);
      if (canLeft || canRight) {
        tip.style.left = (tipLeft ? x - w - 12 : x + 12) + "px";
        tip.style.top = top + "px";
      } else {
        const peak = y(Math.max(showBars ? bin.y : 0, showCurve ? normal : 0));
        if (first) tipBelow = (pointerY ?? peak) < bottom / 2;
        if (peak < top + h + 6) tipBelow = true;
        else if (peak > bottom - h - 6) tipBelow = false;
        tip.style.left = (svg.clientWidth - w) / 2 + "px";
        tip.style.top = (tipBelow ? bottom - h : top) + "px";
      }
    }

    function dismiss() {
      keyboard = false;
      if (marker) marker.replaceChildren();
      tip.hidden = true;
    }

    function point(event) {
      const rect = svg.getBoundingClientRect();
      const px = event.clientX - rect.left - left;
      const py = event.clientY - rect.top;
      if (px < 0 || px > width || py < top || py > bottom) return dismiss();
      const next = Math.min(bins - 1, Math.floor(px / binWidth));
      if (next === index && !tip.hidden) return;
      keyboard = false;
      inspect(next, true, py);
    }

    svg.addEventListener("pointerdown", point);
    svg.addEventListener("pointermove", point);
    svg.addEventListener("pointercancel", dismiss);
    svg.addEventListener("pointerleave", event => {
      if (event.pointerType !== "touch" && !keyboard) dismiss();
    });
    document.addEventListener("pointerdown", event => {
      if (!svg.contains(event.target)) dismiss();
    }, true);
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && !tip.hidden) dismiss();
    });
    svg.addEventListener("blur", dismiss);
    svg.addEventListener("focus", () => {
      keyboard = svg.matches(":focus-visible");
      if (keyboard) inspect(index, true);
    });
    svg.addEventListener("keydown", event => {
      const positions = {
        ArrowRight:index + 1, ArrowUp:index + 1, ArrowLeft:index - 1, ArrowDown:index - 1,
        PageUp:index + 10, PageDown:index - 10, Home:0, End:bins - 1
      };
      if (typeof positions[event.key] !== "number") return;
      event.preventDefault();
      keyboard = true;
      inspect(positions[event.key], true);
    });

    // Leave at least one series visible and keep the selection across sample sizes.
    [bars, curve].forEach(button => button.addEventListener("click", () => {
      if (button === bars) showBars = !showBars;
      else showCurve = !showCurve;
      if (!showBars && !showCurve) {
        showBars = button === curve;
        showCurve = button === bars;
      }
      bars.setAttribute("aria-pressed", showBars);
      curve.setAttribute("aria-pressed", showCurve);
      draw();
    }));

    // Keep only one expensive simulation in flight. When it completes, read
    // the latest slider position instead of queuing every intermediate value.
    let worker, busy = false;
    let canOffload = source && typeof Worker === "function" && !source.startsWith("file:");
    function fallback() {
      canOffload = false;
      if (worker) worker.terminate();
      update();
    }

    function update() {
      const n = Number(slider.value);
      valueLabel.textContent = n;
      if (!cache.has(n) && hist && n >= 24 && canOffload) {
        if (busy) return;
        try {
          if (!worker) {
            worker = new Worker(source);
            worker.onerror = fallback;
            worker.onmessage = ({data}) => {
              busy = false;
              cache.set(data.n, data);
              update();
            };
          }
          busy = true;
          worker.postMessage({config, n});
          return;
        } catch {
          fallback();
          return;
        }
      }
      if (n === displayed) return;
      if (!cache.has(n)) cache.set(n, calculate(config, n));
      const data = cache.get(n);
      displayed = n;
      title.textContent = config.title + " (" + (n === 1 ? config.rawLabel : "n = " + n) + ")";
      status.textContent = data.trials.toLocaleString() + " simulated trials";
      hist = data.hist;
      se = config.popStd / Math.sqrt(n);
      index = Math.floor((config.popMean - hist.min) * bins / (hist.max - hist.min));
      draw();
    }

    // Coalesce rapid drags and reuse identical seeded results on the way back.
    let frame;
    function schedule() {
      valueLabel.textContent = slider.value;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    slider.addEventListener("input", schedule);
    slider.addEventListener("change", schedule);
    update();
    new ResizeObserver(draw).observe(svg);
  };
}());
