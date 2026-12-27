(function () {
  var CONTAINER_ID = "avilist-fam-tree";
  var NEWICK;
  var META;
  var HEIGHT       = 760;
  var CDN          = "https://unpkg.com/@phylocanvas/phylocanvas.gl@1/dist/bundle.min.js";
  var STROKE       = [42, 42, 42, 255];
  var FONT         = [26, 26, 26, 255];
  var LINE_W       = 1.75;
  var FAMILY_HOVER = true;
  var DD_URL_BASE  = "/assets/data-science/avilist/phylogeny/subtrees/";
  var DD_FAM_TITLE = document.getElementById(CONTAINER_ID + "-dd-title").textContent;
  var DD_SP_TYPE   = "Rectangular";

  var _currentTree  = null;
  var _inFamilyMode = true;
  var _activeMeta   = META;
  var _container    = null;
  var _outerWrap    = null;
  var DEF_HI_COL    = [60, 115, 131, 255];
  var DEF_HALO_W    = 4;
  var DEF_HALO_R    = 12;
  var _overlay, _enterFamily;
  var _activeTip = "";
  var _pendingFamily = null;
  var _treeWidth = 0, _pixelRatio = 1;
  var _visible = false;

  function _metaUsesCompletionRing(meta) {
    for (var k in meta) {
      if (meta[k] && meta[k].inner_fill) return true;
    }
    return false;
  }

  function buildStyles(meta) {
    var s = {};
    Object.keys(meta).forEach(function (tip) {
      var m = meta[tip];
      var ring = m.color || "#aaaaaa";
      var fill = (m.inner_fill && m.inner_fill.length >= 3) ? m.inner_fill : ring;
      var style = {
        fillColour:   fill,
        strokeColour: ring,
        shape: "circle",
        size:  m.inner_fill ? 6 : 5,
        label: (m.label !== undefined && m.label !== null && m.label !== "") ? m.label : tip,
      };
      s[tip] = style;

      var us = tip.replace(/ /g, "_");
      if (us !== tip) s[us] = style;
    });
    return s;
  }

  function _metaRowForLeaf(key) {
    if (!key) return null;
    if (_activeMeta[key]) return _activeMeta[key];
    var spaced = String(key).replace(/_/g, " ");
    if (spaced !== key && _activeMeta[spaced]) return _activeMeta[spaced];
    return null;
  }

  var _tipEl = null;
  var _tipWidth = 0, _tipHeight = 0;
  var _hoverFrame = 0;
  function _ensureTip() {
    if (_tipEl) return _tipEl;
    _tipEl = document.createElement("div");
    _tipEl.setAttribute("data-phylo-tip", "1");
    _tipEl.style.cssText = [
      "position:fixed","left:0","top:0","z-index:99999","pointer-events:none","display:none",
      "box-sizing:border-box","width:max-content","max-width:min(380px,94vw)","padding:9px 11px",
      "font:12px/1.5 system-ui,Segoe UI,sans-serif","color:#24292f",
      "background:#fff","border:1px solid #d0d7de","border-radius:7px",
      "box-shadow:0 6px 18px rgba(31,35,40,.18)","white-space:pre-wrap",
      "word-break:break-word"
    ].join(";");
    document.body.appendChild(_tipEl);
    return _tipEl;
  }
  function _hideTip() {
    cancelAnimationFrame(_hoverFrame);
    _hoverFrame = 0;
    if (_tipEl && _tipEl.textContent) { _tipEl.style.display = "none"; _tipEl.textContent = ""; }
  }
  function _showTip(txt, ev) {
    var tip = _ensureTip();
    if (tip.textContent !== txt) {
      tip.textContent = txt;
      tip.style.display = "block";
      _tipWidth = tip.offsetWidth;
      _tipHeight = tip.offsetHeight;
    }
    var x = ev.clientX + 12, y = ev.clientY + 12;
    if (x + _tipWidth > window.innerWidth - 6) x = ev.clientX - _tipWidth - 12;
    if (ev.pointerType === "touch" || y + _tipHeight > window.innerHeight - 6) y = ev.clientY - _tipHeight - 20;
    tip.style.transform = "translate(" + Math.max(6, x) + "px," + Math.max(6, y) + "px)";
  }

  var _hoverBound = false;
  function _pickLeaf(ev) {
    var canvas = _container && _container.querySelector("canvas");
    if (!_visible || !canvas || !_currentTree || !_currentTree.deck) return null;
    var r = canvas.getBoundingClientRect();
    var x = ev.clientX - r.left, y = ev.clientY - r.top;
    if (x < 0 || y < 0 || x > r.width || y > r.height) return null;
    var node = null;
    try {
      var picked = _currentTree.deck.pickObject({ x: x, y: y, radius: ev.pointerType === "touch" ? 5 : 0 });
      if (picked && typeof _currentTree.pickNodeFromLayer === "function")
        node = _currentTree.pickNodeFromLayer(picked);
    } catch (e) { return null; }
    return node && node.isLeaf ? node.id || node.label : null;
  }
  function _showLeafTip(key, ev) {
    var row = _metaRowForLeaf(key);
    if (!row || !row.tooltip) { _hideTip(); return; }
    _showTip(row.tooltip, ev);
  }
  function _bindHover(container) {
    if (_hoverBound) return;
    _hoverBound = true;
    _ensureTip();
    container.addEventListener("pointerleave", function (ev) {
      if (ev.pointerType !== "touch") _hideTip();
    });
    container.addEventListener("pointermove", function (ev) {
      if (ev.pointerType === "touch" || ev.buttons) return;
      cancelAnimationFrame(_hoverFrame);
      _hoverFrame = requestAnimationFrame(function () { _showLeafTip(_pickLeaf(ev), ev); });
    });
    container.addEventListener("wheel", _hideTip, { passive: true });
    window.addEventListener("blur", _hideTip);
  }

  var _resizeBound = false;
  function _bindResize(container, mount) {
    if (_resizeBound) return;
    _resizeBound = true;
    var frame = 0;
    function resize() {
      frame = 0;
      var width = container.clientWidth;
      if (!Number.isFinite(width) || width < 32 || !container.clientHeight) {
        // Keep the last good dimensions while the iframe is collapsed.
        _visible = false;
        _hideTip();
        _clearPath();
        _cancelTap();
        return;
      }
      var dpr = window.devicePixelRatio;
      if (!Number.isFinite(dpr) || dpr <= 0) dpr = 1;
      if (_visible && width === _treeWidth && dpr === _pixelRatio) return;
      _visible = true;
      _treeWidth = width;
      _pixelRatio = dpr;
      _hideTip();
      _clearPath();
      // Don't stretch the old highlight while the outer wrapper is changing.
      _overlay.style.width = width + "px";
      _overlay.width = Math.round(width * dpr);
      _overlay.height = Math.round(HEIGHT * dpr);
      if (!_currentTree) mount();
      else {
        _currentTree.setProps({size: {width, height: HEIGHT}});
        _keepTipVisible();
        _currentTree.deck.redraw(true);
      }
    }
    function queueResize() {
      if (!frame) frame = requestAnimationFrame(resize);
    }
    window.addEventListener("resize", queueResize);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(queueResize).observe(container);
    }
    resize();
  }

  var _ddBound    = false;
  var _ddPtrStart = null;
  function _cancelTap() {
    if (!_ddPtrStart) return;
    clearTimeout(_ddPtrStart.hold);
    _ddPtrStart = null;
  }
  function _movedPastTap(ev) {
    var dx = ev.clientX - _ddPtrStart.x;
    var dy = ev.clientY - _ddPtrStart.y;
    return dx * dx + dy * dy > (ev.pointerType === "touch" ? 64 : 16);
  }
  function _bindDrilldown(container) {
    if (_ddBound) return;
    _ddBound = true;
    container.addEventListener("wheel", function () {
      _cancelTap();
    }, { passive: true });
    container.addEventListener("pointermove", function (ev) {
      // Once a gesture becomes a pan, returning to its starting point is still a pan.
      if (_ddPtrStart && _movedPastTap(ev)) {
        _cancelTap();
        _hideTip();
      }
    });
    container.addEventListener("pointerdown", function (ev) {
      _cancelTap();
      _hideTip();
      if (!ev.isPrimary || ev.button !== 0 || !_visible) return;
      _ddPtrStart = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
      if (ev.pointerType === "touch" && _inFamilyMode) {
        // A stationary hold previews the same label available on mouse hover.
        _ddPtrStart.hold = setTimeout(function () {
          _ddPtrStart.preview = true;
          _showLeafTip(_pickLeaf(ev), ev);
        }, 450);
      }
    });
    container.addEventListener("pointercancel", _cancelTap);
    container.addEventListener("pointerleave", _cancelTap);
    window.addEventListener("blur", _cancelTap);
    container.addEventListener("pointerup", function (ev) {
      if (!_ddPtrStart || ev.pointerId !== _ddPtrStart.id) return;
      var tap = !_ddPtrStart.preview && !_movedPastTap(ev);
      _cancelTap();
      if (!tap) return;
      var leaf = _pickLeaf(ev);
      if (!leaf) return;
      if (_inFamilyMode) _enterFamily(leaf);
      else if (ev.pointerType === "touch") _showLeafTip(leaf, ev);
    });
  }

  function _leaf(graph, tip) {
    if (!tip || !graph) return null;
    // Phylocanvas replaces the label with the styled display name. The ID
    // retains the Newick name even when the label includes the English name.
    var key = tip.replace(/ /g, "_");
    return graph.ids?.[key] || graph.ids?.[tip] ||
      graph.leaves.find(node => String(node.id || node.label).replace(/ /g, "_") === key);
  }

  function _clearPath() {
    var ctx = _overlay.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, _overlay.width, _overlay.height);
  }

  // Paint only after deck.gl draws the tree. During wheel zoom Phylocanvas
  // temporarily freezes its label scale, so tree.projectPoint() can differ
  // from the actual WebGL viewport even after pointer events have stopped.
  function _drawPath(tree) {
    if (tree !== _currentTree || !_visible || !_activeTip) return;
    var canvas = tree.deck.canvas;
    var viewport = tree.deck.getViewports?.()[0];
    var graph = tree.getGraphAfterLayout();
    var leaf = _leaf(graph, _activeTip);
    _clearPath();
    if (!leaf || leaf.isHidden) return;
    if (!viewport) {
      // Older versions of deck.gl do not expose the viewport list.
      var scale = 2 ** tree.getView().zoom;
      viewport = {
        width: _treeWidth, height: HEIGHT,
        project: xy => tree.projectPoint(xy, scale)
      };
    }
    var box = canvas.getBoundingClientRect();
    var bounds = _overlay.getBoundingClientRect();
    if (!box.width || !box.height || !bounds.width || !bounds.height ||
        !viewport.width || !viewport.height) return;

    // Map the *rendered* canvas rectangle into the high-DPI overlay, including
    // frames where the iframe width has changed but the GL surface hasn't.
    var ctx = _overlay.getContext("2d");
    var sx = _overlay.width / bounds.width, sy = _overlay.height / bounds.height;
    ctx.setTransform(sx * box.width / viewport.width, 0, 0, sy * box.height / viewport.height,
                     sx * (box.left - bounds.left), sy * (box.top - bounds.top));
    function point(node) { return viewport.project([node.x, node.y, 0]); }
    var root = point(graph.root);
    var end = point(leaf);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(end[0], end[1]);
    for (var n = leaf; n.parent; n = n.parent) {
      var p = point(n.parent);
      if (!_inFamilyMode) {
        ctx.lineTo(p[0], point(n)[1]);
      } else {
        // Use the very same radial junctions and arc centre as the edges.
        var joint = viewport.project([n.cx, n.cy, 0]);
        ctx.lineTo(joint[0], joint[1]);
        var radius = Math.hypot(joint[0] - root[0], joint[1] - root[1]);
        if (radius > 0.01) {
          var start = Math.atan2(joint[1] - root[1], joint[0] - root[0]);
          var finish = Math.atan2(p[1] - root[1], p[0] - root[0]);
          ctx.arc(root[0], root[1], radius, start, finish, Math.sin(finish - start) < 0);
        }
      }
      ctx.lineTo(p[0], p[1]);
    }
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = "#08776f";
    ctx.lineWidth = 4;
    ctx.stroke();
  }

  // A resize can put a selected leaf outside a zoomed view. Move just enough
  // to reveal the leaf without resetting the user's zoom or blocking a pan.
  function _keepTipVisible() {
    if (!_activeTip) return;
    var tree = _currentTree;
    var leaf = _leaf(tree.getGraphAfterLayout(), _activeTip);
    if (!leaf || leaf.isHidden) return;
    var scale = 2 ** tree.getView().zoom;
    var pos = tree.projectPoint([leaf.x, leaf.y], scale);
    var pad = Math.min(24, _treeWidth / 2);
    var dx = Math.max(pad, Math.min(_treeWidth - pad, pos[0])) - pos[0];
    var dy = Math.max(pad, Math.min(HEIGHT - pad, pos[1])) - pos[1];
    if (dx || dy) {
      var centre = tree.props.centre || [0.5, 0.5];
      tree.setProps({centre: [centre[0] + dx / (_treeWidth * scale), centre[1] + dy / (HEIGHT * scale)]});
    }
  }

  function _selectTip(tip) {
    var tree = _currentTree;
    var leaf = _leaf(tree.getGraphAfterLayout(), tip);
    _activeTip = leaf ? tip : "";
    _clearPath();
    // Expand a collapsed ancestor so search results are always reachable.
    if (leaf?.isHidden) {
      var parents = new Set();
      for (var p = leaf.parent; p; p = p.parent) parents.add(p.id);
      tree.setProps({collapsedIds: (tree.props.collapsedIds || []).filter(id => !parents.has(id))});
    }
    var props = {
      selectedIds: leaf ? [leaf.id] : [],
      highlightColour: leaf ? [8, 119, 111, 255] : DEF_HI_COL,
      haloWidth: leaf ? (_inFamilyMode ? 5 : 3) : DEF_HALO_W,
      haloRadius: leaf ? (_inFamilyMode ? 13 : 8) : DEF_HALO_R
    };
    if (!_inFamilyMode && leaf) {
      // Increase only row spacing. Horizontal zoom would lose the labels.
      var graph = tree.getGraphAfterLayout();
      var step = Math.max(1, tree.getDrawingArea().height / graph.root.visibleLeaves);
      var stepZoom = Math.max(0, Math.log2(24 / step));
      tree.setProps({stepZoom, branchZoom: 0, zoom: 0, fixedScale: null, centre: [0.5, 0.5]});
      leaf = _leaf(tree.getGraphAfterLayout(), tip);
      var projected = tree.projectPoint([leaf.x, leaf.y]);
      props.centre = [0.5, 0.5 + (HEIGHT / 2 - projected[1]) / HEIGHT];
    }
    tree.setProps(props);
    _keepTipVisible();
    // A second selection of the same leaf need not trigger a WebGL redraw.
    tree.deck.redraw(true);
  }

  function _bindFamilySearch() {
    const wrap = document.getElementById(CONTAINER_ID + "-fam-search-wrap");
    const input = document.getElementById(CONTAINER_ID + "-fam-search");
    const panel = document.getElementById(CONTAINER_ID + "-fam-suggest");
    const all = document.getElementById(CONTAINER_ID + "-fam-search-all");
    const undo = document.getElementById(CONTAINER_ID + "-fam-search-undo");
    const title = document.getElementById(CONTAINER_ID + "-dd-title");
    const back = document.getElementById(CONTAINER_ID + "-dd-back");
    const familyPlaceholder = input.placeholder;
    const familyTips = new Set(_currentTree.getGraphAfterLayout().leaves.map(leaf => leaf.id));
    const familyLabels = new Map(Object.keys(META).map(id => [familyLabel(id), id]));
    const status = document.createElement("div");
    status.setAttribute("role", "status");
    status.className = "phylo-status";
    _outerWrap.append(status);
    title.setAttribute("aria-live", "polite");

    // Keep the existing search field, help text and keyboard controls in both views.
    const label = wrap.querySelector("label");
    const hint = label.querySelector("span");
    const modes = document.createElement("div");
    modes.className = "phylo-search-modes";
    modes.setAttribute("role", "group");
    modes.setAttribute("aria-label", "Search by");
    const familyButton = document.createElement("button");
    const speciesButton = document.createElement("button");
    familyButton.type = speciesButton.type = "button";
    familyButton.textContent = "Family";
    speciesButton.textContent = "Species";
    modes.append(familyButton, speciesButton);
    label.replaceChildren(hint);
    label.before(modes);
    undo.setAttribute("aria-label", "Undo last selection");

    let species = null, speciesNames, loading = false, bySpecies = false;
    let current = {family: "", label: "", detail: false};
    const history = [];
    function familyLabel(id) {
      return id ? id + " (" + META[id].family_english + ")" : "";
    }
    function displayValue() {
      if (bySpecies) return current.name ? current.label : "";
      return current.name ? familyLabel(current.family) : current.label;
    }

    async function loadSpecies() {
      if (loading || species) return;
      loading = true;
      try {
        const response = await fetch("/assets/data-science/avilist/phylogeny/species_index.json");
        if (!response.ok) throw new Error(response.status);
        const index = await response.json();
        const rows = new Map();
        for (const [family, labels] of Object.entries(index)) {
          for (const label of labels) {
            const split = label.indexOf(" (");
            const name = label.slice(0, split);
            const common = label.slice(split + 2, -1);
            rows.set(common + " (" + name + ")", {family, name});
          }
        }
        species = rows;
        speciesNames = [...rows.keys()].sort((a, b) => a.localeCompare(b));
        if (bySpecies) picker.setSpeciesMode(true, null, speciesNames);
      } catch (error) {
        if (bySpecies) picker.setSpeciesMode(true, null, null, "Couldn’t load species. Select Species to retry.");
      } finally {
        loading = false;
      }
    }
    function setMode(enabled, focus) {
      bySpecies = enabled;
      familyButton.setAttribute("aria-pressed", String(!enabled));
      speciesButton.setAttribute("aria-pressed", String(enabled));
      input.setAttribute("aria-label", enabled ? "Species" : "Family");
      panel.setAttribute("aria-label", enabled ? "Species suggestions" : "Family suggestions");
      input.placeholder = enabled ? "Common or scientific name" : familyPlaceholder;
      picker.setSpeciesMode(enabled, displayValue(), speciesNames, enabled && !species ? "Loading species…" : "");
      if (enabled) loadSpecies();
      if (focus) input.focus({preventScroll: true});
    }
    function changeMode(enabled) {
      _cancelDrilldown();
      setMode(enabled, true);
    }
    familyButton.addEventListener("click", () => changeMode(false));
    speciesButton.addEventListener("click", () => changeMode(true));

    async function apply(next, isUndo = false) {
      _cancelDrilldown();
      picker.close();
      _hideTip();
      _cancelTap();
      status.textContent = "";
      // Don't advance history until the new subtree has arrived. A later
      // search, Undo, or Back supersedes any outstanding request.
      if (next.detail && (_inFamilyMode || next.family !== current.family)) {
        const request = _pendingFamily = new AbortController();
        _outerWrap.setAttribute("aria-busy", "true");
        let payload;
        try {
          const response = await fetch(DD_URL_BASE + encodeURIComponent(next.family) + ".json", {signal: request.signal});
          if (!response.ok) throw new Error(response.status);
          payload = await response.json();
          if (!payload.newick || !payload.meta) throw new Error("Invalid subtree");
        } catch (error) {
          if (!request.signal.aborted) status.textContent = "Couldn’t load this family. Please try again.";
          return;
        } finally {
          if (_pendingFamily === request) {
            _pendingFamily = null;
            _outerWrap.removeAttribute("aria-busy");
          }
        }
        if (request.signal.aborted) return;
        // One source tip contains a quoted author citation instead of the
        // scientific ID. Normalize that label without changing the topology.
        const newick = payload.newick.replace("'Bernieria madagascariensis (Gmelin, 1789)", "Bernieria_madagascariensis");
        if (next.name && familyTips.has(next.family) && !newick.includes(next.name.replace(/ /g, "_"))) {
          next = {...next, detail: false};
        } else {
          _replaceTree(newick, payload.meta, false);
          title.textContent = next.family + " — " + payload.n_species + " species | " + payload.n_genera + " genera";
        }
      }
      // The checklist includes species and even a few entire families that
      // have no matching tip. Never infer a placement from a similar name.
      if (next.detail && next.name && !_leaf(_currentTree.getGraphAfterLayout(), next.name)) {
        if (familyTips.has(next.family)) next = {...next, detail: false};
        else {
          _currentTree.fitInCanvas();
          status.textContent = "No individual branch for this species. Showing other species in " + next.family + ".";
        }
      } else if (next.detail && !next.name && !familyTips.has(next.family)) {
        status.textContent = "No branch in the family tree. Showing species in " + next.family + ".";
      }
      if (!next.detail) {
        if (!_inFamilyMode) _replaceTree(NEWICK, META, true);
        title.textContent = DD_FAM_TITLE;
        if (next.name) status.textContent = "No individual branch for this species. Showing " + familyLabel(next.family) + ".";
      }
      back.hidden = !next.detail;
      if (isUndo) history.pop();
      else if (next.label !== current.label || next.detail !== current.detail) {
        history.push(current);
        if (history.length > 24) history.shift();
      }
      current = next;
      undo.disabled = !history.length;
      setMode(!!next.name, false);
      if (!next.family) _currentTree.fitInCanvas();
      _selectTip(next.detail ? next.name : next.family);
    }
    function familySelection(family, detail = false) {
      return {family, label: family ? familyLabel(family) : "All families",
        detail: detail || (!!family && !familyTips.has(family))};
    }
    _enterFamily = family => apply(familySelection(family, true));
    function select(label) {
      if (!bySpecies) apply(familySelection(familyLabels.get(label) || ""));
      else if (species?.has(label)) apply({...species.get(label), label, detail: true});
    }
    function undoSelection() {
      if (!history.length) return false;
      apply(history[history.length - 1], true);
      return true;
    }
    function returnToFamily(focus) {
      apply(familySelection(familyTips.has(current.family) ? current.family : ""));
      if (focus) {
        input.focus({preventScroll: true});
        picker.close();
      }
    }

    input.addEventListener("input", _cancelDrilldown);
    input.addEventListener("keydown", event => {
      if (event.isComposing) return;
      if (event.key === "Escape" && input.getAttribute("aria-expanded") === "true") {
        event.stopPropagation();
        _cancelDrilldown();
      }
      // A second Enter opens a selected family without a precise canvas click.
      if (event.key === "Enter" && !bySpecies && _inFamilyMode && current.family &&
          input.getAttribute("aria-expanded") === "false" && input.value === displayValue()) {
        event.preventDefault();
        if (!event.repeat) _enterFamily(current.family);
      }
    });
    const picker = bindFamilyPicker(input, panel, [...familyLabels.keys()], select, undoSelection);
    setMode(false, false);
    all.addEventListener("click", () => apply(familySelection("")));
    undo.disabled = true;
    undo.addEventListener("click", undoSelection);
    back.addEventListener("click", ev => returnToFamily(ev.detail === 0));
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.isComposing) return;
      _hideTip();
      if (_pendingFamily) _cancelDrilldown();
      else if (!_inFamilyMode) returnToFamily(true);
    });
  }

  function _makeTree(newick, meta, treeType, showLeafLabels) {
    var ringInner = _metaUsesCompletionRing(meta);
    var props = {
      size:               { width: _treeWidth, height: HEIGHT },
      source:             newick,
      type:               window.phylocanvas.TreeTypes[treeType],
      strokeColour:       STROKE,
      fontColour:         FONT,
      lineWidth:          LINE_W,
      showLabels:         true,
      showLeafLabels:     showLeafLabels,
      alignLabels:        true,
      showInternalLabels: false,
      showBranchLengths:  false,
      interactive:        true,
      styles:             buildStyles(meta),
    };
    if (ringInner) {
      props.showShapeBorders = true;
      props.shapeBorderWidth = 3;
      props.shapeBorderAlpha = 1;
    }
    if (_currentTree) {
      // Reuse the WebGL context and discard state that belongs to the old source.
      _currentTree.setProps({
        ...props, collapsedIds: [], rotatedIds: [], selectedIds: [], rootId: null,
        highlightedId: null, showShapeBorders: ringInner, centre: [0.5, 0.5],
        branchZoom: 0, stepZoom: 0, zoom: 0, fixedScale: null
      });
      return _currentTree;
    }
    var tree = new window.phylocanvas.PhylocanvasGL(_container, props);
    var afterRender = tree.deck.props.onAfterRender;
    tree.deck.setProps({
      onAfterRender: function (info) {
        if (afterRender) afterRender(info);
        _drawPath(tree);
      }
    });
    return tree;
  }

  function _cancelDrilldown() {
    if (!_pendingFamily) return;
    _pendingFamily.abort();
    _pendingFamily = null;
    _outerWrap.removeAttribute("aria-busy");
  }

  function _replaceTree(newick, meta, familyMode) {
    _activeTip = "";
    _clearPath();
    _activeMeta = meta;
    _inFamilyMode = familyMode;
    _currentTree = _makeTree(newick, meta, familyMode ? "Circular" : DD_SP_TYPE, !familyMode || !FAMILY_HOVER);
  }

  function renderTree() {
    try {
      _outerWrap = document.getElementById(CONTAINER_ID);
      _container = document.getElementById(CONTAINER_ID + "-pc");
      _overlay = document.getElementById(CONTAINER_ID + "-path-overlay");
      _overlay.setAttribute("aria-hidden", "true");
      _bindResize(_outerWrap, function () {
        _replaceTree(NEWICK, META, true);
        _bindHover(_container);
        _bindFamilySearch();
        _bindDrilldown(_container);
      });
    } catch (err) {
      console.error("[phylo] Phylocanvas render error:", err);
    }
  }

  function loadAndRender() {
    if (window.phylocanvas && window.phylocanvas.PhylocanvasGL) {
      setTimeout(renderTree, 0);
      return;
    }
    var tag = document.querySelector('script[data-phylocanvas-loader="true"]');
    if (!tag) {
      tag = document.createElement("script");
      tag.src = CDN;
      tag.async = true;
      tag.setAttribute("data-phylocanvas-loader", "true");
      (document.head || document.documentElement).appendChild(tag);
      tag.addEventListener("load", function () { setTimeout(renderTree, 0); }, { once: true });
      tag.addEventListener("error", function () {
        console.error("[phylo] Failed to load Phylocanvas.gl from", CDN);
      });
      return;
    }
    var n = 0;
    var poll = setInterval(function () {
      if (window.phylocanvas && window.phylocanvas.PhylocanvasGL) {
        clearInterval(poll);
        renderTree();
      } else if (++n > 200) {
        clearInterval(poll);
        console.error("[phylo] Timeout waiting for Phylocanvas.gl");
      }
    }, 50);
  }

  Promise.all([
    fetch("/assets/data-science/avilist/phylogeny/family_tree.nwk").then(function(r){return r.text();}),
    fetch("/assets/data-science/avilist/phylogeny/family_meta.json").then(function(r){return r.json();})
  ]).then(function(res){
    NEWICK = res[0];
    META   = res[1];
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", loadAndRender, { once: true });
    } else {
      setTimeout(loadAndRender, 0);
    }
  }).catch(function(err){
    console.error("[phylo] Failed to load tree data:", err);
  });
})();
