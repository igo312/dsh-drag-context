/**
 * Behaviour harness for dsh-drag-context/client.js.
 * Drives the real gesture code in jsdom with a stubbed React and stubbed
 * composer/session services, so every assertion exercises shipped code.
 *
 * The composer stub models the selection-safe `addReferences` channel: it keeps
 * the draft text that was selected, inserts at the end of the selection, adds a
 * leading separator itself when the character before the insertion point is not
 * whitespace, appends the chip placeholder plus its trailing space, and keeps
 * the `occurrences` projection in sync with what actually landed in the draft.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// jsdom is not a dependency of this bundle; point DSH_CHECKOUT at a checkout
// or installation that has it (the DSH repo root works).
const checkoutRoot = process.env.DSH_CHECKOUT
if (checkoutRoot === undefined || checkoutRoot === '') {
  console.error('Set DSH_CHECKOUT to a DeepSeek Harness checkout or installation that provides jsdom.')
  process.exit(1)
}
const requireFromCheckout = createRequire(`${checkoutRoot}/package.json`)
const { JSDOM } = requireFromCheckout('jsdom')

const CLIENT_PATH = new URL('../client.js', import.meta.url).pathname
const source = readFileSync(CLIENT_PATH, 'utf8')
// Two sessions share the display title `Twin` on purpose: chip navigation has
// to follow the durable ref, never the label.
const TITLES = { s1: 'Alpha', s2: 'Beta', s3: 'Gamma', s4: 'Delta', s5: 'Epsilon', s6: 'Twin', s7: 'Twin' }
const mentionOf = id => `@[${TITLES[id]}](dsh-session:${Buffer.from(JSON.stringify(id)).toString('base64url')})`

function makeDom(settings) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="wrapper">
      <div id="card" data-composer-card>
        <p id="msg">hello world</p>
        <div id="dock" data-composer-dock></div>
      </div>
    </div>
    <div id="row" data-row-key="session:s2" draggable="true">Beta</div>
    <div id="plain">selectable</div>
    <div id="turn-12" data-chat-turn="12" data-chat-flow-kind="assistant">
      <p id="answer">answer text</p>
    </div>
  </body></html>`, { url: 'https://example.test/' })
  if (settings !== undefined) dom.window.localStorage.setItem('dsh-drag-context.settings.v1', JSON.stringify(settings))
  return dom
}

/**
 * Activate the plugin against a fresh jsdom.
 * @param settings - browser-scoped preferences written before activation.
 * @param host - composer-host capabilities; `addReferences: false` models an
 *   older host without the selection-safe channel, `canInsertReferences: false`
 *   models a host whose channel refuses the current edit.
 */
async function activate(settings, host = {}) {
  const dom = makeDom(settings)
  const { window } = dom
  globalThis.window = window
  globalThis.document = window.document
  globalThis.localStorage = window.localStorage
  for (const name of ['Element', 'HTMLElement', 'Node', 'Event']) globalThis[name] = window[name]
  globalThis.requestAnimationFrame = fn => setTimeout(fn, 0)
  globalThis.cancelAnimationFrame = id => clearTimeout(id)

  let registered
  window.__ModuleLoader__ = { load(record) { registered = record } }

  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useRef: value => ({ current: value }),
    useEffect: fn => { fn() },
    useState: value => [value, () => {}],
    useCallback: fn => fn,
    useSyncExternalStore: (subscribe, getSnapshot) => { subscribe(() => {}); return getSnapshot() },
  }
  const reactDom = { createPortal: node => node }
  const requireStub = id => {
    if (id === 'react') return React
    if (id === 'react-dom') return reactDom
    throw new Error(`unexpected require(${id})`)
  }

  const calls = { addReferences: [], insertQuote: [], notify: [], focus: 0 }
  const sessionsById = Object.fromEntries(Object.entries(TITLES).map(([id, displayTitle]) => [id, { id, displayTitle }]))

  const emptyProjection = () => ({ draft: '', draftRev: 1, occurrences: [], phase: 'plain', selection: null })
  const projections = new Map()
  for (const id of Object.keys(TITLES)) projections.set(id, emptyProjection())
  const normalizeProjection = next => ({
    draft: typeof next.draft === 'string' ? next.draft : '',
    draftRev: Number.isInteger(next.draftRev) ? next.draftRev : 1,
    occurrences: Array.isArray(next.occurrences) ? next.occurrences : [],
    phase: typeof next.phase === 'string' ? next.phase : 'plain',
    selection: next.selection ?? null,
  })
  const setProjection = (id, next) => { projections.set(id, normalizeProjection(next)) }

  let canInsert = host.canInsertReferences !== false
  const hostHasAddReferences = host.addReferences !== false
  let failAddReferences = 0

  /** Selection-safe insertion: preserve the selection text, insert at its end. */
  const addReferencesFor = (id, chips) => {
    if (failAddReferences > 0) { failAddReferences -= 1; return false }
    const state = projections.get(id)
    const selection = state.selection ?? { start: state.draft.length, end: state.draft.length }
    let caret = Math.min(Math.max(selection.end ?? state.draft.length, 0), state.draft.length)
    let draft = state.draft
    const occurrences = [...state.occurrences]
    for (const chip of chips) {
      // The host owns the separators: one leading space when the draft text
      // before the insertion point is not already whitespace, one trailing.
      const leading = caret > 0 && !/\s/u.test(draft[caret - 1]) ? ' ' : ''
      const placeholder = typeof chip.ref === 'string' && chip.ref !== '' ? chip.ref : chip.label
      const offset = caret + leading.length
      draft = draft.slice(0, caret) + leading + placeholder + ' ' + draft.slice(caret)
      occurrences.push({
        offset,
        length: placeholder.length,
        ref: chip.ref,
        appearance: chip.appearance,
        label: chip.label,
      })
      caret = offset + placeholder.length
    }
    projections.set(id, { ...state, draft, draftRev: state.draftRev + 1, occurrences, selection: null })
    calls.addReferences.push({ id, chips })
    return true
  }

  const inputFor = id => {
    const input = {
      state: { getSnapshot: () => projections.get(id), subscribe: () => () => {} },
      canInsertReferences: () => canInsert,
      insertQuote: (text, summary) => {
        calls.insertQuote.push({ id, text, summary })
        return true
      },
      notify: (level, text) => { calls.notify.push({ id, level, text }) },
      focus: () => { calls.focus += 1 },
    }
    if (hostHasAddReferences) input.addReferences = chips => addReferencesFor(id, chips)
    return input
  }

  const triggerSources = []
  const openedSessions = []
  const candidateCalls = []
  const services = {
    sessions: {
      list: { getSnapshot: () => ({ ids: Object.keys(sessionsById), byId: sessionsById }) },
      scope: id => ({ sessionTag: id }),
      using: async (target, _options, operation) => operation({ binding: { sessionId: target } }),
    },
    inputTriggers: { registerSource: source => { triggerSources.push(source); return () => {} } },
    uiWorkspace: { openSession: id => { openedSessions.push(id) } },
    remote: {
      sessionReferenceResolver: {
        candidates: async (agentId, query) => {
          candidateCalls.push({ agentId, query })
          return {
            ok: true,
            value: [
              { sessionId: 's2', label: 'Beta', displayTitle: 'Beta', sameWorkspace: true, createdAt: 2 },
              { sessionId: 's1', label: 'Alpha', displayTitle: 'Alpha', sameWorkspace: true, createdAt: 1 },
              { sessionId: 's3', label: 'Gamma', displayTitle: 'Gamma', cwd: '/elsewhere', sameWorkspace: false, createdAt: 3 },
            ],
          }
        },
      },
    },
    conversation: { input: { for: actx => inputFor(actx.sessionTag) } },
    contextMenus: {
      register: contribution => { services.contributions.push(contribution); return () => {} },
    },
    contributions: [],
  }

  const slotRegistrations = []
  const ctx = {
    locale: {
      register: () => () => {},
      bind: () => (key, params) => (params === undefined ? key : `${key}:${JSON.stringify(params)}`),
      getSnapshot: () => ({ active: 'en', locales: [], revision: 0 }),
      subscribe: () => () => {},
    },
    effect: fn => { fn(); return () => {} },
    get: name => services[name],
    slots: {
      inject: (_key, callback) => { callback(); return () => {} },
      register: (options, component) => { slotRegistrations.push({ ...options, component }); return { dispose() {} } },
    },
  }

  new Function('window', 'document', 'btoa', source)(window, window.document, window.btoa)
  assert.ok(registered !== undefined, 'module registered its factory')
  const plugin = registered.factory(requireStub)
  plugin.apply(ctx)

  const transfer = (types, data, effectAllowed = 'all') => ({
    types,
    dropEffect: 'none',
    effectAllowed,
    setData() {},
    getData: type => (data === undefined ? '' : data[type] ?? ''),
  })
  const fire = (element, type, dataTransfer) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
    element.dispatchEvent(event)
    return event
  }
  const click = element => element.dispatchEvent(new window.MouseEvent('click', {
    bubbles: true, cancelable: true, button: 0, detail: 1,
  }))
  const bySlot = key => {
    const row = slotRegistrations.find(entry => entry.name === key)
    assert.ok(row !== undefined, `registered into ${key}`)
    return row.component
  }
  const bySlotId = id => {
    const row = slotRegistrations.find(entry => entry.name === 'shell.overlay' && entry.id === id)
    assert.ok(row !== undefined, `registered shell.overlay#${id}`)
    return row.component
  }
  const hudNode = () => bySlotId('drag-context.status')()
  const hudText = () => {
    const hud = hudNode()
    if (hud === null) return null
    const text = (hud.children ?? []).find(child => child !== null && child.props?.className === 'dc-toast-text')
    return text === undefined ? null : text.children[0]
  }
  const mount = () => bySlot('conversation.composer.dock')({ sessionId: 's1' })

  /** Arm a sidebar session row and drop it on the composer. */
  const dragSession = id => {
    const row = window.document.createElement('div')
    row.setAttribute('data-row-key', `session:${id}`)
    row.setAttribute('draggable', 'true')
    row.textContent = TITLES[id]
    window.document.body.append(row)
    fire(row, 'dragstart', transfer([], {}, 'move'))
    return fire(
      window.document.getElementById('card'),
      'drop',
      transfer(['text/plain'], { 'text/plain': `session:${id}` }),
    )
  }

  /** Arm a right-panel file-tree row and drop it on the composer. */
  const dragPath = (path, directory) => {
    const row = window.document.createElement('div')
    row.setAttribute('data-files-path', path)
    row.setAttribute('data-files-entry', directory ? 'directory' : 'file')
    row.textContent = path
    window.document.body.append(row)
    row.dispatchEvent(new window.Event('pointerdown', { bubbles: true }))
    fire(row, 'dragstart', transfer([], {}, 'move'))
    const drop = fire(
      window.document.getElementById('card'),
      'drop',
      transfer(['text/plain'], { 'text/plain': path }),
    )
    return { row, drop }
  }

  /** Render reference chips in document order plus the matching projection. */
  const setChips = (occurrences, labels) => {
    setProjection('s1', { draft: '', draftRev: 1, occurrences, phase: 'plain' })
    const dock = window.document.getElementById('dock')
    while (dock.firstChild !== null) dock.removeChild(dock.firstChild)
    return labels.map(label => {
      const chip = window.document.createElement('span')
      chip.setAttribute('data-composer-chip', 'reference')
      chip.textContent = label
      dock.append(chip)
      return chip
    })
  }

  return {
    window,
    document: window.document,
    calls,
    bySlot,
    bySlotId,
    hudNode,
    hudText,
    mount,
    transfer,
    fire,
    click,
    dragSession,
    dragPath,
    setChips,
    setDraft: next => setProjection('s1', next),
    setDraftFor: setProjection,
    getDraft: (id = 's1') => projections.get(id),
    setCanInsert: value => { canInsert = value },
    failAddReferences: count => { failAddReferences = count },
    triggerSources,
    openedSessions,
    candidateCalls,
    plugin,
    contributions: services.contributions,
    slotRegistrations,
  }
}

// 1. A sidebar session row becomes the native reference chip.
{
  const env = await activate()
  env.mount()
  const drop = env.dragSession('s2')
  assert.equal(drop.defaultPrevented, true, 'drop is claimed')
  assert.equal(env.calls.insertQuote.length, 0, 'the modern channel needs no quote fallback')
  assert.equal(env.calls.addReferences.length, 1)
  const { id, chips } = env.calls.addReferences[0]
  assert.equal(id, 's1', 'inserted into the visible conversation')
  assert.equal(chips.length, 1)
  const chip = chips[0]
  assert.equal(chip.source, 'reference', 'the shipped source keeps drafts sendable after uninstall')
  assert.equal(chip.appearance, 'session')
  assert.equal(chip.label, 'Beta')
  assert.equal(chip.ref, mentionOf('s2'), 'canonical mention')
  assert.equal(chip.clipboardText, chip.ref)
  assert.equal(env.getDraft().draft, `${mentionOf('s2')} `, 'the host appends the trailing separator')
  assert.equal(env.calls.focus, 1, 'composer focused')
}

// 2. The claimed effect follows what the source allows.
{
  const env = await activate()
  env.mount()
  const link = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'link'))
  assert.equal(link.dataTransfer.dropEffect, 'link', 'link sources stay link')
  const none = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'none'))
  assert.equal(none.defaultPrevented, false, 'a refusing source is never claimed')
  const move = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'move'))
  assert.equal(move.defaultPrevented, true, 'dragover is claimed')
  assert.equal(move.dataTransfer.dropEffect, 'move', 'a move-only source keeps its allowed effect')
}

// 3. A session dropped behind typed draft text relies on the host's separator.
{
  const env = await activate()
  env.mount()
  env.setDraft({ draft: 'hello', draftRev: 4, occurrences: [], phase: 'plain' })
  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 1)
  assert.equal(env.calls.addReferences[0].chips[0].ref, mentionOf('s2'))
  assert.equal(env.getDraft().draft, `hello ${mentionOf('s2')} `,
    'the stub host adds the leading space itself; the plugin never inserts raw text')
}

// 4. A selected draft passage survives the reference insertion untouched.
{
  const env = await activate()
  env.mount()
  const draft = 'before "quoted" after'
  env.setDraft({
    draft,
    draftRev: 5,
    occurrences: [],
    phase: 'plain',
    selection: { start: draft.indexOf('"'), end: draft.indexOf('"') + '"quoted"'.length },
  })
  env.dragSession('s2')
  const after = env.getDraft()
  assert.equal(after.draft, `before "quoted" ${mentionOf('s2')}  after`,
    'the selected text stays and the chip lands at the end of the selection')
  assert.ok(after.draft.includes('"quoted"'), 'the original selection is never replaced')
  assert.equal(after.occurrences.length, 1)
  assert.equal(env.calls.addReferences[0].chips[0].appearance, 'session')
}

// 5. Selection drag -> fenced quote.
{
  const env = await activate()
  env.mount()
  const selection = 'const value = 1\nreturn value'
  env.window.getSelection = () => ({ toString: () => selection })
  env.fire(env.document.getElementById('plain'), 'dragstart', env.transfer(['text/plain']))
  env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain']))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': selection }))
  assert.equal(env.calls.insertQuote.length, 1)
  assert.equal(env.calls.insertQuote[0].text, '```\n' + selection + '\n```', 'code is fenced')
  assert.equal(env.calls.insertQuote[0].summary.label, 'chip.selection')
}

// 6. External text drop with no dragstart in the page.
{
  const env = await activate({ enabled: true, maxChars: 4000, fencedCode: true })
  env.mount()
  const over = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain']))
  assert.equal(over.dataTransfer.dropEffect, 'copy', 'a copy-capable source keeps copy')
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'loose words' }))
  assert.equal(env.calls.insertQuote.length, 1)
  assert.equal(env.calls.insertQuote[0].text, 'loose words', 'plain text is not fenced')
}

// 7. A drag that starts inside the composer keeps native behaviour.
{
  const env = await activate()
  env.mount()
  env.window.getSelection = () => ({ toString: () => 'draft words' })
  env.fire(env.document.getElementById('msg'), 'dragstart', env.transfer(['text/plain']))
  const over = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain']))
  assert.equal(over.defaultPrevented, false, 'internal drag is untouched')
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'draft words' }))
  assert.equal(env.calls.insertQuote.length, 0)
}

// 8. File drags stay with the attachment pipeline.
{
  const env = await activate()
  env.mount()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer(['Files']))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['Files']))
  assert.equal(env.calls.addReferences.length + env.calls.insertQuote.length, 0)
}

// 9. A fourth distinct session is refused by the Host's own limit.
{
  const env = await activate()
  env.mount()
  env.setDraft({
    draft: [mentionOf('s2'), mentionOf('s3'), mentionOf('s4')].join(' '),
    draftRev: 2, occurrences: [], phase: 'plain',
  })
  env.dragSession('s5')
  assert.equal(env.calls.addReferences.length, 0, 'limit holds')
  assert.equal(env.hudText(), 'notify.limit:{"count":3}')
  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 0, 'duplicate is not re-added')
  assert.equal(env.hudText(), 'notify.duplicate')
}

// 10. Dropping the conversation onto itself is refused.
{
  const env = await activate()
  env.mount()
  env.dragSession('s1')
  assert.equal(env.calls.addReferences.length, 0)
  assert.equal(env.hudText(), 'notify.self')
}

// 11. A busy composer refuses the insert.
{
  const env = await activate()
  env.mount()
  env.setDraft({ draft: '', draftRev: 3, occurrences: [], phase: 'sending' })
  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 0)
  assert.equal(env.hudText(), 'notify.busy')
}

// 12. Over-long selections are truncated at the configured limit.
{
  const env = await activate({ enabled: true, maxChars: 200, fencedCode: false })
  env.mount()
  const long = 'x'.repeat(300)
  env.window.getSelection = () => ({ toString: () => long })
  env.fire(env.document.getElementById('plain'), 'dragstart', env.transfer(['text/plain']))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': long }))
  assert.equal(env.calls.insertQuote[0].text.length, 200)
  assert.equal(env.calls.notify.length, 0, 'truncation rides the chip, not a notice')
}

// 13. The switch turns the whole gesture off.
{
  const env = await activate({ enabled: false, maxChars: 4000, fencedCode: true })
  env.mount()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer([], {}))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.addReferences.length + env.calls.insertQuote.length, 0)
}

// 14. Consecutive inserts keep the occurrence projection in sync and dedupe.
{
  const env = await activate()
  env.mount()
  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 1)
  assert.equal(env.getDraft().occurrences.length, 1)
  assert.ok(env.getDraft().draft.includes(mentionOf('s2')), 'the chip placeholder is in the draft')
  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 1, 'the durable occurrence blocks a second chip')
  assert.equal(env.hudText(), 'notify.duplicate')
  env.dragSession('s3')
  assert.equal(env.calls.addReferences.length, 2)
  assert.deepEqual(env.getDraft().occurrences.map(item => item.ref), [mentionOf('s2'), mentionOf('s3')],
    'occurrences follow the chips actually inserted')
}

// 15. Right-click action mirrors the drag, and the settings page mounts.
{
  const env = await activate()
  env.mount()
  assert.equal(env.contributions.length, 1, 'one session-menu contribution')
  const contribution = env.contributions[0]
  assert.equal(contribution.target, 'session')
  const actions = contribution.resolve({ sessionId: 's2', displayTitle: 'Beta' })
  assert.equal(actions[0].label, 'menu.addSession')
  assert.equal(actions[0].id, 'add-to-current-conversation')
  actions[0].run()
  assert.equal(env.calls.addReferences[0].id, 's1')
  assert.equal(env.calls.addReferences[0].chips[0].ref, mentionOf('s2'))
  assert.deepEqual(contribution.resolve({ sessionId: 's1', displayTitle: 'Alpha' }), [], 'no action for the current session')
  assert.equal(actions[0].icon.key, 'drag-context.session')
  const page = env.bySlot('settings.section')({ close() {} })
  assert.equal(page.props.className, 'dc-settings')
  assert.deepEqual(env.slotRegistrations.map(row => row.name).sort(),
    ['contextMenu.icon', 'conversation.chat.assistant-actions', 'conversation.composer.dock',
      'settings.section', 'settings.section.icon', 'shell.overlay', 'shell.overlay'])
}

// 16. Settings persisted in the browser are read back on activation.
{
  const env = await activate({ enabled: false, maxChars: 900, fencedCode: false })
  const page = env.bySlot('settings.section')({ close() {} })
  const rows = page.children
  assert.equal(rows[1].children[1].props['aria-checked'], false, 'enabled off is reflected')
  assert.equal(rows[2].children[1].props.value, '900', 'limit is reflected')
  assert.equal(rows[3].children[1].props['aria-checked'], false, 'fence off is reflected')
}

// 17. The pre-use tip retires after the first context lands.
{
  const env = await activate()
  const Dock = env.bySlot('conversation.composer.dock')
  const idle = Dock({ sessionId: 's1', inputActions: null })
  const findClass = (node, className) => {
    if (node === null || typeof node !== 'object') return undefined
    if (node.props !== undefined && node.props.className === className) return node
    for (const child of node.children ?? []) {
      const found = findClass(child, className)
      if (found !== undefined) return found
    }
    return undefined
  }
  assert.ok(findClass(idle, 'dc-tip') !== undefined, 'the tip is shown before the first drop')
  assert.ok(findClass(idle, 'dc-add') !== undefined, 'the dock offers the session picker button')
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'loose words' }))
  const after = Dock({ sessionId: 's1', inputActions: null })
  assert.equal(findClass(after, 'dc-tip'), undefined, 'the tip retires after the first successful context')
  const cancelled = await activate()
  const Dock2 = cancelled.bySlot('conversation.composer.dock')
  Dock2({ sessionId: 's1', inputActions: null })
  cancelled.fire(cancelled.document.getElementById('row'), 'dragstart', cancelled.transfer([], {}, 'move'))
  cancelled.fire(cancelled.document.getElementById('card'), 'dragover', cancelled.transfer(['text/plain'], undefined, 'move'))
  const midDrag = Dock2({ sessionId: 's1', inputActions: null })
  const hiddenTip = findClass(midDrag, 'dc-tip dc-tip-hidden')
  assert.ok(hiddenTip !== undefined, 'the tip keeps its line while dragging')
  cancelled.window.dispatchEvent(new cancelled.window.Event('dragend'))
  const settled = Dock2({ sessionId: 's1', inputActions: null })
  assert.equal(findClass(settled, 'dc-tip'), undefined, 'a settled drag retires the tip')
}

// 18. The reset control is inert at defaults and reports a reset.
{
  const env = await activate()
  const page = env.bySlot('settings.section')({ close() {} })
  const actions = page.children.at(-1)
  assert.equal(actions.children[0].props.disabled, true, 'reset disabled at defaults')
  assert.equal(actions.children[1].props.role, 'status', 'status line is announced')
  const custom = await activate({ enabled: true, maxChars: 900, fencedCode: false })
  const customPage = custom.bySlot('settings.section')({ close() {} })
  assert.equal(customPage.children.at(-1).children[0].props.disabled, false, 'reset enabled once a value differs')
}

// 19. The host's persistent info notice is never used: status is transient.
{
  const env = await activate()
  env.mount()
  env.dragSession('s2')
  assert.equal(env.calls.notify.length, 0, 'no composer notice is written')
  const hud = env.hudNode()
  assert.equal(hud.props.className, 'dc-toast', 'the status line is this plugin own surface')
  assert.equal(hud.props.role, 'status', 'an addition is announced politely')
  assert.equal(env.hudText(), 'notify.sessionAdded:{"title":"Beta"}')
}

// 20. A selection dragged out of the transcript carries its turn.
{
  const env = await activate()
  env.mount()
  env.window.getSelection = () => ({ toString: () => 'answer text' })
  env.fire(env.document.getElementById('answer'), 'dragstart', env.transfer(['text/plain']))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'answer text' }))
  assert.equal(env.calls.insertQuote[0].summary.title,
    'provenance.turnRole:{"turn":12,"role":"provenance.assistant"}', 'the chip names its turn and side')
  assert.equal(env.calls.insertQuote[0].summary.detail, 'chip.chars:{"count":11}')
}

// 21. The picker loads candidates for its own conversation.
{
  const env = await activate()
  env.mount()
  const rows = await env.plugin.feature.loadCandidates('s1', 'be')
  assert.equal(rows.length, 3)
  assert.deepEqual(env.candidateCalls[0], { agentId: 's1', query: 'be' })
}

// 22. Truncation is reported on the chip, not in a notice.
{
  const env = await activate({ enabled: true, maxChars: 200, fencedCode: false })
  env.mount()
  const long = 'y'.repeat(260)
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': long }))
  assert.equal(env.calls.insertQuote[0].text.length, 200)
  assert.equal(env.calls.insertQuote[0].summary.detail, 'chip.chars:{"count":200} · chip.truncated')
  assert.equal(env.calls.notify.length, 0)
}

// 23. The assistant action row offers the whole answer.
{
  const env = await activate()
  env.mount()
  const Action = env.bySlot('conversation.chat.assistant-actions')
  const nodes = [{
    kind: 'assistant', messageId: 'm1', turn: 7,
    blocks: [
      { kind: 'reasoning', text: 'thinking' },
      { kind: 'text', text: 'answer ' },
      { kind: 'tool-call', callId: 'c1', name: 'read', argsRaw: '{}' },
      { kind: 'text', text: 'body' },
    ],
  }]
  const button = Action({ messageId: 'm1', sessionId: 's1', useChat: selector => selector({ legacy: { nodes } }) })
  assert.ok(button !== null, 'the handle renders for a settled answer')
  assert.equal(button.props['data-dc-message'], JSON.stringify({ v: 1, text: 'answer body', turn: 7 }),
    'only text blocks join, in order')
  button.props.onClick()
  assert.equal(env.calls.insertQuote[0].text, 'answer body', 'the whole answer becomes the payload')
  assert.equal(env.calls.insertQuote[0].summary.title,
    'provenance.turnRole:{"turn":7,"role":"provenance.assistant"}')
  assert.equal(env.hudText(), 'notify.answerAdded')
  const missing = Action({ messageId: 'nope', sessionId: 's1', useChat: selector => selector({ legacy: { nodes } }) })
  assert.equal(missing, null, 'no handle when the window holds no such message')
}

// 24. The handle can be dragged onto the composer.
{
  const env = await activate()
  env.mount()
  const Action = env.bySlot('conversation.chat.assistant-actions')
  const nodes = [{ kind: 'assistant', messageId: 'm1', turn: 4, blocks: [{ kind: 'text', text: 'dragged answer' }] }]
  const button = Action({ messageId: 'm1', sessionId: 's1', useChat: selector => selector({ legacy: { nodes } }) })
  const handle = env.document.createElement('button')
  handle.setAttribute('data-dc-message', button.props['data-dc-message'])
  env.document.getElementById('plain').append(handle)
  const data = new Map()
  const transfer = {
    types: ['application/x-dsh-drag-context-message', 'text/plain'],
    effectAllowed: 'copy',
    dropEffect: 'none',
    setData: (type, value) => { data.set(type, value) },
    getData: type => data.get(type) ?? '',
  }
  data.set('application/x-dsh-drag-context-message', button.props['data-dc-message'])
  env.fire(handle, 'dragstart', transfer)
  const over = env.fire(env.document.getElementById('card'), 'dragover', transfer)
  assert.equal(over.defaultPrevented, true, 'a whole-answer drag is claimed')
  assert.equal(over.dataTransfer.dropEffect, 'copy')
  env.fire(env.document.getElementById('card'), 'drop', transfer)
  assert.equal(env.calls.insertQuote[0].text, 'dragged answer')
  assert.equal(env.calls.insertQuote[0].summary.detail, 'chip.chars:{"count":14}')
}

// 25. A batch of sessions reports once and respects the Host limit.
{
  const env = await activate()
  env.mount()
  env.plugin.feature.addSessions('s1', ['s2', 's3'])
  assert.equal(env.calls.addReferences.length, 2, 'both sessions land')
  assert.equal(env.hudText(), 'notify.sessionsAdded:{"count":2}')

  const full = await activate()
  full.mount()
  full.setDraft({
    draft: [mentionOf('s2'), mentionOf('s3'), mentionOf('s4')].join(' '),
    draftRev: 2, occurrences: [], phase: 'plain',
  })
  full.plugin.feature.addSessions('s1', ['s5'])
  assert.equal(full.calls.addReferences.length, 0)
  assert.equal(full.hudText(), 'notify.limit:{"count":3}')

  const mixed = await activate()
  mixed.mount()
  mixed.setDraft({ draft: mentionOf('s2'), draftRev: 2, occurrences: [], phase: 'plain' })
  mixed.plugin.feature.addSessions('s1', ['s2', 's3'])
  assert.equal(mixed.calls.addReferences.length, 1, 'the duplicate is skipped, the new one lands')
  assert.equal(mixed.hudText(), 'notify.partialAdded:{"added":1,"skipped":1}')
}

// 26. A drop outside the composer hints; a stray external drop stays silent.
{
  const env = await activate()
  env.mount()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer([], {}, 'move'))
  env.fire(env.document.getElementById('plain'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.addReferences.length + env.calls.insertQuote.length, 0, 'nothing landed')
  assert.equal(env.hudText(), 'notify.dropOutside', 'the armed drag earns a hint')

  const external = await activate()
  external.mount()
  external.fire(external.document.getElementById('plain'), 'drop', external.transfer(['text/plain'], { 'text/plain': 'loose words' }))
  assert.equal(external.hudText(), null, 'a stray drop is never announced')
}

// 27. A session chip opens the session its occurrence ref names, never its label.
{
  const env = await activate()
  env.mount()
  const chips = env.setChips([
    { ref: mentionOf('s6'), appearance: 'session', label: 'Twin' },
    { ref: mentionOf('s7'), appearance: 'session', label: 'Twin' },
  ], ['Twin', 'Twin'])
  env.click(chips[0])
  assert.deepEqual(env.openedSessions, ['s6'], 'the first occurrence wins')
  env.click(chips[1])
  assert.deepEqual(env.openedSessions, ['s6', 's7'],
    'two sessions sharing a display title still open their own id')
}

// 28. A file/folder chip that happens to show a session title is not a session.
{
  const env = await activate()
  env.mount()
  const [fileChip] = env.setChips([{ ref: '@src/main.ts', appearance: 'file', label: 'Alpha' }], ['Alpha'])
  env.click(fileChip)
  assert.deepEqual(env.openedSessions, [], 'a file appearance never opens a conversation')
  const [folderChip] = env.setChips([{ ref: '@docs/', appearance: 'folder', label: 'Alpha' }], ['Alpha'])
  env.click(folderChip)
  assert.deepEqual(env.openedSessions, [], 'a folder appearance never opens a conversation')
}

// 29. Without a matching occurrence a chip click never guesses.
{
  const env = await activate()
  env.mount()
  const [missing] = env.setChips([], ['Alpha'])
  env.click(missing)
  assert.deepEqual(env.openedSessions, [], 'no projection occurrence means no navigation')

  const [tagged] = env.setChips([{ ref: mentionOf('s2'), appearance: 'session' }], ['Alpha'])
  tagged.setAttribute('data-dc-session', 's4')
  env.click(tagged)
  assert.deepEqual(env.openedSessions, ['s2'], 'the durable ref wins over any title or legacy tag')

  const [mislabeled] = env.setChips([{ ref: mentionOf('s3'), appearance: 'file' }], ['Alpha'])
  env.click(mislabeled)
  assert.deepEqual(env.openedSessions, ['s2'], 'a session mention behind a non-session appearance stays inert')

  const [malformed] = env.setChips([{ ref: 'dsh-session:not-a-mention', appearance: 'session' }], ['Alpha'])
  env.click(malformed)
  assert.deepEqual(env.openedSessions, ['s2'], 'a ref without the canonical mention shape is ignored')
}

// 30. Clicking a quote with a turn summary brings that turn into view.
{
  const env = await activate()
  env.mount()
  const turn = env.document.getElementById('turn-12')
  let scrolled = 0
  turn.scrollIntoView = () => { scrolled += 1 }
  const quote = env.document.createElement('span')
  quote.setAttribute('data-quote-preview', '')
  const text = env.document.createElement('span')
  text.setAttribute('data-quote-preview-text', '')
  text.textContent = '第 12 轮 · 助手 answer text'
  quote.append(text)
  env.document.getElementById('dock').append(quote)
  env.click(quote)
  assert.equal(scrolled, 1, 'the turn is scrolled into view')
  assert.ok(turn.classList.contains('dc-jump'), 'and outlined briefly')
}

// 31. A quote naming an unloaded turn reports it instead of jumping nowhere.
{
  const env = await activate()
  env.mount()
  const quote = env.document.createElement('span')
  quote.setAttribute('data-quote-preview', '')
  const text = env.document.createElement('span')
  text.setAttribute('data-quote-preview-text', '')
  text.textContent = '第 99 轮 · 助手 answer text'
  quote.append(text)
  env.document.getElementById('dock').append(quote)
  env.click(quote)
  assert.equal(env.hudText(), 'notify.turnNotLoaded')
}

// 32. File-tree rows drop as file/folder references with the shipped grammar.
{
  const env = await activate()
  env.mount()
  const plain = env.dragPath('src/main.ts', false)
  assert.equal(plain.row.getAttribute('draggable'), 'true', 'the row becomes a drag source')
  assert.equal(plain.drop.defaultPrevented, true, 'the drop is claimed')
  const fileChip = env.calls.addReferences.at(-1).chips[0]
  assert.equal(fileChip.source, 'reference', 'the shipped file source')
  assert.equal(fileChip.appearance, 'file')
  assert.equal(fileChip.ref, '@src/main.ts')
  assert.equal(fileChip.label, 'main.ts')
  assert.equal(fileChip.clipboardText, '@src/main.ts')
  assert.equal(env.hudText(), 'notify.pathAdded:{"name":"main.ts"}')

  env.dragPath('docs/notes', true)
  const folderChip = env.calls.addReferences.at(-1).chips[0]
  assert.equal(folderChip.appearance, 'folder')
  assert.equal(folderChip.ref, '@docs/notes/')
  assert.equal(folderChip.label, 'notes/')

  env.dragPath('docs/a b.md', false)
  assert.equal(env.calls.addReferences.at(-1).chips[0].ref, '@"docs/a b.md"', 'whitespace uses the quoted grammar')

  // A directory keeps the quoted form open: the host grammar wants @"dir/.
  env.dragPath('docs/a b', true)
  const spacedFolder = env.calls.addReferences.at(-1).chips[0]
  assert.equal(spacedFolder.ref, '@"docs/a b/')
  assert.equal(spacedFolder.label, 'a b/')
  assert.equal(spacedFolder.appearance, 'folder')
  assert.equal(env.calls.focus, 4, 'every accepted path focuses the composer')
}

// 33. A path the mention grammar cannot represent is refused, never inserted.
{
  const env = await activate()
  env.mount()
  const { drop } = env.dragPath('a"b.txt', false)
  assert.equal(drop.defaultPrevented, true, 'the drop is still claimed')
  assert.equal(env.calls.addReferences.length, 0, 'nothing is inserted')
  assert.equal(env.calls.insertQuote.length, 0, 'and no quote fallback is written')
  assert.equal(env.hudText(), 'notify.pathUnsupported')
  assert.equal(env.hudNode().props.role, 'alert', 'the rejection is announced assertively')
  assert.equal(env.calls.focus, 0)
}

// 34. An older host without addReferences falls back to a quote carrying the mention.
{
  const env = await activate(undefined, { addReferences: false })
  env.mount()
  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 0)
  assert.equal(env.calls.insertQuote.length, 1)
  assert.equal(env.calls.insertQuote[0].text, mentionOf('s2'), 'the canonical mention survives as message text')
  assert.deepEqual(env.calls.insertQuote[0].summary, {
    label: 'chip.session', title: 'Beta', body: 'Beta',
  })
  assert.equal(env.hudText(), 'notify.sessionAdded:{"title":"Beta"}')
  assert.equal(env.calls.focus, 1)

  env.dragPath('src/main.ts', false)
  assert.equal(env.calls.insertQuote.length, 2)
  assert.equal(env.calls.insertQuote[1].text, '@src/main.ts')
  assert.deepEqual(env.calls.insertQuote[1].summary, {
    label: 'chip.file', title: 'src/main.ts', body: 'main.ts',
  })
}

// 35. A refused reference channel is a refusal, not a cue to quote.
{
  const env = await activate(undefined, { canInsertReferences: false })
  env.mount()
  env.dragPath('src/main.ts', false)
  assert.equal(env.calls.addReferences.length, 0, 'addReferences is never reached')
  assert.equal(env.calls.insertQuote.length, 0, 'a refused channel never falls back to a quote')
  assert.equal(env.hudText(), 'notify.busy')
  assert.equal(env.hudNode().props.role, 'alert')

  env.dragSession('s2')
  assert.equal(env.calls.addReferences.length, 0)
  assert.equal(env.calls.insertQuote.length, 0)
  assert.equal(env.hudText(), 'notify.busy', 'a refused session insert reports the busy composer')

  // The stub switch is live: once the host channel opens again, chips land.
  env.setCanInsert(true)
  env.dragSession('s3')
  assert.equal(env.calls.addReferences.length, 1, 'the channel is consulted on every insert')
  assert.equal(env.hudText(), 'notify.sessionAdded:{"title":"Gamma"}')

  const failing = await activate()
  failing.mount()
  failing.failAddReferences(1)
  failing.dragPath('src/main.ts', false)
  assert.equal(failing.calls.addReferences.length, 0)
  assert.equal(failing.calls.insertQuote.length, 0)
  assert.equal(failing.hudText(), 'notify.busy', 'a false return from addReferences is a busy composer')
}

// 36. A selection dragged out of another conversation keeps its source, not a turn.
{
  const env = await activate()
  env.mount()
  const pane = env.document.createElement('div')
  pane.setAttribute('data-conversation-session', 's4')
  pane.innerHTML = '<div data-chat-turn="12" data-chat-flow-kind="assistant"><p class="src">source answer</p></div>'
  env.document.body.append(pane)
  let scrolled = 0
  env.document.getElementById('turn-12').scrollIntoView = () => { scrolled += 1 }
  env.window.getSelection = () => ({ toString: () => 'source answer' })
  env.fire(pane.querySelector('.src'), 'dragstart', env.transfer(['text/plain']))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'source answer' }))
  const summary = env.calls.insertQuote[0].summary
  assert.equal(summary.title, 'Delta · chip.selection',
    'the source session replaces the turn the target transcript cannot resolve')
  assert.equal(/第\s*\d+\s*轮|Turn\s+\d+/u.test(summary.title), false, 'no target-turn claim')
  const quote = env.document.createElement('span')
  quote.setAttribute('data-quote-preview', '')
  const text = env.document.createElement('span')
  text.setAttribute('data-quote-preview-text', '')
  text.textContent = summary.title
  quote.append(text)
  env.document.getElementById('dock').append(quote)
  env.click(quote)
  assert.equal(scrolled, 0, 'a cross-session quote never jumps to a same-numbered turn')
}

// 37. Split view: the quote jumps inside its own pane only.
{
  const env = await activate()
  const buildPane = sessionId => {
    const pane = env.document.createElement('div')
    pane.setAttribute('data-conversation-session', sessionId)
    const card = env.document.createElement('div')
    card.setAttribute('data-composer-card', '')
    const quote = env.document.createElement('span')
    quote.setAttribute('data-quote-preview', '')
    const text = env.document.createElement('span')
    text.setAttribute('data-quote-preview-text', '')
    text.textContent = '第 12 轮 · 助手'
    quote.append(text)
    card.append(quote)
    const turn = env.document.createElement('div')
    turn.setAttribute('data-chat-turn', '12')
    turn.setAttribute('data-chat-flow-kind', 'assistant')
    pane.append(card, turn)
    env.document.body.append(pane)
    const scrolls = { count: 0 }
    turn.scrollIntoView = () => { scrolls.count += 1 }
    return { pane, card, quote, turn, scrolls }
  }
  const left = buildPane('s1')
  const right = buildPane('s4')
  let outside = 0
  env.document.getElementById('turn-12').scrollIntoView = () => { outside += 1 }
  env.click(left.quote)
  assert.equal(left.scrolls.count, 1, 'the quote jumps inside its own pane')
  assert.equal(right.scrolls.count, 0, 'the other split pane keeps its same-numbered turn untouched')
  assert.equal(outside, 0, 'the document-wide transcript is never searched')
  assert.ok(left.turn.classList.contains('dc-jump'))
  assert.equal(right.turn.classList.contains('dc-jump'), false)
}

// 38. The plugin ships its stylesheet with the plugin, not with a mounted panel.
{
  const env = await activate()
  const style = env.document.head.querySelector('style[data-drag-context-style]')
  assert.ok(style !== null, 'the stylesheet lives in the document from activation on')
  assert.ok(style.textContent.includes('.dc-toast'), 'including the status line')
  assert.equal(env.bySlotId('drag-context.drop-target')(), null,
    'the frame-level drop outline is registered and idle before a drag')
}

// 39. The new-session hero composer takes a drop although the host mounts no dock there.
{
  const env = await activate()
  env.document.getElementById('wrapper').setAttribute('data-conversation-session', 's1')
  // No env.mount(): conversation.composer.dock is absent in the hero phase.
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer([], {}, 'move'))
  const over = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'move'))
  assert.equal(over.defaultPrevented, true, 'the hero composer is a drop target')
  const drop = env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(drop.defaultPrevented, true, 'the drop is claimed')
  assert.equal(env.calls.addReferences.length, 1, 'the chip lands in the blank session')
  assert.equal(env.calls.addReferences[0].id, 's1', 'resolved from the host conversation marker')
  assert.equal(env.hudText(), 'notify.sessionAdded:{"title":"Beta"}')
}

// 40. A composer with no conversation yet explains the prerequisite prominently.
{
  const env = await activate()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer([], {}, 'move'))
  env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'move'))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.addReferences.length + env.calls.insertQuote.length, 0, 'nothing landed')
  assert.equal(env.hudText(), 'notify.noSession')
  const hud = env.hudNode()
  assert.equal(hud.props.role, 'alert', 'a refusal is announced assertively')
  assert.equal(hud.children[0].props.className, 'dc-toast-icon', 'and carries a warning glyph')
}

console.log('all drag-context behaviour checks passed')
