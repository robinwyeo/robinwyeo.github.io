// Shared by the map and the evolutionary tree, each in its own iframe.
function bindFamilyPicker(input, panel, labels, onSelect, onUndo) {
  "use strict";
  const all = "All families";
  const families = labels.filter(label => label !== all).sort((a, b) => a.localeCompare(b));
  const familyChoices = [all, ...families].map(label => ({ label, text: label.toLowerCase() }));
  let speciesChoices = null;
  let speciesMode = false;
  let speciesStatus = "";

  // Keep character positions stable for highlighting hyphenated bird names.
  function normalize(text) {
    return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[’‘]/g, "'").replace(/[-_‐‑–]/g, " ");
  }

  function setSpeciesMode(enabled, label, names, status = "") {
    speciesMode = enabled;
    speciesStatus = status;
    if (names && !speciesChoices) {
      speciesChoices = names.map(label => {
        const text = normalize(label);
        return {label, text, latin: text.lastIndexOf(" (") + 2};
      });
    }
    if (label !== null) setValue(label);
    else if (document.activeElement === input) open();
  }
  const tree = !!input.closest(".phylo-family-picker");
  let committed = input.value;
  let visible = [];
  let active = -1;

  function close() {
    panel.style.display = "none";
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    input.removeAttribute("aria-invalid");
    if (input.value !== committed) input.value = committed;
    input.scrollLeft = 0;
    active = -1;
  }

  function setValue(label) {
    committed = label;
    close();
    input.setSelectionRange(0, 0);
  }

  function pageIndex(direction) {
    // Rows may wrap to several lines on narrow screens.
    const edge = direction < 0 ? 0 : visible.length - 1;
    let index = Math.max(0, active);
    const start = panel.children[index].offsetTop;
    const distance = panel.clientHeight;
    while (index !== edge && Math.abs(panel.children[index].offsetTop - start) < distance) index += direction;
    return index;
  }

  function highlight(index) {
    if (!visible.length) return;
    // Measure before updating selection to avoid a forced reflow on every arrow key.
    const top = panel.scrollTop;
    const height = panel.clientHeight;
    index = (index + visible.length) % visible.length;
    const row = panel.children[index];
    const rowTop = row.offsetTop;
    const bottom = rowTop + row.offsetHeight;
    if (active >= 0) panel.children[active].setAttribute("aria-selected", "false");
    active = index;
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    // Keep keyboard navigation inside the suggestions without moving the article.
    if (rowTop < top) panel.scrollTop = rowTop;
    else if (bottom > top + height) panel.scrollTop = bottom - height;
  }

  function open() {
    const value = input.value === committed ? "" : input.value.trim();
    const query = speciesMode ? normalize(value) : value.toLowerCase();
    const choices = speciesMode ? speciesChoices || [] : familyChoices;
    const matches = [];
    if (query) {
      for (const {label, text, latin} of choices) {
        const start = text.indexOf(query);
        if (start < 0) continue;
        // Exact common and scientific names rank above partial matches.
        let rank = start;
        if (speciesMode) {
          const exact = (start === 0 && query.length === latin - 2) ||
            (start === latin && start + query.length === text.length - 1);
          rank = exact ? -1 : start === 0 || start === latin ? 0 : start;
        }
        matches.push({label, start, rank});
      }
      matches.sort((a, b) => a.rank - b.rank);
    }
    visible = query ? matches.slice(0, 80) : choices.slice(0, 23);
    active = -1;
    const rows = document.createDocumentFragment();
    input.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-invalid", String(!visible.length && !speciesStatus));

    visible.forEach(({label, start}, index) => {
      const row = document.createElement("div");
      row.id = panel.id + "-" + index;
      row.dataset.index = index;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", "false");
      row.className = tree ? "phylo-suggest-row" : "geo-suggest-row";
      if (query) {
        const mark = document.createElement("mark");
        mark.textContent = label.slice(start, start + query.length);
        row.append(label.slice(0, start), mark, label.slice(start + query.length));
      } else {
        row.textContent = label;
      }
      rows.append(row);
    });

    const more = (query ? matches : choices).length - visible.length;
    if (more || !visible.length) {
      const footer = document.createElement("div");
      footer.setAttribute("role", "status");
      const noun = speciesMode ? "species" : "families";
      footer.textContent = speciesStatus || (!visible.length ? "No matching " + noun : query
        ? "…" + more + " more matches — refine your search"
        : "…and " + more + " more " + noun + " — keep typing to search");
      rows.append(footer);
    }
    panel.replaceChildren(rows);
    panel.style.display = "block";
    input.setAttribute("aria-expanded", String(panel.style.display === "block"));
    panel.scrollTop = 0;
  }

  panel.addEventListener("mousedown", event => event.preventDefault());
  panel.addEventListener("click", event => {
    const row = event.target.closest('[role="option"]');
    if (row && panel.contains(row)) onSelect(visible[row.dataset.index].label);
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
    if (!event.isComposing && committed && input.value === committed &&
        (event.inputType.startsWith("insert") || event.inputType === "deleteContentBackward")) input.select();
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
    } else if (key === "Escape" || (key === "ArrowUp" && event.altKey)) {
      event.preventDefault();
      close();
    } else if ((key === "ArrowDown" || key === "ArrowUp") && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      event.preventDefault();
      if (panel.style.display !== "block") open();
      highlight(key === "ArrowDown" ? active + 1 : active < 0 ? -1 : active - 1);
    } else if ((key === "PageUp" || key === "PageDown") && panel.style.display === "block" && visible.length) {
      event.preventDefault();
      highlight(pageIndex(key === "PageUp" ? -1 : 1));
    } else if (key === "Enter" && !event.repeat && panel.style.display === "block" && visible.length) {
      event.preventDefault();
      const first = input.value === committed && committed ? committed : visible[0].label;
      onSelect(active < 0 ? first : visible[active].label);
    }
  });

  return { close, setValue, setSpeciesMode };
}
