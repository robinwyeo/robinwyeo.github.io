// Only the SVG wedges move. The title, controls and tooltip stay at screen size.
async function renderSunburst(id, data, layout, config) {
  "use strict";
  const graph = document.getElementById(id);
  const frame = document.getElementById(id + "-vp");
  const trace = data[0];
  const tip = document.createElement("div");
  tip.className = "sunburst-tip";
  tip.hidden = true;
  tip.setAttribute("role", "status");
  frame.append(tip);
  graph.tabIndex = 0;
  graph.setAttribute("aria-label", layout.title.text);
  graph.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Enter Escape Home");
  graph.style.width = "100%";

  let layer, active, drag, moved, pending, hold;
  let zoom = 1, x = 0, y = 0, angle = 0;
  // A hidden iframe can briefly measure zero. In Plotly an explicit width
  // of zero asks for an autosize snapshot that this fixed-height plot lacks.
  const minWidth = 160;
  let width = frame.clientWidth;
  if (width < minWidth) {
    width = await new Promise(resolve => {
      const sizing = new ResizeObserver(() => {
        if (frame.clientWidth < minWidth) return;
        sizing.disconnect();
        resolve(frame.clientWidth);
      });
      sizing.observe(frame);
    });
  }
  const centerY = layout.height / 2 + (layout.margin.t - layout.margin.b) / 2;
  const icons = Plotly.Icons;
  const {t, r, b, l} = layout.margin;
  const diskSize = w => Math.min(w - l - r, layout.height - t - b);

  function dismiss() {
    if (active) active.classList.remove("is-active");
    active = null;
    tip.hidden = true;
  }
  function cancelDrag() {
    clearTimeout(hold);
    drag = null;
    graph.style.cursor = "";
  }

  function inspect(slice, index, px, py) {
    if (!slice || !trace.customdata[index]) return;
    dismiss();
    active = slice;
    active.classList.add("is-active");
    tip.replaceChildren();
    const fields = ["Order: ", "Family: ", "Genus: ", "n_species: "];
    trace.customdata[index].forEach((value, i) => {
      const line = document.createElement("div");
      const label = document.createElement("b");
      label.textContent = fields[i];
      line.append(label, String(value));
      tip.append(line);
    });
    tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    // Position within the visible part of the tall frame. In a narrow
    // article the tooltip often needs to go above or below the selected tip.
    const box = window.frameElement?.getBoundingClientRect();
    const top = Math.max(5, box ? 5 - box.top : 5);
    const bottom = Math.min(innerHeight, box ? parent.innerHeight - box.top : innerHeight) - 5;
    const left = px + w + 18 <= innerWidth ? px + 13 : px - w - 13;
    const above = py + h + 16 > bottom && py - top > bottom - py;
    tip.style.left = Math.max(5, Math.min(innerWidth - w - 5, left)) + "px";
    tip.style.top = Math.max(top, Math.min(bottom - h, above ? py - h - 14 : py + 14)) + "px";
  }

  function paint() {
    pending = 0;
    if (!layer || !layer.isConnected) return;
    graph.style.touchAction = zoom > 1 ? "pinch-zoom" : "";
    const cx = width / 2;
    const cy = centerY;
    // Keep a portion of the disk reachable even after a long drag.
    const limit = diskSize(width) * zoom * 0.4;
    x = Math.max(-limit, Math.min(limit, x));
    y = Math.max(-limit, Math.min(limit, y));
    layer.setAttribute("transform", "translate(" + (cx + x) + "," + (cy + y) +
      ") rotate(" + angle + ") scale(" + zoom + ") translate(" + -cx + "," + -cy + ")");
  }

  function schedulePaint() {
    if (!pending) pending = requestAnimationFrame(paint);
  }

  function changeZoom(factor, px = width / 2, py = centerY) {
    dismiss();
    const next = Math.min(7, Math.max(0.7, zoom * factor));
    x += (px - width / 2 - x) * (1 - next / zoom);
    y += (py - centerY - y) * (1 - next / zoom);
    zoom = next;
    schedulePaint();
  }

  function fit() {
    cancelDrag();
    dismiss();
    zoom = 1;
    angle = x = y = 0;
    paint();
  }

  // Serialize drill-down and resize. A second request during a redraw
  // supersedes any intermediate sizes, without losing the chosen branch.
  let drawing = false, nextLevel;
  async function redraw() {
    if (drawing || frame.clientWidth < minWidth) return;
    drawing = true;
    try {
      while (frame.clientWidth >= minWidth && (width !== frame.clientWidth || nextLevel !== undefined)) {
        if (width !== frame.clientWidth) {
          dismiss();
          cancelDrag();
          const size = frame.clientWidth;
          const ratio = diskSize(size) / diskSize(width);
          x *= ratio;
          y *= ratio;
          width = size;
          await Plotly.relayout(graph, {width});
        } else {
          const level = nextLevel;
          nextLevel = undefined;
          await Plotly.restyle(graph, {level}, [0]);
        }
      }
    } finally {
      drawing = false;
    }
  }
  function navigate(level) {
    fit();
    nextLevel = level || "";
    redraw();
  }
  function reset() { navigate(""); }

  // The original hover strings are shown in a wrapping, unscaled HTML tooltip.
  trace.hoverinfo = "none";
  delete trace.hovertemplate;
  layout.width = width;
  layout.title = {
    ...layout.title, x: 0.02, xanchor: "left", y: 0.987, yanchor: "top",
    font: {family: "system-ui, sans-serif", size: 16, weight: 600, color: "#1e3346"}
  };
  const controls = [
    {name: "Zoom in", icon: icons.zoom_plus, click: () => changeZoom(1.4)},
    {name: "Zoom out", icon: icons.zoom_minus, click: () => changeZoom(1 / 1.4)},
    {name: "Reset", icon: icons.home, click: reset},
    "toImage"
  ];
  await Plotly.newPlot(graph, data, layout, {
    ...config, responsive: false, scrollZoom: false, doubleClick: false, displaylogo: false, modeBarButtons: [controls]
  });
  layer = graph.querySelector(".sunburstlayer");
  graph.on("plotly_afterplot", () => {
    layer = graph.querySelector(".sunburstlayer");
    paint();
  });
  graph.on("plotly_hover", ({points, event}) => {
    if (!drag && event && points?.length) {
      inspect(event.target.closest(".slice"), points[0].pointNumber, event.clientX, event.clientY);
    }
  });
  graph.on("plotly_unhover", dismiss);
  graph.on("plotly_sunburstclick", event => {
    // Plotly supplies the parent level for a center click and the child for a wedge.
    if ("nextLevel" in event) navigate(event.nextLevel);
    return false;
  });

  const inTools = e => e.target.closest(".modebar");
  graph.addEventListener("wheel", e => {
    // Let the article scroll until the user focuses the chart or pinches.
    if (inTools(e) || !(e.ctrlKey || e.metaKey || document.activeElement === graph)) return;
    if (!e.deltaY || (zoom <= 1 && e.deltaY > 0 && !e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 0 ? 1 : 16);
    changeZoom(Math.exp(-Math.max(-0.3, Math.min(0.3, delta * 0.003))), e.clientX, e.clientY);
  }, {capture: true, passive: false});

  graph.addEventListener("contextmenu", e => { if (!inTools(e)) e.preventDefault(); });
  graph.addEventListener("pointerdown", e => {
    cancelDrag();
    if (!e.isPrimary) {
      moved = true;
      dismiss();
      return;
    }
    if (inTools(e) || (e.button !== 0 && e.button !== 2)) return;
    moved = false;
    drag = {id: e.pointerId, px: e.clientX, py: e.clientY, x, y, angle, rotate: e.button === 2};
    if (e.pointerType === "touch") {
      dismiss();
      const slice = e.target.closest(".slice");
      if (!slice) return;
      // A hold previews the wedge without navigating on release. Let
      // Plotly resolve the point at the current drill-down level.
      hold = setTimeout(() => {
        cancelDrag();
        moved = true;
        slice.querySelector("path").dispatchEvent(new MouseEvent("mouseover", {
          bubbles: true, clientX: e.clientX, clientY: e.clientY
        }));
      }, 450);
    }
  });
  graph.addEventListener("pointermove", e => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    if (!moved) {
      moved = true;
      clearTimeout(hold);
      if (e.buttons) graph.setPointerCapture(e.pointerId);
      graph.style.cursor = drag.rotate ? "ns-resize" : "grabbing";
      dismiss();
    }
    if (drag.rotate) angle = drag.angle + dy * 0.35;
    else { x = drag.x + dx; y = drag.y + dy; }
    schedulePaint();
  });
  function end(e) {
    if (!drag || drag.id !== e.pointerId) return;
    cancelDrag();
  }
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  graph.addEventListener("lostpointercapture", end);
  window.addEventListener("blur", () => {
    cancelDrag();
    dismiss();
  });
  graph.addEventListener("click", e => {
    if (moved && !inTools(e) && e.detail) {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);
  graph.addEventListener("dblclick", e => { if (!inTools(e)) reset(); }, true);
  graph.addEventListener("blur", dismiss);
  graph.addEventListener("keydown", e => {
    if (e.target !== graph || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!layer) return;
    switch (e.key) {
      case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown": {
        const slices = Array.from(layer.querySelectorAll(".slice"));
        const index = slices.indexOf(active);
        if (!slices.length) return;
        const forward = e.key === "ArrowRight" || e.key === "ArrowDown";
        const next = forward ? index + 1 : index < 0 ? -1 : index - 1;
        const slice = slices[(next + slices.length) % slices.length];
        let rect = slice.getBoundingClientRect();
        // Bring an off-screen wedge back into view during keyboard navigation.
        if (rect.right < 0 || rect.left > width || rect.bottom < 85 || rect.top > innerHeight) {
          x += width / 2 - rect.left - rect.width / 2;
          y += centerY - rect.top - rect.height / 2;
          paint();
          rect = slice.getBoundingClientRect();
        }
        slice.querySelector("path").dispatchEvent(new MouseEvent("mouseover", {
          bubbles: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2
        }));
        break;
      }
      case "Enter": case " ":
        if (active) active.querySelector("path").dispatchEvent(new MouseEvent("click", {bubbles: true}));
        break;
      case "+": case "=": changeZoom(1.4); break;
      case "-": changeZoom(1 / 1.4); break;
      case "Escape":
        if (active) dismiss();
        else if (zoom !== 1 || x || y || angle) fit();
        else reset();
        break;
      case "Home": reset(); break;
      default: return;
    }
    e.preventDefault();
  });
  let resizeTimer;
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    if (frame.clientWidth < minWidth) {
      cancelDrag();
      dismiss();
      return;
    }
    if (width !== frame.clientWidth || nextLevel !== undefined) {
      resizeTimer = setTimeout(redraw, 80);
    }
  }).observe(frame);
}
