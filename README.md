# dsh-drag-context

Drag a session or a text selection into the DeepSeek Harness composer and it
becomes context for the current conversation.

- **Session** → native `dsh-session:` reference chip; the Host attaches that
  session's bounded snapshot to the next request. Click the chip to open the
  referenced conversation.
- **Selection** → atomic quote chip; the selection travels as a quoted block.
  A selection dragged out of the transcript names its turn and side.
- **Whole answer** → the handle in an assistant message's action row adds that
  answer with one click, or drags it into the composer.
- **⊕ in the composer dock** → searchable, multi-select session picker: the
  keyboard and touch path for adding one or several sessions without dragging.

Plus: a right-click **Add to current conversation** action on session rows (own
glyph), a **Settings → Drag context** page with its own navigation icon, and a
one-time tip in the composer dock until the first drag settles.

## Install

```bash
dsh plugin --profile web add /home/keke/code/default/dsh-drag-context
```

or, from the running GUI, install the bundle from this directory in Plugin
Manager, then refresh the page.

## Files

- `client.js` — the whole feature (gesture, chips, settings page), plain
  `window.__ModuleLoader__` module, no build step.
- `index.js` — no-op Host half; the bundle needs a loadable Host row.
- `cordis.patch.yml` — inserts the bundle row.
- `locale/{zh,en}.json` — Plugin Manager title/description and the detail doc.
- `docs/DETAIL.md` — behaviour, rules, settings and limitations.
- `test/behavior.mjs` — jsdom harness for the gesture, chip insertion, limits,
  the right-click action and the settings page (17 cases):

  ```bash
  DSH_CHECKOUT=/path/to/deepseek-harness node test/behavior.mjs
  ```
