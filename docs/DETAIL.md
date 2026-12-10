# Drag context

Two drag gestures give the current conversation more context, without typing `@`
or opening a menu.

## What you can drag

| Drag from | Onto | Result in the composer | What the model receives |
|---|---|---|---|
| A session row in the sidebar | The composer | A session chip (bubble icon + that session's title) | The session's native `@[title](dsh-session:…)` reference, so the Host attaches its bounded snapshot as `## Referenced sessions` |
| A file or folder row in the right file tree | The composer | A file/folder chip (the Host's own `@path` reference; a folder keeps its trailing slash) | The canonical `@path` mention, so the Host resolves the workspace file |
| Selected text anywhere — a conversation message, the sidebar editor, a Markdown preview, a terminal, another application | The composer | An atomic quote chip; a selection taken from the transcript names its turn and side ("Turn 12 · assistant") | The selection as a quoted block; multi-line code is fenced first |
| The whole-answer handle in a finalized assistant message's action row | The composer, or a click | A quote chip carrying the answer's Markdown, labelled with its turn | The answer as a quoted block, exactly the text the host's copy action yields |

Until the first drag settles, the composer dock shows a one-line tip; after that
it retires (and stays retired in this browser once a context has landed). While a compatible drag is in flight, a dashed outline appears
over the composer card and its label names the kind of context the drop will add
("Session · Release to add context"), switching to the accent colour while the
pointer is over the composer. The tip keeps its line height during the drag, so
the composer never jumps.

The outline is drawn from this plugin's frame-level overlay entry, not from the
composer dock, so it also covers the centred composer on the new-session page.
That composer accepts a drop too: the target conversation is read from the
Host's own `data-conversation-session` marker (falling back to this plugin's
dock instance), so a session can be added while the new conversation is still
blank. The one-time tip and the ⊕ picker stay in the dock and therefore appear
once a conversation has its first message.

Dropping a session row onto the composer no longer reorders anything: the drop
is claimed (and stopped before it bubbles) with an effect the source allows —
`move` for session rows, which declare `effectAllowed = 'move'`, and `copy` for
ordinary text drags — so the sidebar's own row sorting never sees it. Dragging text *inside* the draft keeps the browser's native behaviour —
only drags that start outside the composer are claimed.

File-tree rows gain `draggable` on the pointer press; files and images dragged
from outside the page are untouched and keep flowing through the shipped
attachment and upload paths.

## After it lands

- **A session chip opens its conversation.** Clicking it resolves the session
  from the chip's own durable reference (the `dsh-session:` id inside its
  `ref`), so two conversations with the same title, a renamed conversation and
  a draft restored after a reload all open the right one. File and folder chips
  are recognized by their reference appearance and are never treated as
  sessions, even when a file name equals a conversation title.
- **A quote chip jumps back to its turn.** A selection taken from the transcript
  names its turn in the quote summary ("Turn 12 · assistant"), so clicking the
  chip scrolls that turn into view — inside the conversation that owns the
  composer only — and outlines it for about a second. A plain quote without a
  turn has nothing to jump to. A selection dragged out of another conversation
  keeps that conversation's name in the title instead of a turn number, so the
  click never jumps to a same-numbered turn of the receiving conversation. A
  turn outside the loaded history page reports that it is not loaded.
- **A drop that misses the composer says so.** Only a drag this plugin armed
  (a session row, a transcript selection, or the whole-answer handle) is
  announced; ordinary text dropped elsewhere on the page stays silent. A drop
  on the cold-start composer, before any conversation exists, reports that the
  conversation has not started yet instead of claiming the context landed.

## Rules the plugin enforces

- A message references at most 3 different sessions, the limit the Host
  session-reference service enforces; the 4th drop is refused with a notice.
- Dropping the current conversation onto itself is refused instead of producing
  a self-reference.
- Dropping a session that the composer already references is refused with a
  notice instead of adding a second chip for it.
- A batch that adds several sessions reports one line: how many landed and how
  many were skipped (over the 3-session limit or already referenced).
- Selections longer than the configured limit are truncated and the chip marks
  the truncation; the limit defaults to 4000 characters.
- When the composer is busy (submitting, or holding a `/command` chip) the drop
  reports "busy" instead of silently doing nothing.
- References are inserted through the Host's `addReferences` channel, which
  keeps the text selected in the draft and adds the leading separator itself.
  A removed or composer-blocked conversation refuses the insertion instead of
  editing the draft.
- A file or folder whose name contains a double quote or a control character
  cannot be written as an `@path` reference; the drop is refused with a notice
  rather than producing a mention the Host cannot parse. Other paths keep their
  exact spelling (including leading or trailing spaces).
- Status feedback is a transient banner this plugin owns (2.6 seconds, 5 for a
  refusal), not a composer info notice: the Host keeps an `info` notice on
  screen until something replaces it, so it would outlive the chip it announced
  — including after that chip is deleted. The banner is mounted in the frame's
  overlay seat and carries its own stylesheet, so it is styled and centred even
  on a page where no composer dock is mounted; a refusal adds a warning glyph
  and is announced as an alert.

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
  limitation. File-tree rows are the path-bearing drag source instead.
- File-tree drags cover the workspace tree only. A file dragged from the
  operating system arrives as an ordinary browser `File` with no absolute path,
  so it stays an attachment.
- A draft that already contains quote chips no longer affects where a reference
  lands: the Host inserts it after the live selection without replacing text.
- On a Host older than the `addReferences` channel the plugin falls back to a
  quote carrying the canonical mention, which the Host still resolves into
  session context, but without the chip presentation.
- Session chips are minted under the shipped `reference` source, not a source
  of this plugin's own. That keeps a draft sendable even after the plugin is
  removed — an unknown source has no serializer, and the Host refuses the send.
  The cost is that opening a session chip is this plugin's own click routing:
  the shipped source ignores session references, so the gesture works only while
  the plugin is installed. The chip's session id comes from the Host's live
  occurrence projection, so a reloaded draft still opens the referenced
  conversation exactly.
- A quote's turn jump depends on the turn summary that this plugin wrote into
  the chip, and it searches only the receiving conversation's transcript.
  Quotes from another tool, a restored draft whose summary lacks a turn, and
  selections dragged out of another conversation do not jump. The target turn
  must also be in the loaded history page.
- The whole-answer handle only appears while the conversation window still holds
  that message's node, so a very old answer needs a history page loaded first.
- The composer card is located by its `data-composer-card` marker and the target
  conversation by the Host's `data-conversation-session` marker (then by this
  plugin's dock instance, then by the last dock touched). A quote jump likewise
  stays inside the owning conversation's `data-conversation-session` pane.
  When an armed drag finds no card the plugin says so instead of claiming the
  drop; on the cold-start page, where no conversation exists yet, the drop is
  refused with the prerequisite named.
- The one-time tip and the ⊕ session picker are composer-dock entries, so on the
  new-session page (before the first message) they are not shown; dragging and
  the drop itself still work there.
- Cross-window and cross-application drops depend on the browser delivering
  `text/plain`; the plugin reads whatever the source provides.
