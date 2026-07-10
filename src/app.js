// ===========================================================================
// app.js  —  all UI logic for the Kanban board.
//
// Mental model:
//   * `state` is the single source of truth (a plain JS object) — the whole
//     persisted app: the theme, every board, and which board is active.
//   * `board` is a convenience pointer to the ACTIVE board inside `state`. All
//     the column/card code works against `board.columns`, so switching boards
//     is just repointing `board` and re-rendering.
//   * We RENDER the DOM from `state`/`board`. We never read state back out of
//     the DOM. Any change mutates the model, then calls render() + scheduleSave().
//
// This "state -> render" pattern is what keeps a vanilla-JS app understandable:
// there is exactly one place the data lives, and the screen is always a
// picture of it.
//
// Data shape (also created by src-tauri/src/storage.rs default_board):
//   state = {
//     version: 2,
//     theme: "dark" | "light",       // app-wide, not per board
//     activeBoardId: "board-...",
//     boards: [
//       { id, name, columns: [
//         { id, title, cards: [
//           { id, title, notes, date, severity, subtasks: [ {id, text, done} ] }
//         ] }
//       ] }
//     ]
//   }
//
// v1 note: older saves were a single board ({ version:1, theme, columns }).
// migrate() below transparently upgrades them to the multi-board shape.
// ===========================================================================

// ---------------------------------------------------------------------------
// STORAGE ADAPTER
// In the packaged desktop app, window.__TAURI__ exists and we persist through
// the Rust backend (which writes board.json). When you open index.html in a
// plain browser for quick UI testing, Tauri is absent, so we fall back to
// localStorage. Same interface either way: storage.load() / storage.save().
// ---------------------------------------------------------------------------
const hasTauri = typeof window.__TAURI__ !== "undefined";
const invoke = hasTauri ? window.__TAURI__.core.invoke : null;

const storage = {
  async load() {
    if (hasTauri) return await invoke("load_board");
    const raw = localStorage.getItem("kanban-board");
    return raw ? JSON.parse(raw) : null; // null => caller uses default
  },
  async save(board) {
    if (hasTauri) return await invoke("save_board", { board });
    localStorage.setItem("kanban-board", JSON.stringify(board));
  },
};

// The three starter columns every fresh board begins with.
function starterColumns() {
  return [
    { id: uid("col"), title: "To Do", cards: [] },
    { id: uid("col"), title: "In Progress", cards: [] },
    { id: uid("col"), title: "Done", cards: [] },
  ];
}

// A blank named board.
function newBoard(name) {
  return { id: uid("board"), name: name || "Untitled board", columns: starterColumns() };
}

// A local default, used only in the browser-testing fallback (the desktop app
// gets its default from Rust). Keep in sync with storage.rs::default_board.
function defaultState() {
  const first = {
    id: "board-default",
    name: "My Board",
    columns: [
      { id: "col-todo", title: "To Do", cards: [] },
      { id: "col-inprogress", title: "In Progress", cards: [] },
      { id: "col-done", title: "Done", cards: [] },
    ],
  };
  return { version: 2, theme: "dark", activeBoardId: first.id, boards: [first] };
}

// Bring any older/partial saved shape up to the current multi-board model, so
// existing users keep their data. Pure function: takes loaded JSON, returns a
// valid v2 state.
function migrate(loaded) {
  if (!loaded || typeof loaded !== "object") return defaultState();

  // v1: a single board lived at the top level ({ version:1, theme, columns }).
  // Wrap those columns into one board named "My Board".
  if (Array.isArray(loaded.columns)) {
    const first = { id: "board-default", name: "My Board", columns: loaded.columns };
    return { version: 2, theme: loaded.theme || "dark", activeBoardId: first.id, boards: [first] };
  }

  // Already multi-board: just backfill any missing top-level fields.
  if (Array.isArray(loaded.boards) && loaded.boards.length) {
    loaded.version = 2;
    loaded.theme = loaded.theme || "dark";
    if (!loaded.activeBoardId || !loaded.boards.some((b) => b.id === loaded.activeBoardId)) {
      loaded.activeBoardId = loaded.boards[0].id;
    }
    return loaded;
  }

  return defaultState();
}

// ---------------------------------------------------------------------------
// APP STATE
// `state` is the persisted root; `board` points at the active board within it.
// ---------------------------------------------------------------------------
let state = defaultState();
let board = state.boards[0]; // repointed by activeBoard()/render() as boards change
let editing = null; // { columnId, cardId } of the card currently open in the modal

// The active board object, resolved from state.activeBoardId (falls back to the
// first board if the id is stale).
function activeBoard() {
  return state.boards.find((b) => b.id === state.activeBoardId) || state.boards[0];
}

// What's currently being dragged. Set on dragstart, cleared on dragend. Card
// and column drags share the board, so handlers check `dragState.type` to know
// which kind of drop they're looking at.
//   { type: "card",   columnId, cardId }  |  { type: "column", columnId }
let dragState = null;

// Small helper: unique-ish id without any dependency.
const uid = (p) => p + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// Debounced save: many quick edits collapse into one disk write. This is both
// a performance and a memory nicety (we're not serializing on every keystroke).
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => storage.save(state).catch((e) => console.error("save failed:", e)), 400);
}

// ---------------------------------------------------------------------------
// LOOKUP HELPERS
// ---------------------------------------------------------------------------
const findColumn = (id) => board.columns.find((c) => c.id === id);
function findCard(columnId, cardId) {
  const col = findColumn(columnId);
  return col ? col.cards.find((c) => c.id === cardId) : null;
}

// ===========================================================================
// RENDERING
// Rebuild the board DOM from `board`. Simple and cheap for a personal-scale
// board; if you ever have thousands of cards, this is the first place to
// optimize (e.g. only re-render the affected column).
// ===========================================================================
const boardEl = document.getElementById("board");
const boardListEl = document.getElementById("board-list");

function render() {
  // Keep `board` in sync with whichever board is active before drawing.
  board = activeBoard();

  document.documentElement.setAttribute("data-theme", state.theme);
  document.getElementById("theme-btn").textContent = state.theme === "dark" ? "🌙" : "☀️";

  renderSidebar();

  boardEl.innerHTML = "";
  for (const column of board.columns) {
    boardEl.appendChild(renderColumn(column));
  }

  // The "add column" affordance now lives at the END of the board, immediately
  // after the last column, rather than in the top bar. It's a normal child of
  // boardEl; column-drop logic ignores it (it isn't a .column), so reordering
  // still lands cards/columns correctly around it.
  const addCol = document.createElement("button");
  addCol.className = "add-column-tile";
  addCol.textContent = "+ Add column";
  addCol.title = "Add a column";
  addCol.addEventListener("click", addColumn);
  boardEl.appendChild(addCol);
}

function renderColumn(column) {
  const el = document.createElement("section");
  el.className = "column";
  el.dataset.columnId = column.id;

  // --- header: drag grip, editable title, count, delete ---
  const header = document.createElement("div");
  header.className = "column-header";

  // A dedicated drag handle. Only the grip starts a column drag, so it never
  // clashes with editing the title or dragging cards inside the column.
  const grip = document.createElement("span");
  grip.className = "col-grip";
  grip.textContent = "⠿";
  grip.title = "Drag to reorder column";
  grip.draggable = true;
  grip.addEventListener("dragstart", (e) => {
    dragState = { type: "column", columnId: column.id };
    el.classList.add("dragging");
    e.dataTransfer.setData("text/plain", column.id); // some browsers need data set to start a drag
    e.dataTransfer.effectAllowed = "move";
  });
  grip.addEventListener("dragend", () => {
    el.classList.remove("dragging");
    dragState = null;
  });

  const title = document.createElement("input");
  title.className = "column-title";
  title.value = column.title;
  title.addEventListener("change", () => {
    column.title = title.value.trim() || "Untitled";
    title.value = column.title; // keep the input in sync if it was blanked
    scheduleSave();
  });

  const right = document.createElement("div");
  right.className = "column-menu";
  const count = document.createElement("span");
  count.className = "column-count";
  count.textContent = column.cards.length;
  const del = document.createElement("button");
  del.className = "btn btn-ghost";
  del.textContent = "✕";
  del.title = "Delete column";
  del.addEventListener("click", () => deleteColumn(column.id));
  right.append(count, del);

  header.append(grip, title, right);
  el.appendChild(header);

  // --- cards container (also the drop target) ---
  const cards = document.createElement("div");
  cards.className = "cards";
  cards.dataset.columnId = column.id;
  for (const card of column.cards) cards.appendChild(renderCard(column.id, card));

  // Drag-and-drop: allow dropping CARDS into this column. Column drags are
  // ignored here (dragState.type !== "card") so they bubble up to the board's
  // own reorder handler instead.
  cards.addEventListener("dragover", (e) => {
    if (dragState && dragState.type !== "card") return;
    e.preventDefault(); // required to allow a drop
    el.classList.add("drag-over");
  });
  // Only clear the highlight when the pointer truly leaves the column, not when
  // it merely crosses onto a child card (dragleave also fires on child entry).
  cards.addEventListener("dragleave", (e) => {
    if (!cards.contains(e.relatedTarget)) el.classList.remove("drag-over");
  });
  cards.addEventListener("drop", (e) => {
    if (dragState && dragState.type !== "card") return;
    e.preventDefault();
    e.stopPropagation(); // don't also trigger the board-level column drop
    el.classList.remove("drag-over");
    handleDrop(column.id, e);
  });

  el.appendChild(cards);

  // --- add-card button ---
  const add = document.createElement("div");
  add.className = "add-card";
  add.textContent = "+ Add a card";
  add.addEventListener("click", () => addCard(column.id));
  el.appendChild(add);

  return el;
}

// Severity -> the CSS variable name holding its pastel color.
const SEV_VAR = {
  low: "var(--sev-low)",
  medium: "var(--sev-medium)",
  high: "var(--sev-high)",
  critical: "var(--sev-critical)",
};

function renderCard(columnId, card) {
  const el = document.createElement("article");
  el.className = "card";
  el.draggable = true;
  el.dataset.cardId = card.id;
  el.dataset.columnId = columnId;
  // The stripe + dot read this custom property (see app.css .card::before).
  el.style.setProperty("--card-sev", SEV_VAR[card.severity] || SEV_VAR.low);

  const title = document.createElement("div");
  title.className = "card-title";
  title.textContent = card.title || "Untitled";
  el.appendChild(title);

  // Meta row: severity dot, date, subtask progress, notes indicator.
  const meta = document.createElement("div");
  meta.className = "card-meta";

  const sev = document.createElement("span");
  sev.className = "badge";
  sev.innerHTML = `<span class="sev-dot"></span>${card.severity}`;
  meta.appendChild(sev);

  if (card.date) {
    const d = document.createElement("span");
    d.className = "badge";
    d.textContent = "📅 " + card.date;
    meta.appendChild(d);
  }

  if (card.subtasks && card.subtasks.length) {
    const done = card.subtasks.filter((s) => s.done).length;
    const st = document.createElement("span");
    st.className = "badge";
    st.textContent = `☑ ${done}/${card.subtasks.length}`;
    meta.appendChild(st);
  }

  if (card.notes && card.notes.trim()) {
    const n = document.createElement("span");
    n.className = "badge";
    n.textContent = "📝";
    n.title = "Has notes";
    meta.appendChild(n);
  }

  el.appendChild(meta);

  // Click opens the editor; drag events power move-between-columns.
  el.addEventListener("click", () => openCard(columnId, card.id));
  el.addEventListener("dragstart", (e) => {
    dragState = { type: "card", columnId, cardId: card.id };
    el.classList.add("dragging");
    e.dataTransfer.setData("text/plain", JSON.stringify({ columnId, cardId: card.id }));
    e.dataTransfer.effectAllowed = "move";
  });
  el.addEventListener("dragend", () => {
    el.classList.remove("dragging");
    dragState = null;
  });

  return el;
}

// ===========================================================================
// DRAG & DROP
// Moves a card from its source column into the target column, inserted at the
// position of whichever card it was dropped nearest (above/below).
// ===========================================================================
function handleDrop(targetColumnId, event) {
  let payload;
  try {
    payload = JSON.parse(event.dataTransfer.getData("text/plain"));
  } catch {
    return;
  }
  const { columnId: fromColId, cardId } = payload;

  const fromCol = findColumn(fromColId);
  const toCol = findColumn(targetColumnId);
  if (!fromCol || !toCol) return;

  const idx = fromCol.cards.findIndex((c) => c.id === cardId);
  if (idx === -1) return;

  // Compute the insertion point FIRST. dropIndex reads the DOM, which still
  // shows every card; the dragged one is excluded via :not(.dragging), so the
  // result is already relative to the post-removal array. Doing this before we
  // mutate the model means a failure here can never lose the card.
  const insertAt = dropIndex(targetColumnId, event.clientY);

  const [moved] = fromCol.cards.splice(idx, 1); // remove from source
  toCol.cards.splice(insertAt, 0, moved); // insert into target

  render();
  scheduleSave();
}

// Return the index within the target column's cards where the drop should go.
function dropIndex(columnId, y) {
  const container = boardEl.querySelector(`.cards[data-column-id="${columnId}"]`);
  if (!container) return 0; // column gone (e.g. mid re-render) -> insert at top
  const cards = [...container.querySelectorAll(".card:not(.dragging)")];
  for (let i = 0; i < cards.length; i++) {
    const box = cards[i].getBoundingClientRect();
    if (y < box.top + box.height / 2) return i; // dropped above this card
  }
  return cards.length; // dropped at the end
}

// ===========================================================================
// COLUMN DRAG & DROP (reordering columns)
// Columns are laid out left-to-right, so we pick the insertion slot by the X
// position of the drop, mirroring how cards use the Y position.
// ===========================================================================
function handleColumnDrop(clientX) {
  if (!dragState || dragState.type !== "column") return;

  const from = board.columns.findIndex((c) => c.id === dragState.columnId);
  if (from === -1) return;

  // Compute the target slot FIRST (before mutating), same safety reasoning as
  // cards: the dragged column is excluded via :not(.dragging), so the index is
  // already relative to the post-removal array.
  const insertAt = columnDropIndex(clientX);

  const [moved] = board.columns.splice(from, 1);
  board.columns.splice(insertAt, 0, moved);

  render();
  scheduleSave();
}

// Index among the columns where a drop at horizontal position `x` should land.
function columnDropIndex(x) {
  const cols = [...boardEl.querySelectorAll(".column:not(.dragging)")];
  for (let i = 0; i < cols.length; i++) {
    const box = cols[i].getBoundingClientRect();
    if (x < box.left + box.width / 2) return i; // dropped left of this column
  }
  return cols.length; // dropped past the last column
}

// ===========================================================================
// BOARDS (sidebar explorer + create / switch / delete)
// ===========================================================================

// Draw the left sidebar list from state.boards, highlighting the active one.
function renderSidebar() {
  boardListEl.innerHTML = "";
  for (const b of state.boards) {
    const item = document.createElement("div");
    item.className = "board-item" + (b.id === state.activeBoardId ? " active" : "");
    item.dataset.boardId = b.id;

    const name = document.createElement("span");
    name.className = "board-name";
    name.textContent = b.name;
    name.title = "Double-click to rename";
    // Double-click the name to rename in place (works on the active row; on
    // another row the first click just switches to it first).
    name.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      startRename(b, item, name);
    });
    item.appendChild(name);

    const rename = document.createElement("button");
    rename.className = "board-edit";
    rename.textContent = "✎";
    rename.title = "Rename board";
    rename.addEventListener("click", (e) => {
      e.stopPropagation(); // don't switch board; just start editing
      startRename(b, item, name);
    });
    item.appendChild(rename);

    const del = document.createElement("button");
    del.className = "board-del";
    del.textContent = "✕";
    del.title = "Delete board";
    del.addEventListener("click", (e) => {
      e.stopPropagation(); // don't also trigger the row's "switch" click
      deleteBoard(b.id);
    });
    item.appendChild(del);

    // Clicking anywhere on the row switches to that board.
    item.addEventListener("click", () => setActiveBoard(b.id));

    boardListEl.appendChild(item);
  }
}

// Swap a board's name span for a text input, committing on Enter/blur and
// cancelling on Escape. A re-render restores the normal row afterward.
function startRename(b, item, nameSpan) {
  const input = document.createElement("input");
  input.className = "board-rename";
  input.value = b.name;

  let done = false;
  const finish = (save) => {
    if (done) return; // guard against blur firing after Enter/Escape
    done = true;
    if (save) {
      const v = input.value.trim();
      if (v && v !== b.name) {
        b.name = v;
        scheduleSave();
      }
    }
    render(); // redraw the sidebar (restores the span with the new name)
  };

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); finish(true); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", (e) => e.stopPropagation()); // don't switch board while editing

  item.replaceChild(input, nameSpan);
  input.focus();
  input.select();
}

function setActiveBoard(id) {
  if (id === state.activeBoardId) return;
  state.activeBoardId = id;
  board = activeBoard();
  render();
  scheduleSave();
}

function addBoard() {
  const b = newBoard("New board");
  state.boards.push(b);
  setActiveBoard(b.id); // switches to it, renders, and saves
}

function deleteBoard(id) {
  const b = state.boards.find((x) => x.id === id);
  if (!b) return;
  if (state.boards.length === 1) {
    alert("You can't delete the last board — an app always needs one board.");
    return;
  }
  const cardCount = b.columns.reduce((n, c) => n + c.cards.length, 0);
  if (cardCount && !confirm(`Delete "${b.name}" and its ${cardCount} card(s)?`)) return;

  state.boards = state.boards.filter((x) => x.id !== id);
  if (state.activeBoardId === id) state.activeBoardId = state.boards[0].id;
  board = activeBoard();
  render();
  scheduleSave();
}

// ===========================================================================
// COLUMN ACTIONS
// ===========================================================================
function addColumn() {
  board.columns.push({ id: uid("col"), title: "New Column", cards: [] });
  render();
  scheduleSave();
}

function deleteColumn(id) {
  const col = findColumn(id);
  if (!col) return;
  if (col.cards.length && !confirm(`Delete "${col.title}" and its ${col.cards.length} card(s)?`)) return;
  board.columns = board.columns.filter((c) => c.id !== id);
  render();
  scheduleSave();
}

// ===========================================================================
// CARD ACTIONS
// ===========================================================================
function addCard(columnId) {
  const col = findColumn(columnId);
  if (!col) return;
  const card = { id: uid("card"), title: "New card", notes: "", date: "", severity: "low", subtasks: [] };
  col.cards.push(card);
  render();
  scheduleSave();
  openCard(columnId, card.id); // jump straight into editing
}

function deleteCurrentCard() {
  if (!editing) return;
  const col = findColumn(editing.columnId);
  if (col) col.cards = col.cards.filter((c) => c.id !== editing.cardId);
  closeModal();
  render();
  scheduleSave();
}

// ===========================================================================
// CARD MODAL (editor)
// The modal edits the live card object directly and re-renders as you go.
// ===========================================================================
const modal = {
  backdrop: document.getElementById("modal-backdrop"),
  title: document.getElementById("card-title"),
  severity: document.getElementById("card-severity"),
  date: document.getElementById("card-date"),
  notes: document.getElementById("card-notes"),
  subtaskList: document.getElementById("subtask-list"),
  subtaskInput: document.getElementById("subtask-input"),
  subtaskCount: document.getElementById("subtask-count"),
};

function openCard(columnId, cardId) {
  const card = findCard(columnId, cardId);
  if (!card) return;
  editing = { columnId, cardId };

  modal.title.value = card.title;
  modal.severity.value = card.severity;
  modal.date.value = card.date || "";
  modal.notes.value = card.notes || "";
  renderSubtasks(card);

  modal.backdrop.classList.remove("hidden");
  modal.title.focus();
}

function currentCard() {
  return editing ? findCard(editing.columnId, editing.cardId) : null;
}

function renderSubtasks(card) {
  modal.subtaskList.innerHTML = "";
  const done = card.subtasks.filter((s) => s.done).length;
  modal.subtaskCount.textContent = card.subtasks.length ? `(${done}/${card.subtasks.length})` : "";

  for (const sub of card.subtasks) {
    const li = document.createElement("li");
    li.className = "subtask";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = sub.done;
    cb.addEventListener("change", () => {
      sub.done = cb.checked;
      renderSubtasks(card);
      scheduleSave();
    });

    const text = document.createElement("span");
    text.className = "subtask-text" + (sub.done ? " done" : "");
    text.textContent = sub.text;

    const del = document.createElement("button");
    del.className = "subtask-del";
    del.textContent = "✕";
    del.addEventListener("click", () => {
      card.subtasks = card.subtasks.filter((s) => s.id !== sub.id);
      renderSubtasks(card);
      scheduleSave();
    });

    li.append(cb, text, del);
    modal.subtaskList.appendChild(li);
  }
}

function closeModal() {
  modal.backdrop.classList.add("hidden");
  editing = null;
  render(); // reflect edits back onto the board cards
}

// ---------------------------------------------------------------------------
// WIRE UP EVENTS (once, at startup)
// ---------------------------------------------------------------------------
function bindEvents() {
  // Board-level handlers for COLUMN reordering. boardEl is stable across
  // re-renders (render() only replaces its children), so we bind these once.
  boardEl.addEventListener("dragover", (e) => {
    if (dragState && dragState.type === "column") e.preventDefault(); // allow the drop
  });
  boardEl.addEventListener("drop", (e) => {
    if (!dragState || dragState.type !== "column") return;
    e.preventDefault();
    handleColumnDrop(e.clientX);
  });

  document.getElementById("add-board-btn").addEventListener("click", addBoard);

  document.getElementById("theme-btn").addEventListener("click", () => {
    state.theme = state.theme === "dark" ? "light" : "dark";
    render();
    scheduleSave();
  });

  // Modal: live-edit fields write straight to the card object.
  modal.title.addEventListener("input", () => { const c = currentCard(); if (c) { c.title = modal.title.value; scheduleSave(); } });
  modal.severity.addEventListener("change", () => { const c = currentCard(); if (c) { c.severity = modal.severity.value; scheduleSave(); } });
  modal.date.addEventListener("change", () => { const c = currentCard(); if (c) { c.date = modal.date.value; scheduleSave(); } });
  modal.notes.addEventListener("input", () => { const c = currentCard(); if (c) { c.notes = modal.notes.value; scheduleSave(); } });

  // Add a subtask on Enter.
  modal.subtaskInput.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const text = modal.subtaskInput.value.trim();
    const c = currentCard();
    if (!text || !c) return;
    c.subtasks.push({ id: uid("sub"), text, done: false });
    modal.subtaskInput.value = "";
    renderSubtasks(c);
    scheduleSave();
  });

  document.getElementById("card-save").addEventListener("click", closeModal);
  document.getElementById("modal-close").addEventListener("click", closeModal);
  document.getElementById("card-delete").addEventListener("click", deleteCurrentCard);

  // Click the dark backdrop (but not the modal itself) to close.
  modal.backdrop.addEventListener("click", (e) => { if (e.target === modal.backdrop) closeModal(); });
  // Esc closes the modal.
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modal.backdrop.classList.contains("hidden")) closeModal(); });
}

// ---------------------------------------------------------------------------
// BOOT
// ---------------------------------------------------------------------------
async function init() {
  try {
    const loaded = await storage.load();
    if (loaded) state = migrate(loaded); // upgrades v1 single-board saves too
  } catch (e) {
    console.error("could not load board, starting fresh:", e);
  }
  board = activeBoard();
  bindEvents();
  render();
}

init();
