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
      'chip.session': 'Session',
      'chip.selection': 'Selection',
      'chip.selectionTitle': 'Dragged selection',
      'chip.chars': '{count} characters',
      'chip.truncated': 'truncated',
      'provenance.turn': 'Turn {turn}',
      'provenance.you': 'you',
      'provenance.assistant': 'assistant',
      'provenance.turnRole': 'Turn {turn} · {role}',
      'kind.session': 'Session',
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
      'chip.session': '会话',
      'chip.selection': '选中文本',
      'chip.selectionTitle': '拖入的选区',
      'chip.chars': '{count} 字',
      'chip.truncated': '已截断',
      'provenance.turn': '第 {turn} 轮',
      'provenance.you': '你',
      'provenance.assistant': '助手',
      'provenance.turnRole': '第 {turn} 轮 · {role}',
      'kind.session': '会话',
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
  position: fixed; top: 96px; left: 50%; z-index: 1100; transform: translateX(-50%);
  pointer-events: none;
  max-width: min(560px, calc(100vw - 48px)); box-sizing: border-box;
  padding: 8px 14px; border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-toast-bg, var(--dsw-alias-bg-overlay));
  color: var(--dsw-alias-toast-label, var(--dsw-alias-label-primary));
  box-shadow: var(--dsw-shadow-lv3); font-size: 13px; line-height: 20px;
  animation: dc-toast-in 140ms ease-out;
}
.dc-toast[data-tone='error'] { color: var(--dsw-alias-state-error-primary); }
@keyframes dc-toast-in { from { opacity: 0; transform: translate(-50%, -4px); } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) {
  .dc-overlay, .dc-thumb { transition: none; }
  .dc-toast { animation: none; }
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
      return { turn, role }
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
      const drag = createStore({ armed: false, over: false, kind: null })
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
        }, tone === 'error' ? 4000 : 2200)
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
       * The end of the draft in the host's detect projection: every chip
       * occupies one character there while the clipboard projection expands it.
       * @param snapshot - current input state.
       * @returns an insertion span at the document end.
       */
      function appendSpan(snapshot) {
        const occurrences = Array.isArray(snapshot.occurrences) ? snapshot.occurrences : []
        const shrink = occurrences.reduce((total, item) => total + Math.max(0, (item.length ?? 0) - 1), 0)
        const end = Math.max(0, snapshot.draft.length - shrink)
        return { start: end, end, draftRev: snapshot.draftRev }
      }

      /**
       * Insert one chip at the folded document end.
       * @param input - the Session's input facade.
       * @param chip - chip payload.
       * @param snapshot - input state the span is derived from.
       * @returns whether the host applied the edit.
       */
      function insertChip(input, chip, snapshot) {
        if (typeof input.insertReference !== 'function') return false
        try {
          return input.insertReference(chip, appendSpan(snapshot)) === true
        } catch (error) {
          console.warn('[drag-context] reference insert failed:', error)
          return false
        }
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
       * Insert one session chip.
       * @param targetSession - conversation receiving the context.
       * @param sourceSession - referenced session.
       * @returns what happened, so a batch can aggregate one status line.
       */
      function insertSessionRef(targetSession, sourceSession) {
        if (targetSession === sourceSession) return 'self'
        const input = requireInput(targetSession)
        if (input === undefined) return 'failed'
        let snapshot = input.state.getSnapshot()
        if (snapshot.phase !== 'plain') return 'busy'
        const title = sessionTitle(sourceSession)
        const mention = sessionMention(title, sourceSession)
        const uri = `dsh-session:${encodeSessionId(sourceSession)}`
        const existing = new Set(snapshot.draft.match(/dsh-session:[A-Za-z0-9_-]+/gu) ?? [])
        if (existing.has(uri)) return 'duplicate'
        if (existing.size >= MAX_SESSION_REFERENCES) return 'limit'
        // The shipped source keeps the draft sendable after an uninstall: an
        // unknown source has no serializer and the Host refuses the send.
        const chip = { source: 'reference', ref: mention, label: title, appearance: 'session', clipboardText: mention }
        const instance = instances.get(targetSession)
        const actions = instance === undefined || instance.actions === null ? null : instance.actions
        // The host appends a space AFTER a chip but never before it, so a chip
        // behind typed text would read "hello@[Beta]…". Reserve the separator
        // through the same span channel first.
        if (actions !== null && typeof actions.insertText === 'function'
          && snapshot.draft.trim() !== '' && !/\s$/u.test(snapshot.draft)) {
          try {
            if (actions.insertText(' ', appendSpan(snapshot)) === true) snapshot = input.state.getSnapshot()
          } catch (error) {
            console.warn('[drag-context] separator insert failed:', error)
          }
        }
        let applied = insertChip(input, chip, snapshot)
        if (!applied && actions !== null && typeof actions.captureInsertion === 'function') {
          // A draft carrying quote chips folds differently from `occurrences`
          // alone, so the append span can miss. The caret is the fallback the
          // host itself guards by revision.
          try {
            const caret = actions.captureInsertion()
            if (caret !== undefined) applied = input.insertReference(chip, caret) === true
          } catch (error) {
            console.warn('[drag-context] caret insert failed:', error)
          }
        }
        if (!applied) {
          // Without the chip channel the mention still reaches the model: the
          // Host parses the canonical mention out of ordinary message text.
          applied = input.insertQuote(mention, { label: t('chip.session'), title, body: title })
        }
        return applied ? 'added' : 'failed'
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
        const limit = settings.get().maxChars
        const clipped = clipCodePoints(text, limit)
        const oversize = clipped.length !== text.length
        const fenced = settings.get().fencedCode && looksLikeCode(clipped) && !clipped.includes('```')
        const payload = fenced ? `\`\`\`\n${clipped}\n\`\`\`` : clipped
        const role = provenance === undefined || provenance.role === undefined
          ? undefined
          : t(provenance.role === 'user' ? 'provenance.you' : 'provenance.assistant')
        const title = provenance === undefined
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
          drag.set({ armed: false, over: false, kind: null })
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
          drag.set({ armed: false, over: false, kind: null })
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
            armed = { kind: 'message', text: payload.text, provenance: payload.turn === undefined ? undefined : { turn: payload.turn, role: 'assistant' } }
            drag.set({ armed: true, over: false, kind: 'message' })
            return
          }
          const row = target.closest('[data-row-key]')
          const key = row === null ? null : row.getAttribute('data-row-key')
          if (typeof key === 'string' && key.startsWith('session:')) {
            armed = { kind: 'session', sessionId: key.slice('session:'.length) }
            drag.set({ armed: true, over: false, kind: 'session' })
            return
          }
          const text = readSelection()
          if (text.trim() === '') return
          armed = { kind: 'text', text, provenance: provenanceOf(target) }
          drag.set({ armed: true, over: false, kind: 'text' })
        }

        const onDragOver = event => {
          if (!settings.get().enabled) return
          if (startedInsideComposer) return
          const transfer = event.dataTransfer
          if (transfer === null || foreignTransfer(transfer)) return
          if (composerCardOf(event.target) === null) {
            if (drag.get().over) drag.set({ over: false })
            return
          }
          const effect = claimedEffect(transfer)
          if (effect === 'none') return
          event.preventDefault()
          transfer.dropEffect = effect
          const current = drag.get()
          const kind = armed === null ? 'text' : armed.kind
          if (!current.armed || !current.over || current.kind !== kind) {
            drag.set({ armed: true, over: true, kind })
          }
        }

        const onDragLeave = event => {
          if (drag.get().over && composerCardOf(event.target) === null) drag.set({ over: false })
        }

        const onDrop = event => {
          const plan = armed
          const internal = startedInsideComposer
          reset()
          if (internal || !settings.get().enabled) return
          const card = composerCardOf(event.target)
          if (card === null) return
          const transfer = event.dataTransfer
          if (transfer === null || foreignTransfer(transfer)) return
          const instance = instanceForCard(card) ?? latest
          if (instance === null) return
          const payload = transfer.getData('text/plain')
          event.preventDefault()
          event.stopPropagation()
          if (plan !== null && plan.kind === 'session') {
            addSessions(instance.sessionId, [plan.sessionId])
            return
          }
          if (plan !== null && plan.kind === 'text') {
            addSelection(instance.sessionId, plan.text, plan.provenance)
            return
          }
          if (plan !== null && plan.kind === 'message') {
            addSelection(instance.sessionId, plan.text, plan.provenance, 'notify.answerAdded')
            return
          }
          const dropped = transfer.getData(MESSAGE_DRAG_TYPE)
          const message = readMessagePayload(dropped)
          if (message !== null) {
            addSelection(
              instance.sessionId,
              message.text,
              message.turn === undefined ? undefined : { turn: message.turn, role: 'assistant' },
              'notify.answerAdded',
            )
            return
          }
          const sessionId = sessionIdFromPayload(payload)
          if (sessionId !== undefined) addSessions(instance.sessionId, [sessionId])
          else addSelection(instance.sessionId, payload)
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

      /** The composer outline and its one-line drop label. */
      function Overlay(props) {
        const { active, over, label, root } = props
        const [rect, setRect] = useState(null)

        /** The composer card owned by one dock cell. */
        const cardOf = () => {
          const dock = root.current === null ? null : root.current.closest('[data-composer-dock]')
          const parent = dock === null ? null : dock.parentElement
          return parent === null ? null : parent.querySelector('[data-composer-card]')
        }

        useEffect(() => {
          if (!active) {
            setRect(null)
            return undefined
          }
          let frame = 0
          let last = null
          const measure = () => {
            const card = cardOf()
            const next = card === null ? null : card.getBoundingClientRect()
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
        }, [active, root])

        if (!active || rect === null) return null
        return createPortal(h('div', {
          className: over ? 'dc-overlay dc-overlay-over' : 'dc-overlay',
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
        const provenance = { turn: node.turn, role: 'assistant' }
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

      /** The frame-level status line: transient, unlike a composer info notice. */
      function Hud() {
        const state = useHud()
        if (state.text === '') return null
        return h('div', {
          className: 'dc-toast',
          role: 'status',
          'aria-live': 'polite',
          'data-tone': state.tone,
        }, state.text)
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

        const kind = translate(state.kind === 'session'
          ? 'kind.session'
          : state.kind === 'message' ? 'kind.message' : 'kind.text')
        const label = state.over
          ? `${kind} · ${translate('overlay.drop')}`
          : `${kind} · ${translate('overlay.hint')}`
        return h('div', { ref: rootRef, className: 'dc-dock', 'data-drag-context': '' },
          h('style', {}, STYLE),
          h(Overlay, { active: state.armed && current.enabled, over: state.over, label, root: rootRef }),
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
          h('style', {}, STYLE),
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
        installGesture,
        installSessionMenu,
        Dock,
        SettingsPage,
        Hud,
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
        feature.installGesture()
        feature.installSessionMenu()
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
      },
    }
    return plugin
  },
})
