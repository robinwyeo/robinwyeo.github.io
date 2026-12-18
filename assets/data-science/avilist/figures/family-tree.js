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
  var _pathNodes    = [];
  var _pathFrame    = 0;
  var _redrawUntil  = 0;
  var _pendingFamily = null;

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
  var _hoverFrame = 0;
  function _ensureTip() {
    if (_tipEl) return _tipEl;
    _tipEl = document.createElement("div");
    _tipEl.setAttribute("data-phylo-tip", "1");
    _tipEl.style.cssText = [
      "position:fixed","z-index:99999","pointer-events:none","display:none",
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
    if (_tipEl) { _tipEl.style.display = "none"; _tipEl.textContent = ""; }
  }
  function _showTip(txt, ev) {
    var tip = _ensureTip();
    if (tip.textContent !== txt) tip.textContent = txt;
    tip.style.display = "block";
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var x = ev.clientX + 12, y = ev.clientY + 12;
    if (x + w > window.innerWidth - 6) x = ev.clientX - w - 12;
    if (ev.pointerType === "touch" || y + h > window.innerHeight - 6) y = ev.clientY - h - 20;
    tip.style.left = Math.max(6, x) + "px";
    tip.style.top = Math.max(6, y) + "px";
  }

  var _hoverBound = false;
  function _pickLeaf(ev) {
    var canvas = _container && _container.querySelector("canvas");
    if (!canvas || !_currentTree || !_currentTree.deck) return null;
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
  function _onResize() {
    if (!_currentTree) return;
    _hideTip();
    var el = _sizeTargetEl();
    if (!el) return;
    _currentTree.setProps({ size: { width: containerWidth(el), height: HEIGHT } });
    if (DRILLDOWN) {
      _resizePathOverlay();
      _schedulePathRedraw();
    }
  }
  function _bindResize(container) {
    if (_resizeBound) return;
    _resizeBound = true;
    window.addEventListener("resize", _onResize);
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(_onResize).observe(container);
    }
  }

  var _ddBound    = false;
  var _ddPtrStart = null;
  function _bindDrilldown(container) {
    if (_ddBound) return;
    _ddBound = true;
    container.addEventListener("wheel", _schedulePathRedraw, { passive: true });
    container.addEventListener("pointermove", function (ev) {
      if (ev.buttons || ev.pointerType === "touch") _schedulePathRedraw();
    });
    container.addEventListener("pointerdown", function (ev) {
      _ddPtrStart = ev.isPrimary && ev.button === 0 ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY } : null;
      _hideTip();
    });
    container.addEventListener("pointercancel", function () { _ddPtrStart = null; });
    container.addEventListener("pointerup", function (ev) {
      _schedulePathRedraw();
      if (!_ddPtrStart || ev.pointerId !== _ddPtrStart.id) return;
      var dx = ev.clientX - _ddPtrStart.x;
      var dy = ev.clientY - _ddPtrStart.y;
      _ddPtrStart = null;
      if (dx * dx + dy * dy > 64) return;
      var leaf = _pickLeaf(ev);
      if (!leaf) return;
      if (_inFamilyMode) _enterFamily(leaf);
      else if (ev.pointerType === "touch") _showLeafTip(leaf, ev);
    });
  }

  var _famSearchBound = false;
  function _sizeTargetEl() {
    return (DRILLDOWN && _outerWrap) ? _outerWrap : _container;
  }
  function _pathOverlay() {
    return document.getElementById(CONTAINER_ID + "-path-overlay");
  }
  // Track pans, zooms and their easing without continually polling an idle chart.
  function _schedulePathRedraw() {
    if (!_pathNodes.length) return;
    _redrawUntil = performance.now() + 350;
    if (_pathFrame) return;
    _pathFrame = requestAnimationFrame(function draw(now) {
      _drawPathOverlay();
      _pathFrame = now < _redrawUntil ? requestAnimationFrame(draw) : 0;
    });
  }
  function _clearPathOverlay() {
    var c = _pathOverlay();
    if (!c) return;
    var ctx = c.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, c.width, c.height);
  }
  function _resizePathOverlay() {
    var c = _pathOverlay();
    if (!c || !_outerWrap) return;
    var r = _outerWrap.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    var w = Math.max(1, Math.floor(r.width * dpr));
    var h = Math.max(1, Math.floor(r.height * dpr));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    c.style.width = "100%";
    c.style.height = "100%";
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
    if (!c || !_currentTree || !_pathNodes.length) return;
    var ctx = c.getContext("2d");
    if (!ctx) return;
    var dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, c.width / dpr, c.height / dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    var wPts = _worldPathAlongBranches(_pathNodes);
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
    _pathNodes = [];
    _clearPathOverlay();
    if (_currentTree && typeof _currentTree.setProps === "function") {
      try {
        _currentTree.setProps({
          selectedIds: [],
          highlightColour: DEF_HI_COL,
          haloWidth: DEF_HALO_W,
          haloRadius: DEF_HALO_R,
        });
      } catch (e) {}
    }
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
    if (!tip) {
      _lastAppliedFamilyTip = "";
      return;
    }
    if (!_currentTree) {
      _lastAppliedFamilyTip = "";
      return;
    }
    var leaf = _findLeafNodeForTip(tip);
    if (!leaf) {
      _lastAppliedFamilyTip = "";
      return;
    }
    _pathNodes = _chainRootToLeaf(leaf);
    _resizePathOverlay();
    _drawPathOverlay();
    try {
      _currentTree.setProps({
        selectedIds: [leaf.id],
        highlightColour: [8, 119, 111, 255],
        haloWidth: 6,
        haloRadius: 16,
      });
    } catch (e) {}
    _lastAppliedFamilyTip = String(tip).trim();
    _schedulePathRedraw();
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
      picker.setValue(lbl);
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
    var picker = bindFamilyPicker(input, panel, Object.keys(payload), selectAndApply, undoFamilySearchSelection);
    if (btnAll) btnAll.addEventListener("click", function () { selectAndApply(ALL_KEY); });
    if (btnUndo) {
      btnUndo.disabled = true;
      btnUndo.addEventListener("click", undoFamilySearchSelection);
    }
  }

  function containerWidth(el) {
    var w = el.clientWidth || el.offsetWidth || 0;
    if (w < 32) w = el.getBoundingClientRect().width || 0;
    if (w < 32) w = window.innerWidth || 0;

    return Math.max(w, 280);
  }

  function whenSized(el, cb, tries) {
    tries = tries || 0;
    var w = el.clientWidth || el.offsetWidth || 0;

    if (w < 32) {
      var iw = window.innerWidth || 0;
      if (iw >= 32) w = Math.min(Math.max(400, iw - 24), 920);
    }
    if (w >= 32) { cb(w); return; }
    if (tries > 60) { cb(containerWidth(el)); return; }
    requestAnimationFrame(function () { whenSized(el, cb, tries + 1); });
  }

  function _makeTree(newick, meta, treeType, showLeafLabels) {
    var ringInner = _metaUsesCompletionRing(meta);
    var props = {
      size:               { width: containerWidth(_sizeTargetEl()), height: HEIGHT },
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
    if (fromKeyboard) document.getElementById(CONTAINER_ID + "-fam-search").focus({ preventScroll: true });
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

      whenSized(_sizeTargetEl(), function () {
        _activeMeta  = META;
        _currentTree = _makeTree(NEWICK, META, "Circular", !FAMILY_HOVER);
        _inFamilyMode = true;
        _bindResize(_sizeTargetEl());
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
          _resizePathOverlay();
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
