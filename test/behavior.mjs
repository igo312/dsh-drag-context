/**
 * Behaviour harness for dsh-drag-context/client.js.
 * Drives the real gesture code in jsdom with a stubbed React and stubbed
 * composer/session services, so every assertion exercises shipped code.
 */
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// jsdom is not a dependency of this bundle; point DSH_CHECKOUT at a checkout
// or installation that has it (the DSH repo root works).
const checkoutRoot = process.env.DSH_CHECKOUT ?? '/home/keke/software/deepseek-harness'
const requireFromCheckout = createRequire(`${checkoutRoot}/package.json`)
const { JSDOM } = requireFromCheckout('jsdom')

const CLIENT_PATH = new URL('../client.js', import.meta.url).pathname
const source = readFileSync(CLIENT_PATH, 'utf8')
const TITLES = { s1: 'Alpha', s2: 'Beta', s3: 'Gamma', s4: 'Delta', s5: 'Epsilon' }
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

async function activate(settings) {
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

  const calls = { insertReference: [], insertQuote: [], notify: [], focus: 0, insertText: [] }
  const sessionsById = Object.fromEntries(Object.entries(TITLES).map(([id, displayTitle]) => [id, { id, displayTitle }]))
  let draft = { draft: '', draftRev: 1, occurrences: [], phase: 'plain' }
  let failReferences = 0
  let caret = 0

  const inputFor = id => ({
    state: { getSnapshot: () => draft, subscribe: () => () => {} },
    insertReference: (chip, span) => {
      if (failReferences > 0) { failReferences -= 1; return false }
      calls.insertReference.push({ id, chip, span })
      draft = { ...draft, draftRev: draft.draftRev + 1 }
      return true
    },
    insertQuote: (text, summary) => { calls.insertQuote.push({ id, text, summary }); return true },
    notify: (level, text) => { calls.notify.push({ id, level, text }) },
    focus: () => { calls.focus += 1 },
  })

  const actions = {
    insertText: (text, span) => {
      calls.insertText.push({ text, span })
      draft = { ...draft, draft: draft.draft + text, draftRev: draft.draftRev + 1 }
      return true
    },
    captureInsertion: () => ({ start: caret, end: caret, draftRev: draft.draftRev }),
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
  const bySlot = key => {
    const row = slotRegistrations.find(entry => entry.name === key)
    assert.ok(row !== undefined, `registered into ${key}`)
    return row.component
  }
  const mount = () => bySlot('conversation.composer.dock')({ sessionId: 's1', inputActions: actions })

  return {
    window, document: window.document, calls, bySlot, mount, transfer, fire,
    triggerSources, openedSessions, candidateCalls, plugin,
    contributions: services.contributions,
    slotRegistrations,
    setDraft: next => { draft = { ...next } },
    getDraft: () => draft,
    failReferences: count => { failReferences = count },
    setCaret: offset => { caret = offset },
  }
}

// 1. Session row -> native reference chip in an empty draft.
{
  const env = await activate()
  env.mount()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer([], {}, 'move'))
  const over = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'move'))
  assert.equal(over.defaultPrevented, true, 'dragover is claimed')
  assert.equal(over.dataTransfer.dropEffect, 'move', 'a move-only source keeps its allowed effect')
  const drop = env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(drop.defaultPrevented, true, 'drop is claimed')
  assert.equal(env.calls.insertText.length, 0, 'no separator for an empty draft')
  assert.equal(env.calls.insertReference.length, 1)
  const { id, chip, span } = env.calls.insertReference[0]
  assert.equal(id, 's1', 'inserted into the visible conversation')
  assert.equal(chip.source, 'reference', 'the shipped source keeps drafts sendable after uninstall')
  assert.equal(chip.appearance, 'session')
  assert.equal(chip.label, 'Beta')
  assert.equal(chip.ref, mentionOf('s2'), 'canonical mention')
  assert.equal(chip.clipboardText, chip.ref)
  assert.deepEqual(span, { start: 0, end: 0, draftRev: 1 })
  assert.equal(env.calls.focus, 1, 'composer focused')
}

// 1b. The claimed effect follows what the source allows.
{
  const env = await activate()
  env.mount()
  const link = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'link'))
  assert.equal(link.dataTransfer.dropEffect, 'link', 'link sources stay link')
  const none = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain'], undefined, 'none'))
  assert.equal(none.defaultPrevented, false, 'a refusing source is never claimed')
}

// 2. Text already in the draft gets a reserved separator before the chip.
{
  const env = await activate()
  env.mount()
  env.setDraft({ draft: 'hello', draftRev: 4, occurrences: [], phase: 'plain' })
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.insertText.length, 1, 'separator inserted first')
  assert.deepEqual(env.calls.insertText[0].span, { start: 5, end: 5, draftRev: 4 })
  assert.deepEqual(env.calls.insertReference[0].span, { start: 6, end: 6, draftRev: 5 }, 'chip lands after the separator')
}

// 3. A rejected append span falls back to the caret the host guards.
{
  const env = await activate()
  env.mount()
  env.setDraft({ draft: 'hello ]', draftRev: 9, occurrences: [], phase: 'plain' })
  env.setCaret(3)
  env.failReferences(1)
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.insertReference.length, 1, 'second attempt applies')
  assert.deepEqual(env.calls.insertReference[0].span, { start: 3, end: 3, draftRev: 10 })
}

// 4. Selection drag -> fenced quote.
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

// 5. External text drop with no dragstart in the page.
{
  const env = await activate({ enabled: true, maxChars: 4000, fencedCode: true })
  env.mount()
  const over = env.fire(env.document.getElementById('card'), 'dragover', env.transfer(['text/plain']))
  assert.equal(over.dataTransfer.dropEffect, 'copy', 'a copy-capable source keeps copy')
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'loose words' }))
  assert.equal(env.calls.insertQuote.length, 1)
  assert.equal(env.calls.insertQuote[0].text, 'loose words', 'plain text is not fenced')
}

// 6. A drag that starts inside the composer keeps native behaviour.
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

// 7. File drags stay with the attachment pipeline.
{
  const env = await activate()
  env.mount()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer(['Files']))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['Files']))
  assert.equal(env.calls.insertReference.length + env.calls.insertQuote.length, 0)
}

// 8. A fourth distinct session is refused by the Host's own limit.
{
  const env = await activate()
  env.mount()
  env.setDraft({
    draft: [mentionOf('s2'), mentionOf('s3'), mentionOf('s4')].join(' '),
    draftRev: 2, occurrences: [], phase: 'plain',
  })
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s5' }))
  assert.equal(env.calls.insertReference.length, 0, 'limit holds')
  assert.equal(env.bySlot('shell.overlay')().children[0], 'notify.limit:{"count":3}')
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.insertReference.length, 0, 'duplicate is not re-added')
  assert.equal(env.bySlot('shell.overlay')().children[0], 'notify.duplicate')
}

// 9. Dropping the conversation onto itself is refused.
{
  const env = await activate()
  env.mount()
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s1' }))
  assert.equal(env.calls.insertReference.length, 0)
  assert.equal(env.bySlot('shell.overlay')().children[0], 'notify.self')
}

// 10. A busy composer refuses the insert.
{
  const env = await activate()
  env.mount()
  env.setDraft({ draft: '', draftRev: 3, occurrences: [], phase: 'sending' })
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.insertReference.length, 0)
  assert.equal(env.bySlot('shell.overlay')().children[0], 'notify.busy')
}

// 11. Over-long selections are truncated at the configured limit.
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

// 12. The switch turns the whole gesture off.
{
  const env = await activate({ enabled: false, maxChars: 4000, fencedCode: true })
  env.mount()
  env.fire(env.document.getElementById('row'), 'dragstart', env.transfer([], {}))
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.insertReference.length + env.calls.insertQuote.length, 0)
}

// 13. Chip-aware append span accounts for existing reference chips.
{
  const env = await activate()
  env.mount()
  const chip = '@[Beta](dsh-session:abc)'
  env.setDraft({ draft: 'hello' + chip, draftRev: 7, occurrences: [{ offset: 5, length: chip.length }], phase: 'plain' })
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s3' }))
  assert.deepEqual(env.calls.insertText[0].span, { start: 6, end: 6, draftRev: 7 }, 'detect projection folds the chip')
  assert.deepEqual(env.calls.insertReference[0].span, { start: 7, end: 7, draftRev: 8 })
}

// 14. Right-click action mirrors the drag, and the settings page mounts.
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
  assert.equal(env.calls.insertReference[0].id, 's1')
  assert.equal(env.calls.insertReference[0].chip.ref, mentionOf('s2'))
  assert.deepEqual(contribution.resolve({ sessionId: 's1', displayTitle: 'Alpha' }), [], 'no action for the current session')
  assert.equal(actions[0].icon.key, 'drag-context.session')
  const page = env.bySlot('settings.section')({ close() {} })
  assert.equal(page.props.className, 'dc-settings')
  assert.deepEqual(env.slotRegistrations.map(row => row.name).sort(),
    ['contextMenu.icon', 'conversation.chat.assistant-actions', 'conversation.composer.dock',
      'settings.section', 'settings.section.icon', 'shell.overlay'])
}

// 15. Settings persisted in the browser are read back on activation.
{
  const env = await activate({ enabled: false, maxChars: 900, fencedCode: false })
  const page = env.bySlot('settings.section')({ close() {} })
  const rows = page.children
  assert.equal(rows[2].children[1].props['aria-checked'], false, 'enabled off is reflected')
  assert.equal(rows[3].children[1].props.value, '900', 'limit is reflected')
  assert.equal(rows[4].children[1].props['aria-checked'], false, 'fence off is reflected')
}

// 16. The pre-use tip retires after the first context lands.
{
  const env = await activate()
  const Dock = env.bySlot('conversation.composer.dock')
  const idle = Dock({ sessionId: 's1', inputActions: {
    insertText: () => true,
    captureInsertion: () => ({ start: 0, end: 0, draftRev: 1 }),
  } })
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

// 17. The reset control is inert at defaults and reports a reset.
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

// 18. The host's persistent info notice is never used: status is transient.
{
  const env = await activate()
  env.mount()
  env.fire(env.document.getElementById('card'), 'drop', env.transfer(['text/plain'], { 'text/plain': 'session:s2' }))
  assert.equal(env.calls.notify.length, 0, 'no composer notice is written')
  const hud = env.bySlot('shell.overlay')()
  assert.equal(hud.props.className, 'dc-toast', 'the status line is this plugin own surface')
  assert.equal(hud.children[0], 'notify.sessionAdded:{"title":"Beta"}')
}

// 19. A selection dragged out of the transcript carries its turn.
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
  assert.equal(env.bySlot('shell.overlay')().children[0], 'notify.answerAdded')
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
  assert.equal(env.calls.insertReference.length, 2, 'both sessions land')
  assert.equal(env.bySlot('shell.overlay')().children[0], 'notify.sessionsAdded:{"count":2}')

  const full = await activate()
  full.mount()
  full.setDraft({
    draft: [mentionOf('s2'), mentionOf('s3'), mentionOf('s4')].join(' '),
    draftRev: 2, occurrences: [], phase: 'plain',
  })
  full.plugin.feature.addSessions('s1', ['s5'])
  assert.equal(full.calls.insertReference.length, 0)
  assert.equal(full.bySlot('shell.overlay')().children[0], 'notify.limit:{"count":3}')

  const mixed = await activate()
  mixed.mount()
  mixed.setDraft({ draft: mentionOf('s2'), draftRev: 2, occurrences: [], phase: 'plain' })
  mixed.plugin.feature.addSessions('s1', ['s2', 's3'])
  assert.equal(mixed.calls.insertReference.length, 1, 'the duplicate is skipped, the new one lands')
  assert.equal(mixed.bySlot('shell.overlay')().children[0], 'notify.partialAdded:{"added":1,"skipped":1}')
}

console.log('all drag-context behaviour checks passed')
