// Shared by the map and the evolutionary tree, each in its own iframe.
function bindFamilyPicker(input, panel, labels, onSelect, onUndo) {
  "use strict";
  const all = "All families";
  const families = labels.filter(label => label !== all).sort((a, b) => a.localeCompare(b));
  const tree = !!input.closest(".phylo-family-picker");
  let committed = input.value;
  let visible = [];
  let active = -1;

  function close() {
    panel.style.display = "none";
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-invalid");
    input.value = committed;
    active = -1;
  }

  function setValue(label) {
    committed = label;
    close();
    input.setSelectionRange(0, 0);
    input.scrollLeft = 0;
  }

  function highlight(index) {
    if (!visible.length) return;
    if (active >= 0) panel.children[active].setAttribute("aria-selected", "false");
    active = (index + visible.length) % visible.length;
    const row = panel.children[active];
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    // Keep keyboard navigation inside the suggestions without moving the article.
    if (row.offsetTop < panel.scrollTop) panel.scrollTop = row.offsetTop;
    const bottom = row.offsetTop + row.offsetHeight;
    if (bottom > panel.scrollTop + panel.clientHeight) panel.scrollTop = bottom - panel.clientHeight;
  }

  function open() {
    const query = input.value === committed ? "" : input.value.trim().toLowerCase();
    const pos = label => label.toLowerCase().indexOf(query);
    const matches = [all, ...families].filter(label => pos(label) !== -1);
    if (query) matches.sort((a, b) => pos(a) - pos(b));
    visible = matches.slice(0, query ? 80 : 23);
    active = -1;
    panel.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-invalid", String(!visible.length));

    visible.forEach((label, index) => {
      const row = document.createElement("div");
      row.id = panel.id + "-" + index;
      row.dataset.index = index;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      row.className = tree ? "phylo-suggest-row" : "geo-suggest-row";
      if (query) {
        const start = pos(label);
        const mark = document.createElement("mark");
        mark.textContent = label.slice(start, start + query.length);
        row.append(label.slice(0, start), mark, label.slice(start + query.length));
      } else {
        row.textContent = label;
      }
      panel.append(row);
    });

    const more = matches.length - visible.length;
    if (more || (!visible.length && !tree)) {
      const footer = document.createElement("div");
      footer.setAttribute("role", "status");
      footer.textContent = !visible.length ? "No matching families" : query
        ? "…" + more + " more matches — refine your search"
        : "…and " + more + " more families — keep typing to search";
      panel.append(footer);
    }
    panel.style.display = visible.length || !tree ? "block" : "none";
    input.setAttribute("aria-expanded", String(panel.style.display === "block"));
    panel.scrollTop = 0;
  }

  panel.addEventListener("mousedown", event => event.preventDefault());
  panel.addEventListener("click", event => {
    const row = event.target.closest('[role="option"]');
    if (row) onSelect(visible[row.dataset.index]);
  });
  input.addEventListener("focus", () => {
    open();
    if (committed) input.select();
  });
  input.addEventListener("click", () => {
    if (panel.style.display !== "block") open();
    if (input.value && input.value === committed) input.select();
  });
  // Typing immediately after Enter starts a fresh search.
  input.addEventListener("beforeinput", event => {
    if (committed && input.value === committed && event.inputType.startsWith("insert")) input.select();
  });
  input.addEventListener("input", open);
  input.addEventListener("blur", close);
  input.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing) return;
    const key = event.key;
    if (onUndo && !event.repeat && !event.shiftKey &&
        ((key === "Backspace" && !input.value) ||
         ((event.metaKey || event.ctrlKey) && key.toLowerCase() === "z" && input.value === committed))) {
      if (onUndo()) event.preventDefault();
    } else if (key === "Escape") {
      event.preventDefault();
      close();
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (panel.style.display !== "block") open();
      highlight(key === "ArrowDown" ? active + 1 : active < 0 ? -1 : active - 1);
    } else if (key === "Enter" && !event.repeat && panel.style.display === "block" && visible.length) {
      event.preventDefault();
      const first = input.value === committed && committed ? committed : visible[0];
      onSelect(active < 0 ? first : visible[active]);
    }
  });

  return { close, setValue };
}
