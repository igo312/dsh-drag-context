/**
 * Drag context — the browser half.
 *
 * Two drag gestures land in the composer as atomic chips:
 * - a sidebar session row dropped on the composer becomes the native
 *   `@[title](dsh-session:…)` reference chip (the same chip the `@` picker
 *   mints), so the Host captures that session's snapshot on send;
 * - a text selection dragged anywhere (conversation, sidebar editor, another
 *   application) becomes an atomic quote chip whose payload is the selection.
 *
 * The plugin owns presentation and the gesture only. Session discovery,
 * snapshot capture, chip serialization and send-time expansion stay with the
 * Host and the shipped client packages.
 */
window.__ModuleLoader__.load({
  id: 'dsh-drag-context',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    /** Locale namespace owned by this plugin. */
    const NS = 'drag-context'
    /** Browser-scoped preference key; a Web client half receives no Cordis Config. */
    const SETTINGS_KEY = 'dsh-drag-context.settings.v1'
    /** Set once the first context lands, so the one-time tip retires. */
    const SEEN_KEY = 'dsh-drag-context.seen.v1'
    /** The Host session-reference service refuses more distinct sessions than this. */
    const MAX_SESSION_REFERENCES = 3
    const TEXT_LIMIT_MIN = 200
    const TEXT_LIMIT_MAX = 20000
    /** `ui-file-drag`'s browser transfer token: never ours. */
    const FILE_DRAG_TYPE = 'application/x-dsh-file'
    /** This plugin's own transfer: one whole assistant answer. */
    const MESSAGE_DRAG_TYPE = 'application/x-dsh-drag-context-message'
    /** The composer card and its ambient dock row; both belong to the current Session's composer. */
    const COMPOSER_SELECTOR = '[data-composer-card], [data-composer-dock]'
    /** Icon keys for this plugin's glyphs. */
    const MENU_ICON = 'drag-context.session'

    const DEFAULTS = { enabled: true, maxChars: 4000, fencedCode: true }

    const EN = {
      'menu.addSession': 'Add to current conversation',
      'notify.sessionAdded': 'Added “{title}” as session context.',
      'notify.sessionsAdded': 'Added {count} sessions as context.',
      'notify.partialAdded': 'Added {added}; skipped {skipped} (over the limit or already referenced).',
      'picker.add': 'Add selected',
      'notify.selectionAdded': 'Added the selection as context.',
      'notify.limit': 'A message can reference at most {count} different sessions.',
      'notify.duplicate': 'That session is already referenced in the composer.',
      'notify.self': 'This conversation is already the current one.',
      'notify.busy': 'The composer is busy; try again when it is idle.',
      'notify.failed': 'The context could not be added to the composer.',
      'notify.dropOutside': 'Drop it on the composer to add it as context.',
      'notify.noSession': 'This conversation has not started yet. Pick a workspace and send the first message, then drop the session in.',
      'notify.turnNotLoaded': 'That turn is not loaded in this conversation.',
      'notify.openFailed': 'That conversation could not be opened.',
      'notify.pathAdded': 'Added “{name}” as context.',
      'notify.pathUnsupported': 'That name cannot be written as a file reference.',
      'chip.session': 'Session',
      'chip.selection': 'Selection',
      'chip.file': 'File',
      'chip.selectionTitle': 'Dragged selection',
      'chip.chars': '{count} characters',
      'chip.truncated': 'truncated',
      'provenance.turn': 'Turn {turn}',
      'provenance.you': 'you',
      'provenance.assistant': 'assistant',
      'provenance.turnRole': 'Turn {turn} · {role}',
      'kind.session': 'Session',
      'kind.path': 'File or folder',
      'kind.text': 'Selected text',
      'kind.message': 'Whole answer',
      'answer.add': 'Add the whole answer to the context',
      'notify.answerAdded': 'Added the whole answer as context.',
      'overlay.hint': 'Drag into the composer to add context',
      'overlay.drop': 'Release to add context',
      'dock.tip': 'Drag a session or selected text here to add context',
      'dock.add': 'Add a session as context',
      'picker.title': 'Add a session as context',
      'picker.search': 'Search sessions…',
      'picker.loading': 'Loading sessions…',
      'picker.empty': 'No matching session',
      'picker.failed': 'Could not load sessions',
      'picker.current': 'This workspace',
      'picker.other': 'Another workspace',
      'settings.title': 'Drag context',
      'settings.description': 'Drop a session or selected text into the composer to add it to the current conversation. These preferences are stored in this browser.',
      'settings.enabled': 'Enable drag-to-context',
      'settings.enabledHint': 'Turn off to restore the browser’s default drag behaviour everywhere.',
      'settings.maxChars': 'Selection length limit',
      'settings.maxCharsHint': 'Longer selections are truncated before they reach the composer.',
      'settings.maxCharsInvalid': 'Enter a whole number from 200 to 20000.',
      'settings.fencedCode': 'Wrap code-like selections in a fence',
      'settings.fencedCodeHint': 'Multi-line code is quoted inside a fenced block so the model reads it as code.',
      'settings.reset': 'Reset to defaults',
      'settings.resetDone': 'Defaults restored.',
      'settings.icon': 'Drag context',
    }

    const ZH = {
      'menu.addSession': '加入当前对话',
      'notify.sessionAdded': '已把「{title}」加入为会话上下文。',
      'notify.sessionsAdded': '已加入 {count} 个会话作为上下文。',
      'notify.partialAdded': '已加入 {added} 个，跳过 {skipped} 个（超出上限或已引用）。',
      'picker.add': '加入所选',
      'notify.selectionAdded': '已把选区加入为上下文。',
      'notify.limit': '一条消息最多引用 {count} 个不同会话。',
      'notify.duplicate': '这个会话已经在输入框里引用过了。',
      'notify.self': '这就是当前对话本身。',
      'notify.busy': '输入框正忙，等它空闲后再试。',
      'notify.failed': '没能加入输入框。',
      'notify.dropOutside': '要拖到输入框上才会加入上下文。',
      'notify.noSession': '这条新会话还没开始：先选好工作区并发送第一条消息，再把会话拖进来。',
      'notify.turnNotLoaded': '这一轮还不在当前对话里。',
      'notify.openFailed': '没能打开那个会话。',
      'notify.pathAdded': '已把「{name}」加入为上下文。',
      'notify.pathUnsupported': '这个文件名无法写成文件引用。',
      'chip.session': '会话',
      'chip.selection': '选中文本',
      'chip.file': '文件',
      'chip.selectionTitle': '拖入的选区',
      'chip.chars': '{count} 字',
      'chip.truncated': '已截断',
      'provenance.turn': '第 {turn} 轮',
      'provenance.you': '你',
      'provenance.assistant': '助手',
      'provenance.turnRole': '第 {turn} 轮 · {role}',
      'kind.session': '会话',
      'kind.path': '文件或文件夹',
      'kind.text': '选中文本',
      'kind.message': '整条回答',
      'answer.add': '把整条回答加入上下文',
      'notify.answerAdded': '已把整条回答加入为上下文。',
      'overlay.hint': '拖到输入框内加入上下文',
      'overlay.drop': '松手加入上下文',
      'dock.tip': '把会话或选中的文字拖到这里，加入当前上下文',
      'dock.add': '选择一个会话加入上下文',
      'picker.title': '选择一个会话加入上下文',
      'picker.search': '搜索会话…',
      'picker.loading': '正在读取会话…',
      'picker.empty': '没有匹配的会话',
      'picker.failed': '读取会话失败',
      'picker.current': '当前工作区',
      'picker.other': '其他工作区',
      'settings.title': '拖拽上下文',
      'settings.description': '把会话或选中的文字拖进输入框，作为当前对话的上下文。这些偏好只保存在当前浏览器。',
      'settings.enabled': '启用拖拽加入上下文',
      'settings.enabledHint': '关闭后，所有拖拽都恢复浏览器默认行为。',
      'settings.maxChars': '选区长度上限',
      'settings.maxCharsHint': '超过上限的部分会被截断，不进入输入框。',
      'settings.maxCharsInvalid': '请输入 200 到 20000 之间的整数。',
      'settings.fencedCode': '代码类选区加围栏',
      'settings.fencedCodeHint': '多行代码会放进代码围栏再引用，让模型按代码读。',
      'settings.reset': '恢复默认设置',
      'settings.resetDone': '已恢复默认设置。',
      'settings.icon': '拖拽上下文',
    }

    const STYLE = `
.dc-dock { display: contents; }
.dc-tip {
  margin: 2px 10px 6px; font-size: 12px; line-height: 18px;
  color: var(--dsw-alias-label-tertiary); pointer-events: none;
}
.dc-tip-hidden { visibility: hidden; }
.dc-overlay {
  position: fixed; z-index: 30; pointer-events: none; box-sizing: border-box;
  border: 1.5px dashed var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-panel);
  transition: background-color 120ms ease, border-color 120ms ease;
}
.dc-overlay-over {
  border-color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);
}
.dc-overlay-label {
  position: absolute; top: -8px; left: 16px; transform: translateY(-100%);
  padding: 2px 8px; border-radius: 999px; corner-shape: round;
  font-size: 12px; line-height: 18px; white-space: nowrap;
  color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-1);
  border: .5px solid var(--dsw-alias-border-l2);
}
.dc-overlay-over .dc-overlay-label {
  color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-state-business-primary);
  border-color: transparent;
}
.dc-settings {
  display: flex; flex-direction: column; max-width: 720px; min-width: 0;
  color: var(--dsw-alias-label-primary);
}
.dc-settings-head { display: flex; flex-direction: column; gap: 6px; padding-bottom: 4px; }
.dc-settings-title { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.dc-settings-desc { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary); }
.dc-field { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; padding: 12px 0; }
.dc-field + .dc-field { border-top: .5px solid var(--dsw-alias-border-l2); }
.dc-field-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dc-field-label { font-size: 13px; font-weight: 500; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.dc-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.dc-number {
  box-sizing: border-box; width: 112px; height: 34px; padding: 0 12px; flex: none;
  border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3); font: inherit; font-size: 13px; line-height: 1.5;
  color: var(--dsw-alias-label-primary); text-align: right;
}
.dc-number:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.dc-number[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }
.dc-switch {
  box-sizing: border-box; position: relative; flex: none; width: 36px; height: 20px;
  padding: 2px; border: 0; border-radius: 999px; corner-shape: round;
  background: var(--dsw-alias-border-l3); cursor: pointer;
}
.dc-switch[aria-checked='true'] { background: var(--dsw-alias-brand-primary); }
.dc-switch:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dc-thumb {
  display: block; width: 16px; height: 16px; border-radius: 50%; corner-shape: round;
  background: var(--dsw-alias-switch-thumb); transition: transform 120ms ease;
}
.dc-switch[aria-checked='true'] .dc-thumb {
  background: var(--dsw-alias-label-primary-foreground); transform: translateX(16px);
}
.dc-settings-actions { display: flex; align-items: center; gap: 12px; padding-top: 8px; }
.dc-text-button {
  padding: 0; border: none; background: none; font: inherit; font-size: 12px; line-height: 1.5;
  color: var(--dsw-alias-label-secondary); cursor: pointer; border-radius: var(--dsw-radius-sm);
}
.dc-text-button:hover:not(:disabled) { color: var(--dsw-alias-label-primary); }
.dc-text-button:disabled { opacity: .5; cursor: default; }
.dc-text-button:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dc-status { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-success-primary); }
.dc-action {
  display: inline-flex; align-items: center; justify-content: center;
  width: calc(28px + var(--dsh-content-font-delta, 0px));
  height: calc(28px + var(--dsh-content-font-delta, 0px));
  padding: 6px; border: none; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer;
}
.dc-action svg { width: calc(15px + var(--dsh-content-font-delta, 0px)); height: calc(15px + var(--dsh-content-font-delta, 0px)); }
@media (hover: hover) { .dc-action:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); } }
.dc-action:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dc-dock-row { display: flex; align-items: center; gap: 8px; min-width: 0; margin: 2px 10px 6px; }
.dc-dock-row .dc-tip { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-add {
  display: inline-flex; flex: none; align-items: center; justify-content: center;
  width: 22px; height: 22px; padding: 0; border: .5px solid var(--dsw-alias-border-l2);
  border-radius: 999px; corner-shape: round; background: transparent; cursor: pointer;
  color: var(--dsw-alias-label-secondary);
}
.dc-add:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.dc-add:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 2px;
}
.dc-picker {
  position: fixed; z-index: 40; box-sizing: border-box; display: flex; flex-direction: column;
  width: 320px; max-width: calc(100vw - 16px); overflow: hidden;
  border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-overlay); box-shadow: var(--dsw-elevation-panel);
}
.dc-picker-head { padding: 10px 12px 6px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dc-picker-search {
  box-sizing: border-box; width: calc(100% - 24px); height: 30px; margin: 0 12px 8px; padding: 0 10px;
  border: .5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3); font: inherit; font-size: 13px; line-height: 1.5;
  color: var(--dsw-alias-label-primary);
}
.dc-picker-search:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.dc-picker-list { max-height: 280px; overflow-y: auto; padding: 0 4px 6px; }
.dc-picker-row {
  display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box;
  padding: 7px 10px; border: none; border-radius: var(--dsw-radius-md); background: transparent;
  text-align: left; cursor: pointer;
}
.dc-picker-box {
  display: inline-flex; flex: none; align-items: center; justify-content: center;
  width: 14px; height: 14px; border: .5px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-xs); color: var(--dsw-alias-bg-base);
}
.dc-picker-row[data-checked='true'] .dc-picker-box {
  border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary);
}
.dc-picker-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dc-picker-foot {
  display: flex; align-items: center; justify-content: flex-end;
  padding: 6px 10px 10px; border-top: .5px solid var(--dsw-alias-border-l2);
}
.dc-picker-add {
  padding: 4px 12px; border: 1px solid transparent; border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3);
  font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer;
}
.dc-picker-add:disabled { opacity: .4; cursor: default; }
.dc-picker-add:focus-visible {
  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dc-picker-row[data-active='true'] { background: var(--dsw-alias-interactive-bg-hover); }
.dc-picker-label {
  overflow: hidden; font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-primary);
  text-overflow: ellipsis; white-space: nowrap;
}
.dc-picker-hint {
  overflow: hidden; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary);
  text-overflow: ellipsis; white-space: nowrap;
}
.dc-picker-note { padding: 10px 12px 14px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dc-toast {
  position: fixed; top: calc(var(--dsh-frame-overlay-top, 20px) + 20px); left: 50%; z-index: 1100;
  transform: translateX(-50%);
  pointer-events: none; display: flex; align-items: center; gap: 10px;
  width: max-content; max-width: min(640px, calc(100vw - 48px)); box-sizing: border-box;
  padding: 12px 16px; border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-toast-bg, var(--dsw-alias-bg-overlay));
  color: var(--dsw-alias-toast-label, var(--dsw-alias-label-primary));
  box-shadow: var(--dsw-shadow-lv3); font-size: 14px; line-height: 22px;
  animation: dc-toast-in 160ms ease-out;
}
.dc-toast-icon { display: grid; place-items: center; flex: none; color: var(--dsw-alias-state-warn-label); }
.dc-toast-text { min-width: 0; }
@keyframes dc-toast-in { from { opacity: 0; transform: translate(-50%, -6px); } to { opacity: 1; transform: translate(-50%, 0); } }
/* A jumping quote briefly outlines the turn it came from. */
.dc-jump { animation: dc-jump 1.6s ease-out; border-radius: 8px; }
@keyframes dc-jump {
  0% { box-shadow: 0 0 0 0 var(--dsw-alias-state-business-primary); }
  20% { box-shadow: 0 0 0 2px var(--dsw-alias-state-business-primary); }
  100% { box-shadow: 0 0 0 2px transparent; }
}
@media (prefers-reduced-motion: reduce) {
  .dc-overlay, .dc-thumb { transition: none; }
  .dc-toast { animation: none; }
  .dc-jump { animation: none; outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 4px; }
}
`

    /**
     * Clamp one character limit.
     * @param value - candidate from storage or an input.
     * @returns a usable limit.
     */
    function clampLimit(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULTS.maxChars
      return Math.min(TEXT_LIMIT_MAX, Math.max(TEXT_LIMIT_MIN, Math.round(value)))
    }

    /**
     * Read the browser-scoped preferences, falling back on any storage failure.
     * @returns the settings value.
     */
    function readSettings() {
      try {
        const raw = window.localStorage.getItem(SETTINGS_KEY)
        if (raw === null) return { ...DEFAULTS }
        const parsed = JSON.parse(raw)
        return {
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : DEFAULTS.enabled,
          maxChars: clampLimit(parsed.maxChars),
          fencedCode: typeof parsed.fencedCode === 'boolean' ? parsed.fencedCode : DEFAULTS.fencedCode,
        }
      } catch {
        return { ...DEFAULTS }
      }
    }

    /** @returns whether the one-time tip has been retired. */
    function readSeen() {
      try {
        return window.localStorage.getItem(SEEN_KEY) === '1'
      } catch {
        return false
      }
    }

    /**
     * One tiny observable value with a stable snapshot identity.
     * @param initial - starting value.
     * @returns the store.
     */
    function createStore(initial) {
      let value = initial
      const listeners = new Set()
      return {
        get: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(patch) {
          const next = { ...value, ...patch }
          let changed = false
          for (const key of Object.keys(next)) {
            if (next[key] !== value[key]) { changed = true; break }
          }
          if (!changed) return
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /**
     * Encode a session id exactly as `dsh-session-reference` does: base64url of
     * the JSON string. The value can only be built from the raw id, never by
     * decoding the URI, so the chip and the Host agree byte for byte.
     * @param value - session id.
     * @returns canonical base64url payload.
     */
    function encodeSessionId(value) {
      const bytes = new TextEncoder().encode(JSON.stringify(value))
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    }

    /**
     * Render the canonical Markdown mention for one session.
     * @param label - display title.
     * @param sessionId - referenced session.
     * @returns `@[label](dsh-session:…)`.
     */
    function sessionMention(label, sessionId) {
      const safe = String(label).replace(/[\\\]]/gu, match => `\\${match}`)
      return `@[${safe}](dsh-session:${encodeSessionId(sessionId)})`
    }

    /**
     * The conversation position a dragged node belongs to, when the transcript
     * exposes one.
     * @param target - drag start element.
     * @returns turn number and message side, or undefined outside the transcript.
     */
    function provenanceOf(target) {
      if (!(target instanceof Element)) return undefined
      const node = target.closest('[data-chat-turn]')
      if (node === null) return undefined
      const turn = Number(node.getAttribute('data-chat-turn'))
      if (!Number.isInteger(turn) || turn <= 0) return undefined
      const kind = node.getAttribute('data-chat-flow-kind')
      const role = kind === 'user' ? 'user' : kind === 'assistant' ? 'assistant' : undefined
      const holder = node.closest('[data-conversation-session]')
      const sessionId = holder === null ? undefined : holder.getAttribute('data-conversation-session')
      return { turn, role, ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}) }
    }

    /**
     * The transcript Markdown of one finalized assistant node: the same block
     * join the host's copy action uses.
     * @param node - assistant conversation node.
     * @returns plain text, or '' when the message carries no text block.
     */
    function assistantTextOf(node) {
      const parts = []
      for (const block of node.blocks ?? []) {
        if (block === null || typeof block !== 'object') continue
        // Host assistant blocks discriminate on `kind` (records.ts AssistantBlock).
        if (block.kind !== 'text' || typeof block.text !== 'string') continue
        parts.push(block.text)
      }
      return parts.join('')
    }

    /**
     * Find one finalized assistant node by its durable message id.
     * @param nodes - the conversation's legacy node list.
     * @param messageId - durable message identity.
     * @returns the node, or undefined when the window does not hold it.
     */
    function assistantNodeOf(nodes, messageId) {
      for (const node of nodes ?? []) {
        if (node.kind === 'assistant' && node.messageId === messageId) return node
      }
      return undefined
    }

    /**
     * Whether a dragged text reads as source code.
     * @param text - candidate payload.
     * @returns true when a fence helps the model.
     */
    function looksLikeCode(text) {
      const lines = text.split('\n')
      if (lines.length < 2) return false
      const codeSignal = /(?:=>|\bfunction\b|\bclass\b|\bconst\b|\blet\b|\bimport\b|\bexport\b|\breturn\b|\bif\s*\(|\bdef\b|\b#include\b|<\/?[a-z][\w-]*[^>]*>)/u
      if (codeSignal.test(text)) return true
      const indented = lines.filter(line => /^(?: {2,}|\t)/u.test(line)).length
      const braced = lines.filter(line => /[{};]\s*$/u.test(line)).length
      return indented >= 2 || braced >= 2
    }

    /**
     * One-line preview for the quote chip.
     * @param text - payload text.
     * @returns at most 64 characters on one line.
     */
    function previewOf(text) {
      const flat = text.replace(/\s+/gu, ' ').trim()
      return flat.length > 64 ? `${flat.slice(0, 64)}…` : flat
    }

    /**
     * Cut text at a code-point boundary so a trailing emoji is never halved.
     * @param text - source text.
     * @param limit - maximum code points.
     * @returns at most `limit` code points.
     */
    function clipCodePoints(text, limit) {
      const points = Array.from(text)
      return points.length > limit ? points.slice(0, limit).join('') : text
    }

    /**
     * Read the whole-answer drag payload from an element attribute or transfer.
     * @param raw - JSON text, possibly null.
     * @returns the payload, or null when it is not this plugin's message drag.
     */
    function readMessagePayload(raw) {
      if (typeof raw !== 'string' || raw === '') return null
      try {
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object' || parsed.v !== 1) return null
        if (typeof parsed.text !== 'string' || parsed.text.trim() === '') return null
        const turn = Number.isInteger(parsed.turn) ? parsed.turn : undefined
        return { text: parsed.text, turn }
      } catch {
        return null
      }
    }

    /**
     * The composer card a drag target belongs to.
     * @param node - event target.
     * @returns the card element, or null outside the composer.
     */
    function composerCardOf(node) {
      if (!(node instanceof Element)) return null
      const card = node.closest('[data-composer-card]')
      if (card !== null) return card
      const dock = node.closest('[data-composer-dock]')
      if (dock === null) return null
      const parent = dock.parentElement
      return parent === null ? null : parent.querySelector('[data-composer-card]')
    }

    /**
     * The dialog-shaped glyph of this plugin, drawn in the host's menu colors.
     * @param props - icon props.
     */
    function DragIcon(props) {
      const size = props.size ?? 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false,
        style: { color: 'currentColor', display: 'block' },
      },
      h('rect', { x: 1.5, y: 3, width: 8, height: 6, rx: 1.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }),
      h('rect', { x: 6.5, y: 7, width: 8, height: 6, rx: 1.6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2, opacity: 0.6 }),
      h('path', { d: 'M3 12.5h3M3 14.5h5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', opacity: 0.6 }))
    }

    /** @param props - slot props, including the requested icon size. */
    function SectionDragIcon(props) {
      return DragIcon({ size: props.size ?? 16, active: props.active })
    }

    /** @param props - captured action icon metadata. */
    function MenuDragIcon() {
      return DragIcon({ size: 16 })
    }

    /**
     * Build the plugin's services and components for one activation.
     * @param ctx - browser plugin context.
     */
    function createFeature(ctx) {
      const settings = createStore(readSettings())
      const drag = createStore({ armed: false, over: false, kind: null, card: null })
      const seen = createStore({ seen: readSeen(), retired: false })
      /** Session id -> mounted dock instance; a split view mounts several. */
      const instances = new Map()
      /** The conversation a non-drag entry addresses: the last dock touched. */
      let latest = null
      const locale = ctx.locale
      /** @type {ReturnType<typeof locale.bind> | undefined} */
      let bound
      /** Transient status owned by this plugin: the host's info notice never clears. */
      const hud = createStore({ seq: 0, text: '', tone: 'info' })
      let hudTimer = 0

      function setSettings(patch) {
        settings.set(patch)
        try {
          window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings.get()))
        } catch {
          // A blocked storage area only costs persistence, never the feature.
        }
      }

      function markSeen() {
        if (seen.get().seen) return
        seen.set({ seen: true })
        try {
          window.localStorage.setItem(SEEN_KEY, '1')
        } catch {
          // See setSettings.
        }
      }

      /** Patch the drag store instead of replacing it: the card is set per gesture step. */
      function setDrag(patch) {
        drag.set({ ...drag.get(), ...patch })
      }

      /**
       * Put the stylesheet in the document once, for every surface.
       * A per-component `<style>` only existed while that component was
       * mounted, so a notice raised on the new-session page (where the host
       * renders no composer dock) came out unstyled in the frame's top-left.
       */
      function installStyles() {
        ctx.effect(() => {
          const node = document.createElement('style')
          node.setAttribute('data-drag-context-style', '')
          node.textContent = STYLE
          document.head.append(node)
          return () => { node.remove() }
        }, 'drag-context: stylesheet')
      }

      /**
       * Show one transient status line. Deliberately not `input.notify`:
       * an `info` composer notice is rendered until something replaces it,
       * so it outlives the chip it announced.
       * @param text - already localized message.
       * @param tone - presentation tier; errors hold longer.
       */
      function say(text, tone) {
        if (text === '') return
        if (hudTimer !== 0) {
          window.clearTimeout(hudTimer)
          hudTimer = 0
        }
        hud.set({ seq: hud.get().seq + 1, text, tone: tone ?? 'info' })
        hudTimer = window.setTimeout(() => {
          hudTimer = 0
          hud.set({ text: '' })
        }, tone === 'error' ? 5000 : 2600)
      }

      ctx.effect(() => () => {
        if (hudTimer !== 0) {
          window.clearTimeout(hudTimer)
          hudTimer = 0
        }
      }, 'drag-context: status timer')

      function t(key, params) {
        bound = bound ?? locale.bind(NS)
        return bound(key, params)
      }

      /** Subscribe a component to the active locale and return the dictionary function. */
      function useT() {
        const subscribe = useCallback(listener => locale.subscribe(listener), [locale])
        const snapshot = useCallback(() => locale.getSnapshot(), [locale])
        useSyncExternalStore(subscribe, snapshot, snapshot)
        return t
      }

      function useSettings() {
        return useSyncExternalStore(
          useCallback(listener => settings.subscribe(listener), []),
          useCallback(() => settings.get(), []),
          useCallback(() => settings.get(), []),
        )
      }

      function useDrag() {
        return useSyncExternalStore(
          useCallback(listener => drag.subscribe(listener), []),
          useCallback(() => drag.get(), []),
          useCallback(() => drag.get(), []),
        )
      }

      function useSeen() {
        return useSyncExternalStore(
          useCallback(listener => seen.subscribe(listener), []),
          useCallback(() => seen.get(), []),
          useCallback(() => seen.get(), []),
        )
      }

      function useHud() {
        return useSyncExternalStore(
          useCallback(listener => hud.subscribe(listener), []),
          useCallback(() => hud.get(), []),
          useCallback(() => hud.get(), []),
        )
      }

      /**
       * The per-Session input facade of one retained Session.
       * @param sessionId - target session.
       * @returns the facade.
       */
      function inputOf(sessionId) {
        const sessions = ctx.get('sessions')
        const conversation = ctx.get('conversation')
        if (sessions === undefined || conversation === undefined) throw new Error('drag-context: conversation services unavailable')
        const actx = sessions.scope(sessionId)
        if (actx === undefined) throw new Error('drag-context: session scope unavailable')
        return conversation.input.for(actx)
      }

      function tryInput(sessionId) {
        try {
          return inputOf(sessionId)
        } catch {
          return undefined
        }
      }

      /**
       * Resolve a facade or report the failure on the composer that has one.
       * @param sessionId - target session.
       * @returns the facade, or undefined after a notice.
       */
      function requireInput(sessionId) {
        try {
          return inputOf(sessionId)
        } catch (error) {
          console.warn('[drag-context] cannot address the composer:', error)
          say(t('notify.failed'), 'error')
          return undefined
        }
      }

      /**
       * Decode the base64url JSON payload one session mention carries.
       * @param payload - base64url body of a `dsh-session:` URI.
       * @returns the session id, or undefined for a malformed payload.
       */
      function decodeSessionId(payload) {
        try {
          const binary = atob(payload.replace(/-/gu, '+').replace(/_/gu, '/'))
          const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
          const value = JSON.parse(new TextDecoder().decode(bytes))
          return typeof value === 'string' && value !== '' ? value : undefined
        } catch {
          return undefined
        }
      }

      /**
       * The session id carried by one canonical `@[label](dsh-session:…)` ref.
       * @param ref - reference payload stored on the chip.
       * @returns the session id, or undefined when the ref is not a session mention.
       */
      function sessionIdOfRef(ref) {
        const match = /^@\[(?:\\.|[^\\\]])*\]\(dsh-session:([A-Za-z0-9_-]+)\)$/u.exec(ref)
        return match === null ? undefined : decodeSessionId(match[1])
      }

      /**
       * Title of one session, falling back to its id.
       * @param sessionId - session identity.
       * @returns display title.
       */
      function sessionTitle(sessionId) {
        const sessions = ctx.get('sessions')
        const summary = sessions === undefined ? undefined : sessions.list.getSnapshot().byId[sessionId]
        return summary === undefined ? sessionId : summary.displayTitle
      }

      /**
       * Insert reference chips through the host's selection-safe channel.
       * `addReferences` keeps the selected draft text, adds the leading
       * separator itself, and refuses a removed or blocked composer.
       * @param input - the Session's input facade.
       * @param chips - reference inserts in order.
       * @returns true when applied, false when the host refused, or
       *   `'unsupported'` when this host predates the channel.
       */
      function addReferenceChips(input, chips) {
        if (typeof input.addReferences !== 'function') return 'unsupported'
        if (typeof input.canInsertReferences === 'function' && input.canInsertReferences() !== true) return false
        try {
          return input.addReferences(chips) === true
        } catch (error) {
          console.warn('[drag-context] reference insertion failed:', error)
          return false
        }
      }

      /**
       * The canonical `@path` mention the shipped grammar accepts.
       * @param path - workspace-relative path exactly as the file-tree row carries it.
       * @param directory - whether the row is a folder.
       * @returns the mention and full path, or undefined when the grammar cannot
       *   represent the path safely (control characters or a double quote).
       */
      function pathMentionOf(path, directory) {
        const full = directory ? `${path}/` : path
        if (/[\u0000-\u001f\u007f-\u009f"]/u.test(full)) return undefined
        const mention = /\s/u.test(full)
          ? directory ? `@"${full}` : `@"${full}"`
          : `@${full}`
        return { mention, full }
      }

      /**
       * Insert one session chip.
       * @param targetSession - conversation receiving the context.
       * @param sourceSession - referenced session.
       * @returns what happened, so a batch can aggregate one status line.
       */
      function insertSessionRef(targetSession, sourceSession) {
        if (targetSession === sourceSession) return 'self'
        const input = requireInput(targetSession)
        if (input === undefined) return 'failed'
        const snapshot = input.state.getSnapshot()
        if (snapshot.phase !== 'plain') return 'busy'
        const title = sessionTitle(sourceSession)
        const mention = sessionMention(title, sourceSession)
        const payload = encodeSessionId(sourceSession)
        const refs = [
          ...(Array.isArray(snapshot.occurrences) ? snapshot.occurrences.map(item => item.ref) : []),
          ...(snapshot.draft.match(/dsh-session:[A-Za-z0-9_-]+/gu) ?? []),
        ].filter(ref => typeof ref === 'string')
        const existing = new Set(refs
          .map(ref => /dsh-session:([A-Za-z0-9_-]+)/u.exec(ref)?.[1])
          .filter(value => value !== undefined))
        if (existing.has(payload)) return 'duplicate'
        if (existing.size >= MAX_SESSION_REFERENCES) return 'limit'
        // The shipped source keeps the draft sendable after an uninstall: an
        // unknown source has no serializer and the Host refuses the send.
        const chip = { source: 'reference', ref: mention, label: title, appearance: 'session', clipboardText: mention }
        const outcome = addReferenceChips(input, [chip])
        // An older host has no selection-safe channel; a quote still carries
        // the mention the Host parses out of ordinary message text.
        if (outcome === 'unsupported') {
          return input.insertQuote(mention, { label: t('chip.session'), title, body: title }) ? 'added' : 'failed'
        }
        // A channel that refuses is a composer the user cannot edit right now
        // (removed Session, blocked composer, submission in flight).
        return outcome ? 'added' : 'busy'
      }

      /**
       * Insert one workspace file or folder reference.
       * @param targetSession - conversation receiving the context.
       * @param path - workspace-relative path carried by the file-tree row.
       * @param directory - whether the drop names a folder.
       */
      function insertPathRef(targetSession, path, directory) {
        if (!settings.get().enabled) return
        const raw = String(path)
        if (raw === '') return
        const mention = pathMentionOf(raw, directory)
        if (mention === undefined) {
          say(t('notify.pathUnsupported'), 'error')
          return
        }
        const input = requireInput(targetSession)
        if (input === undefined) return
        const snapshot = input.state.getSnapshot()
        if (snapshot.phase !== 'plain') {
          say(t('notify.busy'), 'error')
          return
        }
        const suffix = directory ? '/' : ''
        const slash = raw.lastIndexOf('/')
        const name = raw.slice(slash + 1) || raw
        const label = `${name}${suffix}`
        const chip = {
          source: 'reference',
          ref: mention.mention,
          label,
          appearance: directory ? 'folder' : 'file',
          clipboardText: mention.mention,
        }
        const outcome = addReferenceChips(input, [chip])
        const applied = outcome === 'unsupported'
          ? input.insertQuote(mention.mention, { label: t('chip.file'), title: mention.full, body: label })
          : outcome
        if (!applied) {
          say(t('notify.busy'), 'error')
          return
        }
        markSeen()
        say(t('notify.pathAdded', { name: label }))
        input.focus()
      }

      /**
       * Add one or more sessions, reporting the batch in a single status line.
       * @param targetSession - conversation receiving the context.
       * @param ids - referenced sessions, in the order the user picked them.
       */
      function addSessions(targetSession, ids) {
        if (!settings.get().enabled) return
        const wanted = [...new Set(ids.filter(id => typeof id === 'string' && id !== ''))]
        if (wanted.length === 0) return
        const results = []
        for (const id of wanted) {
          const status = insertSessionRef(targetSession, id)
          results.push({ id, status })
          if (status === 'busy' || status === 'failed') break
        }
        const added = results.filter(entry => entry.status === 'added')
        const skipped = results.filter(entry => entry.status !== 'added')
        if (added.length === 0) {
          const status = results[results.length - 1].status
          if (status === 'self') say(t('notify.self'))
          else if (status === 'duplicate') say(t('notify.duplicate'))
          else if (status === 'limit') say(t('notify.limit', { count: MAX_SESSION_REFERENCES }), 'error')
          else if (status === 'busy') say(t('notify.busy'), 'error')
          else say(t('notify.failed'), 'error')
          return
        }
        markSeen()
        if (added.length === 1 && skipped.length === 0) {
          say(t('notify.sessionAdded', { title: sessionTitle(added[0].id) }))
        } else if (skipped.length === 0) {
          say(t('notify.sessionsAdded', { count: added.length }))
        } else {
          say(t('notify.partialAdded', { added: added.length, skipped: skipped.length }))
        }
        const input = requireInput(targetSession)
        if (input !== undefined) input.focus()
      }

      /**
       * Add one text selection to the composer as an atomic quote.
       * @param targetSession - conversation receiving the context.
       * @param raw - dragged text.
       * @param provenance - transcript position the selection came from.
       * @param noticeKey - dictionary key for the success line.
       */
      function addSelection(targetSession, raw, provenance, noticeKey) {
        if (!settings.get().enabled) return
        const text = String(raw).replace(/\r\n/gu, '\n').trim()
        if (text === '') return
        const input = requireInput(targetSession)
        if (input === undefined) return
        // A context dragged out of another conversation can still be quoted,
        // but its turn cannot be resolved here: keep the source session in the
        // title without a turn so a click never jumps to a same-numbered turn
        // of the conversation receiving it.
        const crossSession = provenance !== undefined
          && provenance.sessionId !== undefined
          && provenance.sessionId !== targetSession
        const limit = settings.get().maxChars
        const clipped = clipCodePoints(text, limit)
        const oversize = clipped.length !== text.length
        const fenced = settings.get().fencedCode && looksLikeCode(clipped) && !clipped.includes('```')
        const payload = fenced ? `\`\`\`\n${clipped}\n\`\`\`` : clipped
        const role = provenance === undefined || provenance.role === undefined
          ? undefined
          : t(provenance.role === 'user' ? 'provenance.you' : 'provenance.assistant')
        const title = crossSession
          ? `${sessionTitle(provenance.sessionId)} · ${t('chip.selection')}`
          : provenance === undefined
            ? t('chip.selectionTitle')
            : role === undefined
              ? t('provenance.turn', { turn: provenance.turn })
              : t('provenance.turnRole', { turn: provenance.turn, role })
        const detail = oversize
          ? `${t('chip.chars', { count: Array.from(clipped).length })} · ${t('chip.truncated')}`
          : t('chip.chars', { count: Array.from(clipped).length })
        const applied = input.insertQuote(payload, {
          label: t('chip.selection'),
          title,
          detail,
          body: previewOf(clipped),
        })
        if (!applied) {
          say(t('notify.busy'), 'error')
          return
        }
        markSeen()
        say(t(noticeKey ?? 'notify.selectionAdded'))
        input.focus()
      }

      /**
       * Session id carried by a dragged sidebar row, if the row is a session.
       * @param payload - `text/plain` of the drag.
       * @returns the id, or undefined for ordinary text.
       */
      function sessionIdFromPayload(payload) {
        if (!payload.startsWith('session:')) return undefined
        const id = payload.slice('session:'.length).trim()
        if (id === '') return undefined
        const sessions = ctx.get('sessions')
        if (sessions === undefined) return undefined
        return sessions.list.getSnapshot().byId[id] === undefined ? undefined : id
      }

      /**
       * The dock instance whose composer owns one card.
       * @param card - composer card element.
       * @returns the instance, or undefined when this package mounts no dock there.
       */
      function instanceForCard(card) {
        const parent = card.parentElement
        for (const entry of instances.values()) {
          const root = entry.root
          if (root === null) continue
          if (card.contains(root)) return entry
          if (parent !== null && parent.contains(root)) return entry
        }
        return undefined
      }

      /**
       * The conversation one composer card belongs to, read from the host's
       * own marker rather than from this package's dock. The host omits
       * `conversation.composer.dock` on the new-session hero, where a blank
       * Session is already open and can take a reference.
       * @param card - composer card element.
       * @returns the session id, or undefined when no conversation owns it.
       */
      function sessionOfCard(card) {
        const holder = card.closest('[data-conversation-session]')
        const value = holder === null ? null : holder.getAttribute('data-conversation-session')
        if (typeof value === 'string' && value !== '') return value
        const instance = instanceForCard(card)
        if (instance !== undefined) return instance.sessionId
        return latest === null ? undefined : latest.sessionId
      }

      /**
       * A drop effect the drag source actually allows. Session rows declare
       * `effectAllowed = 'move'`, and a mismatched `copy` makes the browser
       * cancel the drag instead of firing the drop.
       * @param transfer - the live data transfer.
       * @returns a compatible effect.
       */
      function claimedEffect(transfer) {
        const allowed = String(transfer.effectAllowed ?? 'all')
        if (allowed === '' || allowed === 'uninitialized' || allowed === 'all') return 'copy'
        if (allowed === 'none') return 'none'
        if (allowed === 'link') return 'link'
        if (allowed === 'linkMove') return 'move'
        if (allowed.includes('copy') || allowed.includes('Copy')) return 'copy'
        if (allowed.includes('move') || allowed.includes('Move')) return 'move'
        return 'copy'
      }

      /**
       * Reference candidates for the picker, ranked by the Host.
       * @param sessionId - requesting conversation.
       * @param query - search text.
       * @param signal - cancellation.
       * @returns candidates, or undefined when the Host call failed.
       */
      async function loadCandidates(sessionId, query, signal) {
        const sessions = ctx.get('sessions')
        const remote = ctx.get('remote')
        const resolver = remote === undefined ? undefined : remote.sessionReferenceResolver
        if (sessions === undefined || resolver === undefined) return undefined
        try {
          const call = () => resolver.candidates(sessionId, query, signal)
          const result = await sessions.using(sessionId, { source: 'dragContext', signal }, call)
          return result.ok ? result.value : undefined
        } catch (error) {
          if (signal === undefined || signal.aborted !== true) {
            console.warn('[drag-context] candidate lookup failed:', error)
          }
          return undefined
        }
      }

      /**
       * The projection occurrence behind one composer chip. The host renders
       * every reference chip as `[data-composer-chip="reference"]` in document
       * order, the same order its `occurrences` projection reports, so the
       * chip's index addresses its durable `ref` without trusting its label.
       * @param chip - `[data-composer-chip="reference"]` element.
       * @returns the occurrence, or undefined when the projections disagree.
       */
      function occurrenceOfChip(chip) {
        const card = composerCardOf(chip)
        if (card === null) return undefined
        const targetSession = sessionOfCard(card)
        if (targetSession === undefined) return undefined
        const input = tryInput(targetSession)
        if (input === undefined) return undefined
        const occurrences = input.state.getSnapshot().occurrences
        if (!Array.isArray(occurrences)) return undefined
        const chips = Array.from(card.querySelectorAll('[data-composer-chip="reference"]'))
        const index = chips.indexOf(chip)
        if (index < 0 || index >= occurrences.length) return undefined
        return occurrences[index]
      }

      /**
       * Resolve the session a composer chip references, from the chip's own
       * durable ref. File and folder chips carry a path ref and are ignored.
       * @param chip - `[data-composer-chip="reference"]` element.
       * @returns the session id, or undefined for a file chip or unknown ref.
       */
      function sessionIdOfChip(chip) {
        const occurrence = occurrenceOfChip(chip)
        if (occurrence === undefined) return undefined
        if (occurrence.appearance !== undefined && occurrence.appearance !== 'session') return undefined
        return sessionIdOfRef(occurrence.ref)
      }

      /**
       * The turn a composer quote names, when its summary carries one.
       * @param quote - `[data-quote-preview]` element.
       * @returns the turn number, or undefined for a plain quote.
       */
      function turnOfQuote(quote) {
        const text = quote.querySelector('[data-quote-preview-text]')?.textContent ?? ''
        const match = /第\s*(\d+)\s*轮/u.exec(text) ?? /Turn\s+(\d+)/iu.exec(text)
        return match === null ? undefined : Number(match[1])
      }

      /**
       * Bring a transcript turn into view and outline it briefly. The search
       * stays inside the conversation that owns the composer, so a split view
       * or another conversation's same-numbered turn is never outlined.
       * @param card - composer card the quote lives in.
       * @param turn - turn number from the quote summary.
       */
      function jumpToTurn(card, turn) {
        const selector = `[data-chat-turn="${turn}"]`
        const pane = card.closest('[data-conversation-session]')
        const node = (pane ?? document).querySelector(selector)
        if (node === null) {
          say(t('notify.turnNotLoaded'))
          return
        }
        node.classList.add('dc-jump')
        window.setTimeout(() => node.classList.remove('dc-jump'), 1600)
        if (typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'center', behavior: 'smooth' })
        }
      }

      /** Make every chip this plugin lands navigable: sessions open, quotes jump back. */
      function installActivation() {
        const onClick = event => {
          if (!settings.get().enabled) return
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
          const target = event.target
          if (!(target instanceof Element)) return
          // The quote's remove control owns its own click.
          if (target.closest('button') !== null) return
          const card = composerCardOf(target)
          if (card === null) return
          const quote = target.closest('[data-quote-preview]')
          if (quote !== null) {
            const turn = turnOfQuote(quote)
            if (turn !== undefined) jumpToTurn(card, turn)
            return
          }
          const chip = target.closest('[data-composer-chip]')
          if (chip === null || chip.getAttribute('data-composer-chip') !== 'reference') return
          const sessionId = sessionIdOfChip(chip)
          if (sessionId === undefined) return
          const workspace = ctx.get('uiWorkspace')
          if (workspace === undefined || typeof workspace.openSession !== 'function') return
          try {
            workspace.openSession(sessionId)
          } catch (error) {
            console.warn('[drag-context] cannot open the referenced conversation:', error)
            say(t('notify.openFailed'), 'error')
          }
        }
        ctx.effect(() => {
          document.addEventListener('click', onClick)
          return () => document.removeEventListener('click', onClick)
        }, 'drag-context: chip activation')
      }

      /**
       * Activate the right-panel file tree as a drag source. The Host gives its
       * rows a path but no `draggable`, so arm one on the pointer press.
       */
      function installFileDrag() {
        const arm = event => {
          if (!settings.get().enabled) return
          const target = event.target
          if (!(target instanceof Element)) return
          const row = target.closest('[data-files-path]')
          if (row === null) return
          if (row.getAttribute('draggable') !== 'true') row.setAttribute('draggable', 'true')
        }
        ctx.effect(() => {
          document.addEventListener('pointerdown', arm, true)
          return () => document.removeEventListener('pointerdown', arm, true)
        }, 'drag-context: file tree drag')
      }

      /** Install the document-level drag gesture and the composer focus tracking. */
      function installGesture() {
        /** @type {{kind: 'session', sessionId: string} | {kind: 'text', text: string} | null} */
        let armed = null
        let startedInsideComposer = false

        const readSelection = () => {
          try {
            return window.getSelection()?.toString() ?? ''
          } catch {
            return ''
          }
        }

        const reset = () => {
          armed = null
          startedInsideComposer = false
          setDrag({ armed: false, over: false, kind: null, card: null })
        }

        /** A drag this plugin must not intercept: files and other plugins' custom protocols. */
        const foreignTransfer = transfer => {
          const types = Array.from(transfer.types ?? [])
          if (types.includes('Files') || types.includes(FILE_DRAG_TYPE)) return true
          return types.some(type => type.startsWith('application/')
            && type !== FILE_DRAG_TYPE && type !== MESSAGE_DRAG_TYPE)
        }

        const onDragStart = event => {
          startedInsideComposer = false
          armed = null
          setDrag({ armed: false, over: false, kind: null, card: null })
          if (!settings.get().enabled) return
          const target = event.target
          if (!(target instanceof Element)) return
          if (target.closest(COMPOSER_SELECTOR) !== null) {
            startedInsideComposer = true
            return
          }
          const transfer = event.dataTransfer
          if (transfer === null || foreignTransfer(transfer)) return
          const handle = target.closest('[data-dc-message]')
          const payload = handle === null ? null : readMessagePayload(handle.getAttribute('data-dc-message'))
          if (payload !== null) {
            // The answer may be dropped on another conversation; carry the
            // conversation it came from so the quote never claims a turn it
            // cannot resolve in the receiving transcript.
            const holder = handle.closest('[data-conversation-session]')
            const sourceSession = holder === null ? undefined : holder.getAttribute('data-conversation-session')
            armed = {
              kind: 'message',
              text: payload.text,
              provenance: payload.turn === undefined
                ? undefined
                : {
                    turn: payload.turn,
                    role: 'assistant',
                    ...(typeof sourceSession === 'string' && sourceSession !== '' ? { sessionId: sourceSession } : {}),
                  },
            }
            setDrag({ armed: true, over: false, kind: 'message' })
            return
          }
          const fileRow = target.closest('[data-files-path]')
          const filePath = fileRow === null ? null : fileRow.getAttribute('data-files-path')
          if (typeof filePath === 'string' && filePath !== '') {
            armed = {
              kind: 'path',
              path: filePath,
              directory: fileRow.getAttribute('data-files-entry') === 'directory',
            }
            setDrag({ armed: true, over: false, kind: 'path' })
            return
          }
          const row = target.closest('[data-row-key]')
          const key = row === null ? null : row.getAttribute('data-row-key')
          if (typeof key === 'string' && key.startsWith('session:')) {
            armed = { kind: 'session', sessionId: key.slice('session:'.length) }
            setDrag({ armed: true, over: false, kind: 'session' })
            return
          }
          const text = readSelection()
          if (text.trim() === '') return
          armed = { kind: 'text', text, provenance: provenanceOf(target) }
          setDrag({ armed: true, over: false, kind: 'text' })
        }

        const onDragOver = event => {
          if (!settings.get().enabled) return
          if (startedInsideComposer) return
          const transfer = event.dataTransfer
          if (transfer === null || foreignTransfer(transfer)) return
          const card = composerCardOf(event.target)
          if (card === null) {
            if (drag.get().over || drag.get().card !== null) setDrag({ over: false, card: null })
            return
          }
          const effect = claimedEffect(transfer)
          if (effect === 'none') return
          event.preventDefault()
          transfer.dropEffect = effect
          const current = drag.get()
          const kind = armed === null ? 'text' : armed.kind
          if (!current.armed || !current.over || current.kind !== kind || current.card !== card) {
            setDrag({ armed: true, over: true, kind, card })
          }
        }

        const onDragLeave = event => {
          if (composerCardOf(event.target) !== null) return
          if (drag.get().over || drag.get().card !== null) setDrag({ over: false, card: null })
        }

        const onDrop = event => {
          const plan = armed
          const internal = startedInsideComposer
          reset()
          if (internal || !settings.get().enabled) return
          const card = composerCardOf(event.target)
          if (card === null) {
            // Only a drag this plugin armed earns a hint: a stray drop of
            // external text elsewhere on the page must stay silent.
            if (plan !== null) say(t('notify.dropOutside'))
            return
          }
          const transfer = event.dataTransfer
          if (transfer === null || foreignTransfer(transfer)) return
          const targetSession = sessionOfCard(card)
          if (targetSession === undefined) {
            say(t('notify.noSession'), 'error')
            return
          }
          const payload = transfer.getData('text/plain')
          event.preventDefault()
          event.stopPropagation()
          if (plan !== null && plan.kind === 'session') {
            addSessions(targetSession, [plan.sessionId])
            return
          }
          if (plan !== null && plan.kind === 'path') {
            insertPathRef(targetSession, plan.path, plan.directory)
            return
          }
          if (plan !== null && plan.kind === 'text') {
            addSelection(targetSession, plan.text, plan.provenance)
            return
          }
          if (plan !== null && plan.kind === 'message') {
            addSelection(targetSession, plan.text, plan.provenance, 'notify.answerAdded')
            return
          }
          const dropped = transfer.getData(MESSAGE_DRAG_TYPE)
          const message = readMessagePayload(dropped)
          if (message !== null) {
            addSelection(
              targetSession,
              message.text,
              message.turn === undefined ? undefined : { turn: message.turn, role: 'assistant' },
              'notify.answerAdded',
            )
            return
          }
          const sessionId = sessionIdFromPayload(payload)
          if (sessionId !== undefined) addSessions(targetSession, [sessionId])
          else addSelection(targetSession, payload)
        }

        const onDragEnd = () => {
          // Hide the tip only after the gesture settles: unmounting it mid-drag
          // would move the composer under the pointer.
          if (drag.get().armed) seen.set({ retired: true })
          reset()
        }

        // Split view mounts several composers; the entry a menu action addresses
        // is the one the user last touched, not the one that mounted last.
        const claimFromEvent = event => {
          const card = composerCardOf(event.target)
          if (card === null) return
          const instance = instanceForCard(card)
          if (instance !== undefined) latest = instance
        }

        ctx.effect(() => {
          document.addEventListener('dragstart', onDragStart, true)
          document.addEventListener('dragover', onDragOver, true)
          document.addEventListener('dragleave', onDragLeave, true)
          document.addEventListener('drop', onDrop, true)
          document.addEventListener('pointerdown', claimFromEvent, true)
          document.addEventListener('focusin', claimFromEvent, true)
          window.addEventListener('dragend', onDragEnd, true)
          window.addEventListener('blur', onDragEnd)
          return () => {
            document.removeEventListener('dragstart', onDragStart, true)
            document.removeEventListener('dragover', onDragOver, true)
            document.removeEventListener('dragleave', onDragLeave, true)
            document.removeEventListener('drop', onDrop, true)
            document.removeEventListener('pointerdown', claimFromEvent, true)
            document.removeEventListener('focusin', claimFromEvent, true)
            window.removeEventListener('dragend', onDragEnd, true)
            window.removeEventListener('blur', onDragEnd)
          }
        }, 'drag-context: drag gesture')
      }

      /** The session-row action: the non-drag equivalent of dropping a session. */
      function installSessionMenu() {
        const menus = ctx.get('contextMenus')
        if (menus === undefined || typeof menus.register !== 'function') return
        ctx.effect(() => menus.register({
          id: 'drag-context',
          target: 'session',
          order: 350,
          resolve(target) {
            const current = latest
            if (!settings.get().enabled || current === null) return []
            if (current.sessionId === target.sessionId) return []
            return [{
              id: 'add-to-current-conversation',
              label: t('menu.addSession'),
              icon: { key: MENU_ICON },
              run: () => { addSessions(current.sessionId, [target.sessionId]) },
            }]
          },
        }), 'drag-context: session menu')
      }

      /**
       * The composer outline and its one-line drop label. Rendered frame-wide
       * from the drag store rather than from a dock cell, because the host
       * renders no composer dock on the new-session hero while that composer
       * still accepts a reference.
       */
      function DropTargetOverlay() {
        const state = useDrag()
        const current = useSettings()
        const translate = useT()
        const [rect, setRect] = useState(null)
        const active = state.armed && current.enabled
        const card = state.card

        useEffect(() => {
          if (!active || card === null) {
            setRect(null)
            return undefined
          }
          let frame = 0
          let last = null
          const measure = () => {
            const next = card.isConnected === false ? null : card.getBoundingClientRect()
            if (next === null) {
              if (last !== null) { last = null; setRect(null) }
            } else {
              const box = { top: next.top, left: next.left, width: next.width, height: next.height }
              const changed = last === null
                || Math.abs(last.top - box.top) > 0.5 || Math.abs(last.left - box.left) > 0.5
                || Math.abs(last.width - box.width) > 0.5 || Math.abs(last.height - box.height) > 0.5
              if (changed) { last = box; setRect(box) }
            }
            frame = window.requestAnimationFrame(measure)
          }
          frame = window.requestAnimationFrame(measure)
          return () => window.cancelAnimationFrame(frame)
        }, [active, card])

        if (!active || rect === null) return null
        const kind = translate(state.kind === 'session'
          ? 'kind.session'
          : state.kind === 'message'
            ? 'kind.message'
            : state.kind === 'path' ? 'kind.path' : 'kind.text')
        const label = state.over
          ? `${kind} · ${translate('overlay.drop')}`
          : `${kind} · ${translate('overlay.hint')}`
        return createPortal(h('div', {
          className: state.over ? 'dc-overlay dc-overlay-over' : 'dc-overlay',
          style: { top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px` },
          'aria-hidden': true,
        }, h('span', { className: 'dc-overlay-label' }, label)), document.body)
      }

      /**
       * The whole-answer handle in one finalized assistant message's action row:
       * click adds the answer, drag drops it on the composer.
       */
      function AnswerQuoteAction(props) {
        const messageId = props.messageId
        const sessionId = props.sessionId
        const translate = useT()
        const nodes = props.useChat(snapshot => snapshot.legacy.nodes)
        const node = assistantNodeOf(nodes, messageId)
        const text = node === undefined ? '' : assistantTextOf(node)
        if (text === '') return null
        const payload = JSON.stringify({ v: 1, text, turn: node.turn })
        const provenance = { turn: node.turn, role: 'assistant', sessionId }
        return h('button', {
          type: 'button',
          className: 'dc-action',
          draggable: true,
          title: translate('answer.add'),
          'aria-label': translate('answer.add'),
          'data-dc-message': payload,
          onClick: () => addSelection(sessionId, text, provenance, 'notify.answerAdded'),
          onDragStart: event => {
            const transfer = event.dataTransfer
            if (transfer === null) return
            transfer.effectAllowed = 'copy'
            transfer.setData(MESSAGE_DRAG_TYPE, payload)
            transfer.setData('text/plain', text)
          },
        }, h('svg', { viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false },
          h('path', {
            d: 'M3.2 3.6A1.6 1.6 0 0 1 4.8 2h6.4a1.6 1.6 0 0 1 1.6 1.6v5.2a1.6 1.6 0 0 1-1.6 1.6H8.2L5.4 13v-2.6H4.8a1.6 1.6 0 0 1-1.6-1.6z',
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round',
          }),
          h('path', { d: 'M8 4.6v4M6 6.6h4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' })))
      }

      /** The session picker: the pointer/keyboard equivalent of dragging a session in. */
      function SessionPicker(props) {
        const { open, anchor, sessionId, onPickMany, onClose } = props
        const translate = useT()
        const [query, setQuery] = useState('')
        const [state, setState] = useState({ phase: 'loading', rows: [] })
        const [active, setActive] = useState(0)
        const [checked, setChecked] = useState([])
        const [placement, setPlacement] = useState(null)
        const inputRef = useRef(null)
        const wasOpen = useRef(false)

        useEffect(() => {
          if (!open) {
            setPlacement(null)
            setQuery('')
            return undefined
          }
          setChecked([])
          const place = () => {
            const button = anchor.current
            if (button === null) return
            const rect = button.getBoundingClientRect()
            const width = Math.min(320, window.innerWidth - 16)
            const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
            setPlacement({ left, bottom: Math.max(8, window.innerHeight - rect.top + 8), width })
          }
          place()
          window.addEventListener('resize', place)
          window.addEventListener('scroll', place, true)
          return () => {
            window.removeEventListener('resize', place)
            window.removeEventListener('scroll', place, true)
          }
        }, [open, anchor])

        useEffect(() => {
          if (!open) return undefined
          const controller = new AbortController()
          let live = true
          setChecked([])
          setState(current => ({ phase: 'loading', rows: current.rows }))
          const timer = window.setTimeout(() => {
            void loadCandidates(sessionId, query.trim(), controller.signal).then(rows => {
              if (!live) return
              setState(rows === undefined
                ? { phase: 'failed', rows: [] }
                : { phase: 'ready', rows: rows.filter(row => row.sessionId !== sessionId) })
              setActive(0)
            })
          }, query === '' ? 0 : 160)
          return () => {
            live = false
            controller.abort()
            window.clearTimeout(timer)
          }
        }, [open, query, sessionId])

        // The panel is portaled only once placement is measured, so focusing on
        // `open` alone would race an input that does not exist yet.
        useEffect(() => {
          if (open && placement !== null) inputRef.current?.focus()
        }, [open, placement])

        useEffect(() => {
          if (open) {
            wasOpen.current = true
            return
          }
          if (!wasOpen.current) return
          wasOpen.current = false
          const button = anchor.current
          if (button !== null && typeof button.focus === 'function') button.focus()
        }, [open, anchor])

        useEffect(() => {
          if (!open) return undefined
          const onPointerDown = event => {
            const target = event.target
            if (!(target instanceof Element)) return
            if (target.closest('.dc-picker') !== null) return
            if (anchor.current !== null && anchor.current.contains(target)) return
            onClose()
          }
          const onKeyDown = event => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            onClose()
          }
          document.addEventListener('pointerdown', onPointerDown, true)
          document.addEventListener('keydown', onKeyDown, true)
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true)
            document.removeEventListener('keydown', onKeyDown, true)
          }
        }, [open, onClose, anchor])

        if (!open || placement === null) return null
        const rows = state.rows
        const toggle = sessionIdOfRow => {
          setChecked(current => current.includes(sessionIdOfRow)
            ? current.filter(id => id !== sessionIdOfRow)
            : [...current, sessionIdOfRow])
        }
        const submit = () => {
          if (checked.length > 0) {
            onPickMany(checked)
            return
          }
          const row = rows[active]
          if (row !== undefined) onPickMany([row.sessionId])
        }
        const rowNodes = rows.map((row, index) => h('button', {
          key: row.sessionId,
          type: 'button',
          role: 'option',
          'aria-selected': index === active,
          'aria-checked': checked.includes(row.sessionId),
          'data-active': index === active ? 'true' : 'false',
          'data-checked': checked.includes(row.sessionId) ? 'true' : 'false',
          className: 'dc-picker-row',
          onMouseEnter: () => setActive(index),
          onClick: () => toggle(row.sessionId),
        },
        h('span', { className: 'dc-picker-box', 'aria-hidden': true },
          checked.includes(row.sessionId)
            ? h('svg', { viewBox: '0 0 16 16', width: 12, height: 12 },
                h('path', { d: 'M3.5 8.5l3 3 6-7', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
            : null),
        h('span', { className: 'dc-picker-text' },
          h('span', { className: 'dc-picker-label' }, row.displayTitle ?? row.label ?? row.sessionId),
          h('span', { className: 'dc-picker-hint' },
            row.sameWorkspace === true ? translate('picker.current') : (row.cwd ?? translate('picker.other'))))))

        const list = h('div', { className: 'dc-picker-list', role: 'listbox', 'aria-label': translate('picker.title') },
          state.phase === 'loading' && rows.length === 0
            ? h('div', { className: 'dc-picker-note' }, translate('picker.loading'))
            : null,
          state.phase === 'failed'
            ? h('div', { className: 'dc-picker-note' }, translate('picker.failed'))
            : null,
          state.phase === 'ready' && rows.length === 0
            ? h('div', { className: 'dc-picker-note' }, translate('picker.empty'))
            : null,
          ...rowNodes)

        const footer = h('div', { className: 'dc-picker-foot' },
          h('button', {
            type: 'button',
            className: 'dc-picker-add',
            disabled: rows.length === 0,
            onClick: submit,
          }, checked.length > 0
            ? `${translate('picker.add')} (${checked.length})`
            : translate('picker.add')))

        return createPortal(h('div', {
          className: 'dc-picker',
          role: 'dialog',
          'aria-label': translate('picker.title'),
          style: { left: `${placement.left}px`, bottom: `${placement.bottom}px`, width: `${placement.width}px` },
        },
        h('div', { className: 'dc-picker-head' }, translate('picker.title')),
        h('input', {
          ref: inputRef,
          className: 'dc-picker-search',
          type: 'search',
          value: query,
          placeholder: translate('picker.search'),
          'aria-label': translate('picker.search'),
          onChange: event => setQuery(event.target.value),
          onKeyDown: event => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              setActive(index => Math.min(rows.length - 1, index + 1))
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              setActive(index => Math.max(0, index - 1))
            } else if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          },
        }),
        list,
        footer), document.body)
      }

      /**
       * The frame-level status line: transient, unlike a composer info notice,
       * and styled like the host's own toast (solid surface, leading warning
       * glyph on failures) so a refusal is read, not missed.
       */
      function Hud() {
        const state = useHud()
        if (state.text === '') return null
        const error = state.tone === 'error'
        return h('div', {
          className: 'dc-toast',
          role: error ? 'alert' : 'status',
          'aria-live': error ? 'assertive' : 'polite',
          'data-tone': state.tone,
        },
        error
          ? h('span', { className: 'dc-toast-icon', 'aria-hidden': true },
              h('svg', { width: 18, height: 18, viewBox: '0 0 16 16', focusable: false },
                h('path', { d: 'M8 2.2 14.5 13.4H1.5z', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
                h('path', { d: 'M8 6.2v3.4M8 11.6v.1', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' })))
          : null,
        h('span', { className: 'dc-toast-text' }, state.text))
      }

      /** The ambient composer-dock cell: registers the instance and hosts the drop outline. */
      function Dock(props) {
        const sessionId = props.sessionId
        const state = useDrag()
        const current = useSettings()
        const hint = useSeen()
        const translate = useT()
        const rootRef = useRef(null)
        const addRef = useRef(null)
        const [pickerOpen, setPickerOpen] = useState(false)
        const closePicker = useCallback(() => { setPickerOpen(false) }, [])
        const pickSessions = useCallback(ids => {
          setPickerOpen(false)
          addSessions(props.sessionId, ids)
        }, [props.sessionId])

        useEffect(() => {
          const entry = { sessionId, root: rootRef.current, actions: props.inputActions ?? null }
          instances.set(sessionId, entry)
          if (latest === null) latest = entry
          return () => {
            if (instances.get(sessionId) === entry) instances.delete(sessionId)
            if (latest !== entry) return
            const next = instances.values().next()
            latest = next.done ? null : next.value
          }
        }, [sessionId])

        useEffect(() => {
          const entry = instances.get(sessionId)
          if (entry !== undefined) {
            entry.root = rootRef.current
            entry.actions = props.inputActions ?? null
          }
        })

        return h('div', { ref: rootRef, className: 'dc-dock', 'data-drag-context': '' },
          current.enabled
            ? h('div', { className: 'dc-dock-row' },
                h('button', {
                  ref: addRef,
                  type: 'button',
                  className: 'dc-add',
                  'aria-label': translate('dock.add'),
                  title: translate('dock.add'),
                  'aria-expanded': pickerOpen,
                  'aria-haspopup': 'dialog',
                  onClick: () => setPickerOpen(open => !open),
                }, h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false },
                  h('path', { d: 'M8 2.5v11M2.5 8h11', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))),
                hint.seen || hint.retired
                  ? null
                  : h('p', { className: state.armed ? 'dc-tip dc-tip-hidden' : 'dc-tip' }, translate('dock.tip')))
            : null,
          h(SessionPicker, {
            open: pickerOpen && current.enabled,
            anchor: addRef,
            sessionId,
            onPickMany: pickSessions,
            onClose: closePicker,
          }))
      }

      /** The settings page: preferences live in the browser that renders them. */
      function SettingsPage() {
        const current = useSettings()
        const translate = useT()
        const [limitText, setLimitText] = useState(String(current.maxChars))
        const [status, setStatus] = useState('')
        useEffect(() => { setLimitText(String(current.maxChars)) }, [current.maxChars])

        const atDefaults = current.enabled === DEFAULTS.enabled
          && current.maxChars === DEFAULTS.maxChars
          && current.fencedCode === DEFAULTS.fencedCode
        const invalid = !/^\d+$/u.test(limitText) || Number(limitText) < TEXT_LIMIT_MIN || Number(limitText) > TEXT_LIMIT_MAX

        const commitLimit = () => {
          const parsed = Number(limitText)
          if (!Number.isFinite(parsed) || limitText.trim() === '') {
            setLimitText(String(current.maxChars))
            return
          }
          const next = clampLimit(parsed)
          setLimitText(String(next))
          setSettings({ maxChars: next })
        }

        const switchButton = (key, checked, labelId) => h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-labelledby': labelId,
          className: 'dc-switch',
          onClick: () => setSettings({ [key]: !checked }),
        }, h('span', { className: 'dc-thumb', 'aria-hidden': true }))

        return h('div', { className: 'dc-settings' },
          h('div', { className: 'dc-settings-head' },
            h('h2', { className: 'dc-settings-title' }, translate('settings.title')),
            h('p', { className: 'dc-settings-desc' }, translate('settings.description'))),
          h('div', { className: 'dc-field' },
            h('div', { className: 'dc-field-text' },
              h('span', { className: 'dc-field-label', id: 'dc-enabled-label' }, translate('settings.enabled')),
              h('p', { className: 'dc-hint' }, translate('settings.enabledHint'))),
            switchButton('enabled', current.enabled, 'dc-enabled-label')),
          h('div', { className: 'dc-field' },
            h('div', { className: 'dc-field-text' },
              h('label', { className: 'dc-field-label', htmlFor: 'dc-limit' }, translate('settings.maxChars')),
              h('p', { className: 'dc-hint', id: 'dc-limit-hint' }, invalid
                ? translate('settings.maxCharsInvalid')
                : translate('settings.maxCharsHint'))),
            h('input', {
              id: 'dc-limit',
              className: 'dc-number',
              type: 'number',
              min: TEXT_LIMIT_MIN,
              max: TEXT_LIMIT_MAX,
              step: 100,
              value: limitText,
              'aria-describedby': 'dc-limit-hint',
              'aria-invalid': invalid,
              onChange: event => setLimitText(event.target.value),
              onBlur: commitLimit,
              onKeyDown: event => { if (event.key === 'Enter') commitLimit() },
            })),
          h('div', { className: 'dc-field' },
            h('div', { className: 'dc-field-text' },
              h('span', { className: 'dc-field-label', id: 'dc-fence-label' }, translate('settings.fencedCode')),
              h('p', { className: 'dc-hint' }, translate('settings.fencedCodeHint'))),
            switchButton('fencedCode', current.fencedCode, 'dc-fence-label')),
          h('div', { className: 'dc-settings-actions' },
            h('button', {
              type: 'button',
              className: 'dc-text-button',
              disabled: atDefaults,
              onClick: () => {
                setSettings({ ...DEFAULTS })
                setStatus(translate('settings.resetDone'))
              },
            }, translate('settings.reset')),
            h('span', { className: 'dc-status', role: 'status', 'aria-live': 'polite' }, status)))
      }

      return {
        installStyles,
        installGesture,
        installSessionMenu,
        installActivation,
        installFileDrag,
        Dock,
        SettingsPage,
        Hud,
        DropTargetOverlay,
        AnswerQuoteAction,
        t,
        /** Internal: the picker's loader, exposed for the behaviour harness. */
        loadCandidates,
        /** Internal: the batch inserter, exposed for the behaviour harness. */
        addSessions,
      }
    }

    const plugin = {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const feature = createFeature(ctx)
        // Internal handle for the behaviour harness; not a host-facing API.
        plugin.feature = feature
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'drag-context: dictionaries')
        feature.installStyles()
        feature.installGesture()
        feature.installSessionMenu()
        feature.installActivation()
        feature.installFileDrag()
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'drag-context',
          order: 2,
        }, feature.Dock))
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'drag-context',
          order: 80,
          label: () => feature.t('settings.title'),
          locale: NS,
        }, feature.SettingsPage))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'drag-context',
          label: () => feature.t('settings.icon'),
          locale: NS,
        }, SectionDragIcon))
        ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon',
          key: MENU_ICON,
        }, MenuDragIcon))
        ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
          name: 'conversation.chat.assistant-actions',
          id: 'drag-context.answer',
          order: 20,
        }, feature.AnswerQuoteAction))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'drag-context.status',
          locale: NS,
        }, feature.Hud))
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'drag-context.drop-target',
          locale: NS,
        }, feature.DropTargetOverlay))
      },
    }
    return plugin
  },
})
