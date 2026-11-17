# Drag context

Two drag gestures give the current conversation more context, without typing `@`
or opening a menu.

## What you can drag

| Drag from | Onto | Result in the composer | What the model receives |
|---|---|---|---|
| A session row in the sidebar | The composer | A session chip (bubble icon + that session's title) | The session's native `@[title](dsh-session:…)` reference, so the Host attaches its bounded snapshot as `## Referenced sessions` |
| Selected text anywhere — a conversation message, the sidebar editor, a Markdown preview, a terminal, another application | The composer | An atomic quote chip; a selection taken from the transcript names its turn and side ("Turn 12 · assistant") | The selection as a quoted block; multi-line code is fenced first |
| The whole-answer handle in a finalized assistant message's action row | The composer, or a click | A quote chip carrying the answer's Markdown, labelled with its turn | The answer as a quoted block, exactly the text the host's copy action yields |

Until the first drag settles, the composer dock shows a one-line tip; after that
it retires (and stays retired in this browser once a context has landed). While a compatible drag is in flight, a dashed outline appears
over the composer card and its label names the kind of context the drop will add
("Session · Release to add context"), switching to the accent colour while the
pointer is over the composer. The tip keeps its line height during the drag, so
the composer never jumps.

Dropping a session row onto the composer no longer reorders anything: the drop
is claimed (and stopped before it bubbles) with an effect the source allows —
`move` for session rows, which declare `effectAllowed = 'move'`, and `copy` for
ordinary text drags — so the sidebar's own row sorting never sees it. Dragging text *inside* the draft keeps the browser's native behaviour —
only drags that start outside the composer are claimed.

Files and images are untouched: they keep flowing through the shipped attachment
and upload paths.

## Rules the plugin enforces

- A message references at most 3 different sessions, the limit the Host
  session-reference service enforces; the 4th drop is refused with a notice.
- Dropping the current conversation onto itself is refused instead of producing
  a self-reference.
- Dropping a session that the composer already references is refused with a
  notice instead of adding a second chip for it.
- A batch that adds several sessions reports one line: how many landed and how
  many were skipped (over the 3-session limit or already referenced).
- Selections longer than the configured limit are truncated, with a notice that
  states the limit; the limit defaults to 4000 characters.
- When the composer is busy (submitting, or holding a `/command` chip) the drop
  reports "busy" instead of silently doing nothing.
- Status feedback is a transient line this plugin owns (about two seconds), not
  a composer info notice: the Host keeps an `info` notice on screen until
  something replaces it, so it would outlive the chip it announced — including
  after that chip is deleted.

## Without dragging

Four equivalents cover pointer, keyboard and touch:

- **Right-click a session row → Add to current conversation.** The same chip
  lands in the conversation you have open.
- **The ⊕ button in the composer dock** opens a searchable session picker
  (same Host ranking as the `@` menu, current conversation excluded). Tick one
  or more rows and press **Add selected**; Enter adds the highlighted row,
  Space toggles it, Escape closes. This is the only path on touch screens, where
  no drag gesture exists.
- **The whole-answer handle** next to copy/branch in an assistant message adds
  that answer with one click, and drags like any other context source.

For text, the shipped paths remain the way in without a mouse drag: the sidebar
editor's own "add selection to conversation" button, and the host's selection
quote gesture.

## Settings

**Settings → Drag context** (own nav glyph) holds three preferences, stored in
the browser that renders the page:

- **Enable drag-to-context** — turning it off restores the browser default for
  every drag.
- **Selection length limit** — 200–20000 characters.
- **Wrap code-like selections in a fence** — multi-line code is quoted inside a
  fenced block so the model reads it as source code.

The plugin is a Web Client feature, and a Web Client half receives no Cordis
Config, so the preferences are browser-scoped rather than a Host `config:` row.
"Reset to defaults" is disabled while every value already is the default, and
reports its result in an announced status line.

## Known limitations

- A selection dragged out of the sidebar editor arrives as plain text: the
  browser exposes no file path or line numbers with the drag, so the chip cannot
  claim `path:12-15`. Text dragged *from* a session message has the same
  limitation.
- A draft that already contains quote chips folds differently from the
  reference chips the Host publishes, so the computed append position can be
  refused; the plugin then retries at the editor's caret, and only if that also
  fails does it fall back to a quote carrying the mention.
- The session chip is minted through the shipped `reference` source. On a
  composition without that source the plugin falls back to a quote carrying the
  canonical mention, which the Host still resolves into session context, but
  without the chip presentation.
- Session chips are minted under the shipped `reference` source, not a source
  of this plugin's own. That keeps a draft sendable even after the plugin is
  removed — an unknown source has no serializer, and the Host refuses the send.
  The cost is that a session chip does not open its conversation on click.
- The whole-answer handle only appears while the conversation window still holds
  that message's node, so a very old answer needs a history page loaded first.
- The composer card is located by its `data-composer-card` marker. The plugin
  degrades to "composer not found" and never claims a drop elsewhere.
- Cross-window and cross-application drops depend on the browser delivering
  `text/plain`; the plugin reads whatever the source provides.
