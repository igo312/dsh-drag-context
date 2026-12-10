# dsh-drag-context

Drop a session, a workspace file, a text selection, or a whole assistant answer
into the DeepSeek Harness composer and it becomes context for the current
conversation.

## Requirements

- DeepSeek Harness `0.2.3-alpha.3`. The package declares
  `"engines": { "dsh": "^0.2.3-alpha.3" }`; DSH refuses to install or boot a
  bundle whose range the running release does not satisfy.
- The Web GUI. This is a Web Client feature: `client.js` is the browser half
  and `index.js` is a loadable Host row that carries no config.

## What it does

- **Session** → native `dsh-session:` reference chip; the Host attaches that
  session's bounded snapshot to the next request. Click the chip to open the
  referenced conversation. This works on the centred composer of a brand-new
  conversation too, before its first message.
- **Workspace file or folder** (right file tree) → the Host's own `@path`
  reference chip; the Host resolves the workspace file, and a folder keeps its
  trailing slash.
- **Selection** → atomic quote chip; the selection travels as a quoted block.
  A selection dragged out of the transcript names its turn and side.
- **Whole answer** → the handle in an assistant message's action row adds that
  answer with one click, or drags it into the composer.
- **Click a landed chip** → a session chip opens the referenced conversation; a
  quote chip scrolls to the turn it came from in the same conversation and
  outlines it.
- **⊕ in the composer dock** → searchable, multi-select session picker: the
  keyboard and touch path for adding one or several sessions without dragging.

Plus: a right-click **Add to current conversation** action on session rows (own
glyph), a **Settings → Drag context** page with its own navigation icon, a
one-time tip in the composer dock until the first drag settles, and a
self-styled status banner for every addition and refusal (including one that
names the prerequisite when the new conversation has not started yet).

While a compatible drag is in flight, a dashed outline labels the composer with
the kind of context the drop will add. A message references at most 3 different
sessions, the current conversation and already-referenced sessions are refused
instead of duplicated, and a selection longer than the configured limit is
truncated (the chip marks it). A path the `@` grammar cannot represent is
refused with a notice instead of producing a broken reference.
`docs/DETAIL.md` has the full behaviour, rules, settings and limitations.

## Install

Into the profile that serves the Web GUI — the stock one is `web`:

```bash
dsh plugin --profile web add dsh-drag-context
```

Substitute your own profile name if the GUI runs under another one. The command
installs the package from npm and appends it to that profile's bundle list;
restart DSH afterwards so the profile composes the new bundle.

Or install it from the running GUI: on the **Plugins** page open the Plugin
Manager, choose **Add plugin**, enter `dsh-drag-context`, and install. DSH may
ask for a restart to load the new bundle; reload the page afterwards.

## Settings

**Settings → Drag context** holds three browser-scoped preferences (they live
in the browser that renders the page, not in the Host config):

- **Enable drag-to-context** — turning it off restores the browser default for
  every drag.
- **Selection length limit** — 200–20000 characters, 4000 by default.
- **Wrap code-like selections in a fence** — multi-line code is quoted inside a
  fenced block so the model reads it as source code.

**Reset to defaults** restores all three.

## Files

- `client.js` — the whole feature (gesture, chips, settings page), plain
  `window.__ModuleLoader__` module, no build step.
- `index.js` — no-op Host half; the bundle needs a loadable Host row.
- `cordis.patch.yml` — inserts the bundle row.
- `locale/{zh,en}.json` — Plugin Manager title/description and the detail doc.
- `docs/DETAIL.md` — behaviour, rules, settings and limitations.
- `test/behavior.mjs` — jsdom harness for the gesture, chip insertion, limits,
  chip navigation, the right-click action and the settings page.

## Testing

The harness loads `jsdom` from a DeepSeek Harness checkout or installation
instead of declaring it as a dependency, so point `DSH_CHECKOUT` at one whose
dependency tree includes it (the DSH repository root works):

```bash
DSH_CHECKOUT=/path/to/deepseek-harness node test/behavior.mjs
```

The published tarball ships `test/behavior.mjs`, so the same command works from
an installed copy; `npm test` runs it once `DSH_CHECKOUT` is set.

## License

MIT — see [LICENSE](LICENSE).
