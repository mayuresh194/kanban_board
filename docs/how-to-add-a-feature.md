# How to add a feature

This guide walks through real changes so you can learn the codebase by doing.
The golden rule to remember: **mutate the `board` object, then call `render()`
and `scheduleSave()`.** Almost every feature is a variation of that.

Before starting, skim [ARCHITECTURE.md](../ARCHITECTURE.md) — especially the
"single source of truth + one-way render" idea.

---

## Example 1 — Add a new field to a card (e.g. an "assignee")

Say you want each card to store who it's assigned to. Because the Rust backend
treats the board as opaque JSON, **you don't touch Rust at all** — this is all
frontend.

**1. Give new cards the field.** In `src/app.js`, find `addCard()` and add the
property to the new-card object:

```js
const card = {
  id: uid("card"),
  title: "New card",
  notes: "",
  date: "",
  severity: "low",
  assignee: "",        // <-- new
  subtasks: [],
};
```

> Old saved cards won't have `assignee`. Read it defensively elsewhere with
> `card.assignee || ""` so existing boards keep working.

**2. Add an input to the modal.** In `src/index.html`, inside the modal (near the
severity/date row), add:

```html
<label class="field">
  <span class="field-label">Assignee</span>
  <input id="card-assignee" class="input" placeholder="Name" />
</label>
```

**3. Load it when the modal opens.** In `openCard()` in `app.js`:

```js
document.getElementById("card-assignee").value = card.assignee || "";
```

**4. Save edits back.** In `bindEvents()`, wire the input like the others:

```js
document.getElementById("card-assignee")
  .addEventListener("input", (e) => {
    const c = currentCard();
    if (c) { c.assignee = e.target.value; scheduleSave(); }
  });
```

**5. (Optional) Show it on the card.** In `renderCard()`, add a badge:

```js
if (card.assignee) {
  const a = document.createElement("span");
  a.className = "badge";
  a.textContent = "👤 " + card.assignee;
  meta.appendChild(a);
}
```

That's the whole pattern: default → input → load → save → display.

---

## Example 2 — Change the severity colors

All colors are CSS variables at the top of `src/app.css`. To make "critical"
a deeper pink in dark mode, edit:

```css
:root[data-theme="dark"] {
  --sev-critical: #ff8088;   /* was #ff9aa2 */
}
```

Nothing in JS needs to change — cards read the color through the
`--card-sev` variable set in `renderCard()`.

---

## Example 3 — Add a new severity level (e.g. "blocker")

1. In `src/index.html`, add an `<option>` to the `#card-severity` select:
   ```html
   <option value="blocker">Blocker</option>
   ```
2. In `src/app.css`, add a pastel color under **both** themes:
   ```css
   --sev-blocker: #d9a8ff;
   ```
3. In `src/app.js`, add it to the `SEV_VAR` map:
   ```js
   const SEV_VAR = {
     low: "var(--sev-low)",
     medium: "var(--sev-medium)",
     high: "var(--sev-high)",
     critical: "var(--sev-critical)",
     blocker: "var(--sev-blocker)",   // <-- new
   };
   ```

---

## Example 4 — Persist to SQLite instead of JSON (bigger change)

Only two places know about persistence, so this stays contained:

- **Rust:** rewrite `src-tauri/src/storage.rs` so `load()` and `save()` talk to
  a SQLite database (e.g. via the `rusqlite` crate) instead of a JSON file.
  Keep the same function signatures — return/accept `serde_json::Value` — and
  `main.rs` and the whole frontend are unchanged.
- **JS fallback (optional):** the browser-testing fallback in the `storage`
  adapter can stay on `localStorage`; it only runs when Tauri is absent.

This is exactly the payoff of isolating storage (see ADR 0001).

---

## Testing your change

- **Fast UI loop:** open `src/index.html` directly in a browser. The app detects
  no Tauri backend and uses `localStorage`, so you can click through your change
  instantly. (Clear it with `localStorage.removeItem("kanban-board")` in the
  console to reset.)
- **Real app:** run `npm run dev` on Windows (or your Windows PC), or push and
  let CI build it.
- **Sanity checks:** `node --check src/app.js` catches JS syntax errors; the
  Rust compiler catches backend mistakes when you build.

## A good workflow with Claude Code

Open this folder in VS Code and run `claude` in the terminal. Useful prompts:

- "Add an assignee field to cards" — it can follow Example 1 for you.
- "Review my changes for bugs before I commit" — uses the code-review flow.
- "The card modal won't close, help me debug" — structured debugging.
