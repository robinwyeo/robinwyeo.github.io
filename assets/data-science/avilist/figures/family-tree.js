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
  var DRILLDOWN    = true;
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
  var _pathPoints   = [];
  var _pathDirty    = false;
  var _pathFrame    = 0;
  var _redrawUntil  = 0;
  var _pendingFamily = null;
  var _treeWidth = 0, _pixelRatio = 1;
  var _visible = false;

  var _lastAppliedFamilyTip = "";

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
    return node && node.isLeaf ? node.label || node.id : null;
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
        _cancelDrilldown();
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
      if (!_currentTree) mount();
      else _currentTree.setProps({ size: { width: width, height: HEIGHT } });
      if (DRILLDOWN) {
        _resizePathOverlay();
        _schedulePathRedraw(true);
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
      _schedulePathRedraw();
    }, { passive: true });
    container.addEventListener("pointermove", function (ev) {
      // Once a gesture becomes a pan, returning to its starting point is still a pan.
      if (_ddPtrStart && _movedPastTap(ev)) {
        _cancelTap();
        _hideTip();
      }
      if (ev.buttons || ev.pointerType === "touch") _schedulePathRedraw();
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
      _schedulePathRedraw(true);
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

  var _famSearchBound = false;
  var _picker = null;
  function _sizeTargetEl() {
    return (DRILLDOWN && _outerWrap) ? _outerWrap : _container;
  }
  function _pathOverlay() {
    return document.getElementById(CONTAINER_ID + "-path-overlay");
  }
  // Track pans, zooms and their easing without continually polling an idle chart.
  function _schedulePathRedraw(layoutChanged) {
    if (!_visible || !_inFamilyMode || !_lastAppliedFamilyTip) return;
    if (layoutChanged === true) _pathDirty = true;
    _redrawUntil = performance.now() + 350;
    if (_pathFrame) return;
    _pathFrame = requestAnimationFrame(function draw(now) {
      if (!_visible) { _pathFrame = 0; return; }
      if (_pathDirty) {
        // Resizing or expanding a clade can replace the layout's node objects.
        var leaf = _findLeafNodeForTip(_lastAppliedFamilyTip);
        _pathPoints = leaf ? _worldPathAlongBranches(_chainRootToLeaf(leaf)) : [];
        _pathDirty = false;
        if (!_pathPoints.length) _clearPathOverlay();
      }
      _drawPathOverlay();
      _pathFrame = now < _redrawUntil ? requestAnimationFrame(draw) : 0;
    });
  }
  function _clearPathOverlay() {
    var c = _pathOverlay();
    if (!c) return;
    var ctx = c.getContext("2d");
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
    }
  }
  function _resizePathOverlay() {
    var c = _pathOverlay();
    if (!c || !_visible) return;
    var w = Math.max(1, Math.round(_treeWidth * _pixelRatio));
    var h = Math.max(1, Math.round(HEIGHT * _pixelRatio));
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
  }
  function _projectPhyloXY(tree, x, y) {
    if (!tree || typeof tree.projectPoint !== "function") return null;
    try {
      var p = tree.projectPoint([x, y]);
      return (p && p.length >= 2) ? [p[0], p[1]] : null;
    } catch (e2) { return null; }
  }
  function _shortAngleDelta(a0, a1) {
    var d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  }
  function _dedupePts2D(pts, eps) {
    eps = eps || 0.45;
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var q = pts[i];
      if (!q) continue;
      if (!out.length) { out.push(q); continue; }
      var p = out[out.length - 1];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) > eps) out.push(q);
    }
    return out;
  }

  function _treeTypeIs(name) {
    var TT = window.phylocanvas && window.phylocanvas.TreeTypes;
    var tt = null;
    try {
      if (_currentTree && _currentTree.props && _currentTree.props.type != null)
        tt = _currentTree.props.type;
      else if (_currentTree && _currentTree.getTreeType)
        tt = _currentTree.getTreeType();
    } catch (e0) {}
    if (tt == null) return false;
    if (TT) {
      if (name === "Circular"   && tt === TT.Circular) return true;
      if (name === "Rectangular" && tt === TT.Rectangular) return true;
      if (name === "Hierarchical" && tt === TT.Hierarchical) return true;
      if (name === "Radial"     && tt === TT.Radial) return true;
      if (name === "Diagonal"   && tt === TT.Diagonal) return true;
    }
    var codes = { Circular: "cr", Rectangular: "rc", Hierarchical: "hr", Radial: "rd", Diagonal: "dg" };
    return tt === codes[name];
  }
  function _nodeAngleRad(n, rx, ry) {
    if (!n) return null;
    if (n.angle != null && isFinite(n.angle)) return n.angle;
    if (rx == null || ry == null) return null;
    return Math.atan2(n.y - ry, n.x - rx);
  }

  function _circInnerJunction(n, p, rx, ry) {
    var ix = n.cx, iy = n.cy;
    if (ix != null && iy != null && isFinite(ix) && isFinite(iy)) {
      if (Math.hypot(ix - rx, iy - ry) > 1e-4) return [ix, iy];
    }
    var na = _nodeAngleRad(n, rx, ry);
    if (!p || na == null) return null;
    var pr = Math.hypot(p.x - rx, p.y - ry);
    if (pr < 1e-4) return [rx, ry];
    return [rx + pr * Math.cos(na), ry + pr * Math.sin(na)];
  }

  function _worldPathAlongBranches(chain) {
    if (!chain || chain.length < 2)
      return chain && chain.length ? [[chain[0].x, chain[0].y]] : [];
    var g = null;
    try {
      if (_currentTree && _currentTree.getGraphAfterLayout)
        g = _currentTree.getGraphAfterLayout();
    } catch (e1) { g = null; }
    var root = g && g.root;
    var rx = root ? root.x : 0, ry = root ? root.y : 0;

    if (_treeTypeIs("Rectangular")) {
      var pr = [];
      for (var ir = 1; ir < chain.length; ir++) {
        var pa = chain[ir - 1], ch = chain[ir];
        if (!pr.length) pr.push([pa.x, pa.y]);
        pr.push([pa.x, ch.y]);
        pr.push([ch.x, ch.y]);
      }
      return _dedupePts2D(pr, 0.35);
    }

    if (_treeTypeIs("Hierarchical")) {
      var ph = [];
      for (var ih = 1; ih < chain.length; ih++) {
        var pap = chain[ih - 1], chh = chain[ih];
        if (!ph.length) ph.push([pap.x, pap.y]);
        ph.push([chh.x, pap.y]);
        ph.push([chh.x, chh.y]);
      }
      return _dedupePts2D(ph, 0.35);
    }

    if (_treeTypeIs("Circular") && root) {
      var leaf = chain[chain.length - 1];
      var acc = [];
      var n = leaf;
      while (n.parent) {
        var p = n.parent;
        acc.push([n.x, n.y]);
        var ij = _circInnerJunction(n, p, rx, ry);
        if (!ij) { n = p; continue; }
        var ix = ij[0], iy = ij[1];
        var innerR = Math.hypot(ix - rx, iy - ry);
        if (innerR > 1e-4) {
          acc.push([ix, iy]);
          var prx = p.x - rx, pry = p.y - ry;
          var a0 = Math.atan2(iy - ry, ix - rx);
          var pa = _nodeAngleRad(p, rx, ry);
          var a1 = (Math.abs(prx) + Math.abs(pry) < 1e-4)
            ? a0
            : (pa != null ? pa : Math.atan2(pry, prx));
          var d = _shortAngleDelta(a0, a1);
          if (Math.abs(d) > 2e-3) {
            var segs = Math.max(10, Math.min(96, Math.ceil(Math.abs(d) / (Math.PI / 32))));
            for (var s = 1; s <= segs; s++) {
              var t = s / segs;
              var a = a0 + d * t;
              acc.push([rx + innerR * Math.cos(a), ry + innerR * Math.sin(a)]);
            }
          }
        }
        n = p;
      }
      acc.reverse();
      return _dedupePts2D(acc, 0.12);
    }

    if (_treeTypeIs("Radial") || _treeTypeIs("Diagonal")) {
      var pr2 = [];
      for (var ir2 = 0; ir2 < chain.length; ir2++) {
        var nd = chain[ir2];
        pr2.push([nd.x, nd.y]);
      }
      return _dedupePts2D(pr2, 0.2);
    }

    return _dedupePts2D(
      chain.map(function (n) { return [n.x, n.y]; }),
      0.2
    );
  }
  function _drawPathOverlay() {
    var c = _pathOverlay();
    if (!c || !_currentTree || !_pathPoints.length) return;
    var ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(c.width / _treeWidth, 0, 0, c.height / HEIGHT, 0, 0);
    ctx.clearRect(0, 0, _treeWidth, HEIGHT);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    var wPts = _pathPoints;
    ctx.beginPath();
    var first = true;
    for (var i = 0; i < wPts.length; i++) {
      var ppt = _projectPhyloXY(_currentTree, wPts[i][0], wPts[i][1]);
      if (!ppt) continue;
      if (first) { ctx.moveTo(ppt[0], ppt[1]); first = false; }
      else ctx.lineTo(ppt[0], ppt[1]);
    }
    if (!first) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = "#08776f";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }
  function _clearFamilyPathHighlight() {
    cancelAnimationFrame(_pathFrame);
    _pathFrame = 0;
    _pathPoints = [];
    _pathDirty = false;
    _clearPathOverlay();
  }
  function _findLeafNodeForTip(tip) {
    if (!_currentTree || !tip) return null;

    var g = null;
    try {
      if (typeof _currentTree.getGraphAfterLayout === "function")
        g = _currentTree.getGraphAfterLayout();
    } catch (e1) { g = null; }
    if (!g || !g.leaves) return null;
    var want = String(tip).trim();
    var wantLo = want.toLowerCase();
    var wantUs = want.replace(/ /g, "_");
    var wantUsLo = wantUs.toLowerCase();
    for (var i = 0; i < g.leaves.length; i++) {
      var L = g.leaves[i];
      if (!L) continue;
      var lab = L.label != null ? String(L.label) : "";
      var labUs = lab.replace(/ /g, "_");
      if (lab === want || labUs === wantUs) return L;
      if (lab.toLowerCase() === wantLo || labUs.toLowerCase() === wantUsLo) return L;
    }
    return null;
  }
  function _chainRootToLeaf(leaf) {
    var ch = [];
    for (var n = leaf; n; n = n.parent) ch.push(n);
    ch.reverse();
    return ch;
  }
  function _applyFamilyTip(tip) {
    if (!DRILLDOWN || !_inFamilyMode) return;
    _cancelDrilldown();
    _clearFamilyPathHighlight();
    _lastAppliedFamilyTip = tip || "";
    var leaf = _findLeafNodeForTip(tip);
    try {
      _currentTree.setProps({
        selectedIds: leaf ? [leaf.id] : [],
        highlightColour: leaf ? [8, 119, 111, 255] : DEF_HI_COL,
        haloWidth: leaf ? 6 : DEF_HALO_W,
        haloRadius: leaf ? 16 : DEF_HALO_R,
      });
    } catch (e) {}
    _schedulePathRedraw(true);
  }
  function _bindFamilySearch() {
    if (!DRILLDOWN || _famSearchBound) return;
    _famSearchBound = true;
    var ALL_KEY = "All families";
    var input = document.getElementById(CONTAINER_ID + "-fam-search");
    var panel = document.getElementById(CONTAINER_ID + "-fam-suggest");
    if (!input || !panel) return;
    var btnAll = document.getElementById(CONTAINER_ID + "-fam-search-all");
    var btnUndo = document.getElementById(CONTAINER_ID + "-fam-search-undo");

    var payload = Object.create(null);
    payload[ALL_KEY] = "";
    Object.keys(META).sort().forEach(function (tip) {
      payload[tip + " (" + META[tip].family_english + ")"] = tip;
    });
    // Keep only confirmed labels in the history, never partial searches.
    var _famNavHistory = [];
    var committedLabel = "";
    function commit(lbl) {
      committedLabel = lbl;
      _picker.setValue(lbl);
      _applyFamilyTip(payload[lbl] || "");
      if (btnUndo) btnUndo.disabled = !_famNavHistory.length;
    }
    function selectAndApply(lbl) {
      if (committedLabel !== lbl) {
        _famNavHistory.push(committedLabel);
        if (_famNavHistory.length > 24) _famNavHistory.shift();
      }
      commit(lbl);
    }
    function undoFamilySearchSelection() {
      if (!_famNavHistory.length) return false;
      commit(_famNavHistory.pop());
      return true;
    }
    input.addEventListener("input", _cancelDrilldown);
    input.addEventListener("keydown", function (ev) {
      // A second Enter opens the selected family without a precise canvas click.
      if (ev.key === "Enter" && !ev.isComposing && input.getAttribute("aria-expanded") === "false" &&
          _lastAppliedFamilyTip && input.value === committedLabel) {
        ev.preventDefault();
        if (!ev.repeat) _enterFamily(_lastAppliedFamilyTip, true);
      }
    });
    _picker = bindFamilyPicker(input, panel, Object.keys(payload), selectAndApply, undoFamilySearchSelection);
    if (btnAll) btnAll.addEventListener("click", function () { selectAndApply(ALL_KEY); });
    if (btnUndo) {
      btnUndo.disabled = true;
      btnUndo.addEventListener("click", undoFamilySearchSelection);
    }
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
    return new window.phylocanvas.PhylocanvasGL(_container, props);
  }

  function _cancelDrilldown() {
    if (!_pendingFamily) return;
    _pendingFamily.abort();
    _pendingFamily = null;
    _outerWrap.removeAttribute("aria-busy");
  }

  async function _enterFamily(family, fromKeyboard) {
    // Leave the current tree and its controls usable until the requested data arrives.
    _cancelDrilldown();
    var request = _pendingFamily = new AbortController();
    _outerWrap.setAttribute("aria-busy", "true");
    var payload;
    try {
      var response = await fetch(DD_URL_BASE + encodeURIComponent(family) + ".json", { signal: request.signal });
      if (!response.ok) throw new Error(response.status);
      payload = await response.json();
      if (request.signal.aborted || !payload || !payload.newick) return;
    } catch (error) {
      if (!request.signal.aborted) console.error("[phylo] Failed to load", family, error);
      return;
    } finally {
      if (_pendingFamily === request) {
        _pendingFamily = null;
        _outerWrap.removeAttribute("aria-busy");
      }
    }
    _clearFamilyPathHighlight();
    _cancelTap();
    try { _currentTree.destroy(); } catch (e) {}
    _activeMeta = payload.meta || {};
    _currentTree = _makeTree(payload.newick, _activeMeta, DD_SP_TYPE, true);
    _inFamilyMode = false;
    document.getElementById(CONTAINER_ID + "-fam-search-wrap").style.display = "none";
    var titleEl = document.getElementById(CONTAINER_ID + "-dd-title");
    var nSp = payload.n_species || 0, nGe = payload.n_genera || 0;
    titleEl.textContent = family + " — " + nSp + " species | " + nGe + " genera";
    var backEl = document.getElementById(CONTAINER_ID + "-dd-back");
    backEl.hidden = false;
    if (fromKeyboard) backEl.focus({ preventScroll: true });
    _hideTip();
    _resizePathOverlay();
  }

  function _enterFamilyTree(fromKeyboard) {
    _cancelTap();
    try { _currentTree.destroy(); } catch (e) {}
    _activeMeta  = META;
    _currentTree = _makeTree(NEWICK, META, "Circular", !FAMILY_HOVER);
    _inFamilyMode = true;
    var titleEl = document.getElementById(CONTAINER_ID + "-dd-title");
    if (titleEl) titleEl.textContent = DD_FAM_TITLE;
    var backEl = document.getElementById(CONTAINER_ID + "-dd-back");
    if (backEl) backEl.hidden = true;
    _hideTip();
    var fw1 = document.getElementById(CONTAINER_ID + "-fam-search-wrap");
    if (fw1) fw1.style.display = "";
    _resizePathOverlay();
    _applyFamilyTip(_lastAppliedFamilyTip);
    if (fromKeyboard && _picker) {
      document.getElementById(CONTAINER_ID + "-fam-search").focus({ preventScroll: true });
      _picker.close();
    }
  }

  function renderTree() {
    try {
      if (DRILLDOWN) {
        _outerWrap = document.getElementById(CONTAINER_ID);
        _container = document.getElementById(CONTAINER_ID + "-pc");
        if (!_outerWrap || !_container) {
          console.error("[phylo] Missing drilldown tree mount:", CONTAINER_ID);
          return;
        }
      } else {
        _outerWrap = null;
        _container = document.getElementById(CONTAINER_ID);
        if (!_container) {
          console.error("[phylo] Missing container:", CONTAINER_ID);
          return;
        }
      }

      if (!window.phylocanvas || !window.phylocanvas.PhylocanvasGL) {
        console.error("[phylo] Phylocanvas.gl not loaded");
        return;
      }

      _bindResize(_sizeTargetEl(), function () {
        _activeMeta  = META;
        _currentTree = _makeTree(NEWICK, META, "Circular", !FAMILY_HOVER);
        _inFamilyMode = true;
        if (FAMILY_HOVER || DRILLDOWN) _bindHover(_container);
        if (DRILLDOWN) {
          _bindFamilySearch();
          _bindDrilldown(_container);
          document.getElementById(CONTAINER_ID + "-dd-title").setAttribute("aria-live", "polite");
          var backEl = document.getElementById(CONTAINER_ID + "-dd-back");
          if (backEl) {
            backEl.addEventListener("click", function (ev) { _enterFamilyTree(ev.detail === 0); });
          }
          document.addEventListener("keydown", function (ev) {
            if (ev.key !== "Escape" || ev.isComposing) return;
            _hideTip();
            _cancelDrilldown();
            if (!_inFamilyMode) _enterFamilyTree(true);
          });
        }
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
