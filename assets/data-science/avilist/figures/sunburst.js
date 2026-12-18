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

  let layer, active, drag, moved, pending;
  let zoom = 1, x = 0, y = 0, angle = 0;
  const centerY = layout.height / 2 + (layout.margin.t - layout.margin.b) / 2;
  const icons = Plotly.Icons;

  function dismiss() {
    if (active) active.classList.remove("is-active");
    active = null;
    tip.hidden = true;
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
    const left = px + w + 18 <= innerWidth ? px + 13 : px - w - 13;
    tip.style.left = Math.max(5, Math.min(innerWidth - w - 5, left)) + "px";
    tip.style.top = Math.max(5, Math.min(innerHeight - h - 5, py + h + 18 <= innerHeight ? py + 12 : py - h - 12)) + "px";
  }

  function paint() {
    pending = 0;
    graph.style.touchAction = zoom > 1 ? "pinch-zoom" : "";
    const cx = graph.clientWidth / 2;
    const cy = centerY;
    // Keep a portion of the disk reachable even after a long drag.
    const limit = Math.min(cx, cy) * zoom * 0.8;
    x = Math.max(-limit, Math.min(limit, x));
    y = Math.max(-limit, Math.min(limit, y));
    layer.setAttribute("transform", "translate(" + (cx + x) + "," + (cy + y) +
      ") rotate(" + angle + ") scale(" + zoom + ") translate(" + -cx + "," + -cy + ")");
  }

  function changeZoom(factor, px = graph.clientWidth / 2, py = centerY) {
    dismiss();
    const next = Math.min(7, Math.max(0.7, zoom * factor));
    x += (px - graph.clientWidth / 2 - x) * (1 - next / zoom);
    y += (py - centerY - y) * (1 - next / zoom);
    zoom = next;
    if (!pending) pending = requestAnimationFrame(paint);
  }

  function fit() {
    dismiss();
    zoom = 1;
    angle = x = y = 0;
    paint();
  }

  function navigate(level) {
    fit();
    Plotly.restyle(graph, {level: level || ""}, [0]);
  }
  function reset() { navigate(""); }

  // The original hover strings are shown in a wrapping, unscaled HTML tooltip.
  trace.hoverinfo = "none";
  delete trace.hovertemplate;
  layout.width = frame.clientWidth;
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
    ...config, scrollZoom: false, doubleClick: false, displaylogo: false, modeBarButtons: [controls]
  });
  layer = graph.querySelector(".sunburstlayer");
  graph.on("plotly_afterplot", () => {
    layer = graph.querySelector(".sunburstlayer");
    paint();
  });
  graph.on("plotly_hover", ({points, event}) => {
    if (!drag && event) inspect(event.target.closest(".slice"), points[0].pointNumber, event.clientX, event.clientY);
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
    if (inTools(e) || !e.isPrimary || (e.button !== 0 && e.button !== 2)) return;
    moved = false;
    drag = {id: e.pointerId, px: e.clientX, py: e.clientY, x, y, angle, rotate: e.button === 2};
  });
  graph.addEventListener("pointermove", e => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    if (!moved) {
      moved = true;
      graph.setPointerCapture(e.pointerId);
      graph.style.cursor = drag.rotate ? "ns-resize" : "grabbing";
      dismiss();
    }
    if (drag.rotate) angle = drag.angle + dy * 0.35;
    else { x = drag.x + dx; y = drag.y + dy; }
    if (!pending) pending = requestAnimationFrame(paint);
  });
  function end(e) {
    if (!drag || drag.id !== e.pointerId) return;
    drag = null;
    graph.style.cursor = "";
  }
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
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
    const slices = Array.from(layer.querySelectorAll(".slice"));
    const index = slices.indexOf(active);
    switch (e.key) {
      case "ArrowLeft": case "ArrowRight": case "ArrowUp": case "ArrowDown": {
        if (!slices.length) return;
        const forward = e.key === "ArrowRight" || e.key === "ArrowDown";
        const next = forward ? index + 1 : index < 0 ? -1 : index - 1;
        const slice = slices[(next + slices.length) % slices.length];
        const rect = slice.getBoundingClientRect();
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
      case "Escape": case "Home": reset(); break;
      default: return;
    }
    e.preventDefault();
  });
  let width = frame.clientWidth;
  new ResizeObserver(() => {
    if (width === frame.clientWidth) return;
    width = frame.clientWidth;
    fit();
    Plotly.relayout(graph, {width});
  }).observe(frame);
}
