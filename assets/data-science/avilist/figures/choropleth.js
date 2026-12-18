// Keep family changes in the current geographic view, including after a zoom.
async function renderBirdMap(id, data, layout, config) {
  "use strict";
  const graph = document.getElementById(id);
  const payload = JSON.parse(document.getElementById("bird-counts").textContent);
  const input = document.getElementById(id + "-search");
  const panel = document.getElementById(id + "-suggest");
  const original = layout.title.text;
  const font = "system-ui, sans-serif";
  const ctx = document.createElement("canvas").getContext("2d");
  let current = "";

  // Wrap the existing title around the toolbar, including long family names.
  function heading(width) {
    const size = width < 550 ? 14 : 16;
    const text = current ? "Species per country — " + current + " (eBird × AviList)" : original;
    const lines = [""];
    const available = Math.max(210, width - (width < 550 ? 28 : 308));
    ctx.font = "600 " + size + "px " + font;
    for (const word of text.split(" ")) {
      const last = lines.length - 1;
      const line = (lines[last] + " " + word).trim();
      if (ctx.measureText(line).width > available && lines[last]) lines.push(word);
      else lines[last] = line;
    }
    graph.setAttribute("aria-label", text);
    graph.style.setProperty("--tools-top", (20 + lines.length * 21) + "px");
    return {
      title: {
        text: lines.join("<br>"), x: 0.02, xanchor: "left", y: 0.98, yanchor: "top",
        font: {size, weight: 600}
      },
      margin: {l: 6, r: 8, t: 25 + lines.length * 21 + (width < 550 ? 44 : 0), b: 10}
    };
  }

  function colorbar(width) {
    return {
      ...data[0].colorbar, thickness: width < 550 ? 10 : 15,
      len: Math.max(0.25, Math.min(0.86, width / 960)), outlinewidth: 0,
      tickformat: ",.0f", tickfont: {size: 11}, xpad: 4,
      title: { ...data[0].colorbar.title, font: {size: 12} }
    };
  }

  layout.font = {family: font, color: "#1e3346"};
  layout.hoverlabel = {
    bgcolor: "#fff", bordercolor: "#08776f", align: "left",
    font: {family: font, size: 13, color: "#1e3346"}
  };
  Object.assign(layout.geo, {
    uirevision: "avilist-map", coastlinecolor: "#8596a1", coastlinewidth: 0.5,
    showocean: true, oceancolor: "#f2f7fa", landcolor: "#e6e6e6"
  });
  data[0].marker.line.width = 0.55;
  // Keep the built-in pan, selection, reset and export controls. Leave wheel
  // scrolling to the article until the reader engages the map.
  graph.tabIndex = 0;
  graph.addEventListener("wheel", event => {
    if (!graph.contains(document.activeElement) && !event.ctrlKey && !event.metaKey) {
      event.stopImmediatePropagation();
    }
  }, { capture: true, passive: true });
  // The map and its colorbar must resize together, under a single observer.
  // Never autosize while the iframe is hidden or too small for the scale.
  const minWidth = 160;
  let renderedWidth = 0, renderedLabel, drawing = false;
  async function draw() {
    if (drawing) return;
    drawing = true;
    try {
      while (graph.clientWidth >= minWidth &&
             (graph.clientWidth !== renderedWidth || current !== renderedLabel)) {
        const width = graph.clientWidth;
        const label = current;
        const bar = colorbar(width);
        const z = payload[label || "All families"];
        // Integer ticks avoid duplicate labels for families with very few species.
        const small = Math.max(...z) <= 5;
        const view = { ...heading(width), width };
        if (!renderedWidth) {
          Object.assign(layout, view);
          data[0].colorbar = bar;
          if (label) {
            data[0].z = z;
            if (small) Object.assign(bar, {dtick: 1, tickmode: "linear"});
          }
          await Plotly.newPlot(graph, data, layout, {
            ...config, responsive: false, scrollZoom: true, displaylogo: false, displayModeBar: true
          });
        } else {
          const changes = {"colorbar.len": bar.len, "colorbar.thickness": bar.thickness};
          if (label !== renderedLabel) {
            changes.z = [z];
            changes["colorbar.dtick"] = small ? 1 : null;
            changes["colorbar.tickmode"] = small ? "linear" : "auto";
          }
          await Plotly.update(graph, changes, view, [0]);
        }
        renderedWidth = width;
        renderedLabel = label;
      }
    } finally {
      drawing = false;
    }
  }

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "picker-clear";
  clear.setAttribute("aria-label", "All families");
  clear.hidden = true;
  clear.innerHTML = '<svg aria-hidden="true" viewBox="0 0 20 20"><path stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M5 5L15 15M5 15L15 5"/></svg>';
  input.parentNode.append(clear);

  function select(label) {
    picker.setValue(label);
    clear.hidden = !label;
    if (current === label) return;
    current = label;
    draw();
  }

  const picker = bindFamilyPicker(input, panel, Object.keys(payload), select);
  input.addEventListener("input", () => {
    if (Object.hasOwn(payload, input.value)) select(input.value);
  });
  clear.addEventListener("click", () => {
    select("");
    input.focus({preventScroll: true});
    picker.close();
  });

  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    if (graph.clientWidth >= minWidth && (graph.clientWidth !== renderedWidth || current !== renderedLabel)) {
      timer = setTimeout(draw, 80);
    }
  }).observe(graph);
  await draw();
}
