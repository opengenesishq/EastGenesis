'use strict'
// Execute the real Composer, submission hooks and receipt reducer. A minimal
// hook host exposes the rendered controls without mounting any browser.
const assert = require('node:assert/strict')
const { resolve, dirname } = require('node:path')
const { Module } = require('node:module')
const { transformSync } = require('esbuild')
const root = resolve(__dirname, '../../src/renderer/src')
const copy = item => JSON.parse(JSON.stringify(item))
const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
const find = (node, predicate) => {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const item of node) { const hit = find(item, predicate); if (hit) return hit }
  } else if (node.props) return predicate(node) ? node : find(node.props.children, predicate)
}

module.exports = function composerHarness({ sessions, send, save, source }) {
  let host, serial = 0, manifest
  const pending = [], copies = []
  const state = { activeId: null, sessions, settings: { language: 'en' }, providers: [], projectWorkspaces: [], workbench: {} }
  const store = {
    getState: () => state, nextId: () => 'optimistic-' + (++serial),
    setState(change) {
      const next = change(state)
      // Keep the synthetic window registry current after optimistic updates.
      if (next.sessions) Object.assign(sessions, next.sessions)
      Object.assign(state, next, { sessions })
    }
  }
  const useStore = Object.assign(fn => fn(state), store)
  const data = new Map()
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value),
    get length() { return data.size }, key: index => Array.from(data.keys())[index], removeItem: key => data.delete(key) }
  const api = {
    sendMessageWithReceipt: send,
    saveDraftCopy(id, text) {
      const promise = save(id, text)
      copies.push({ id, text, promise })
      return promise
    }
  }
  global.window = Object.assign(new EventTarget(), { localStorage: storage, agentDesk: api })
  const slot = () => host.cells[host.index++] ??= {}
  const hooks = {
    useState(start) {
      const cell = slot()
      if (!('value' in cell)) cell.value = typeof start === 'function' ? start() : start
      cell.update ??= action => { cell.value = typeof action === 'function' ? action(cell.value) : action }
      return [cell.value, cell.update]
    },
    useMemo(fn, deps) {
      const cell = slot()
      if (!same(cell.deps, deps)) { cell.deps = deps; cell.value = fn() }
      return cell.value
    },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps) },
    useRef(start) { return hooks.useMemo(() => ({ current: start }), []) },
    useId() { return hooks.useMemo(() => 'notice-' + (++serial), []) },
    useSyncExternalStore(_subscribe, snapshot) { return snapshot() },
    useEffect(fn, deps) {
      const cell = slot()
      if (!same(cell.deps, deps)) {
        cell.deps = deps
        host.effects.push(() => { cell.cleanup?.(); cell.cleanup = fn() })
      }
    }
  }
  hooks.useLayoutEffect = hooks.useEffect
  const mount = fn => {
    const instance = { cells: [], effects: [] }
    return (...args) => {
      host = instance
      host.index = 0
      const node = fn(...args)
      instance.effects.splice(0).forEach(fn => fn())
      return node
    }
  }
  const jsx = (type, props) => ({ type, props })
  const visual = {
    useT: () => key => key, useExperienceProjection: () => ({}), lastTurnWasLocalReview: () => false,
    sessionRoutingForm: () => ({ kind: 'fixed' }), sessionRoutingLabel: meta => meta.model,
    projectedComposerCommands: () => [], shouldLoadProjectedPluginRegistry: () => false,
    useKeyLayer() {}, useAutosizeTextarea() {}, useSessionInputs: () => ({ ready: true, records: [], behavior: 'manual' }),
    EGButton: 'button', EGTextarea: 'textarea', EGNotice: 'notice',
    useOutboundContextPreview(input) {
      return { request: hooks.useMemo(() => input, [input.receiverKey, input.text, input.images, input.documents]),
        manifest, allowed: !!manifest && !manifest.blocked, pending: false, retry() {}, checkNow() {} }
    }
  }
  const loaded = new Map()
  function load(file) {
    const path = resolve(root, file)
    if (loaded.has(path)) return loaded.get(path)
    const mod = new Module(path)
    mod.require = id => {
      if (id === 'react') return hooks
      if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx }
      if (id === '../store' || id === '../../store') return { useStore, modelOptionsForProvider: () => [] }
      if (id.endsWith('ComposerOverflowNotice')) return load('components/composer/ComposerOverflowNotice.tsx')
      if (/\/(?:composer-(draft-inbox|draft-persistence|send-recovery|draft-transient)|task-window-context|useSessionComposerDraft|useComposerSubmission)$/.test(id)) {
        return load(resolve(dirname(path), id + '.ts'))
      }
      if (/\/(?:attachment-types|session-input-intent)$/.test(id)) return require(resolve(dirname(path), id + '.ts'))
      if (path.endsWith('.tsx')) return visual
      throw Error('Unexpected composer dependency ' + id)
    }
    mod._compile(transformSync(source(path), { format: 'cjs', loader: 'tsx', jsx: 'automatic', target: 'node24' }).code, path)
    loaded.set(path, mod.exports)
    return mod.exports
  }
  const persist = load('store/composer-draft-persistence.ts')
  const recover = load('store/composer-send-recovery.ts')
  const inbox = load('store/composer-draft-inbox.ts')
  const { sendActiveSessionMessage } = load('store/session-send.ts')
  const main = mount(load('components/Composer.tsx').default)
  const Notice = load('components/composer/ComposerOverflowNotice.tsx').default
  let notice, noticeId, after
  state.sendMessage = (payload, id, draft) => {
    assert.equal(id, state.activeId)
    const job = sendActiveSessionMessage(store, payload, draft).then(() => { after?.() })
    pending.push(job)
    return job
  }
  function render() {
    const props = { running: false }
    // Controlled re-render after the session change and inbox effects.
    main(props)
    const node = main(props)
    const p = find(node, n => n.type === Notice).props
    if (noticeId !== p.sessionId) { noticeId = p.sessionId; notice = mount(Notice) }
    const alert = notice(p)
    return { node, alert, slot: copy({ text: p.text, images: p.images, documents: p.documents }) }
  }
  function activate(id, zh = false) {
    state.activeId = id
    state.settings.language = zh ? 'zh' : 'en'
    manifest = undefined
    return render().slot
  }
  function type(text) {
    const target = { value: text, selectionStart: text.length }
    find(render().node, n => n.type === 'textarea').props.onChange({ target, currentTarget: target })
    return render().slot
  }
  function insert(original) {
    inbox.appendComposerDraft(state.activeId, { payload: {
      text: original.text, images: original.images.map(({ name, ...image }) => image), documents: original.documents
    }, imageNames: Object.fromEntries(original.images.map(item => [item.id, item.name])) })
    return render().slot
  }
  function action(name) {
    const button = find(render().alert, n => n.props['data-overflow-action'] === name)
    return button && !button.props.disabled ? button.props.onClick : undefined
  }
  return {
    activate, type, insert, copies, action, recover, storage,
    slot: () => render().slot,
    controls() {
      const { node, alert } = render()
      const input = find(node, n => n.type === 'textarea')
      const warning = find(alert, n => n.props['data-composer-overflow'])
      const row = find(alert, n => n.props.className === 'composer-recovery-copy')
      const buttons = part => {
        const names = []
        find(part, n => {
          if (n.type === 'button') names.push(n.props['data-overflow-action'])
          return false
        })
        return names
      }
      const description = find(warning, n => n.props.role === 'alert') ?? row
      const label = find(row, n => n.type === 'span')?.props.id
      return { warning: buttons(warning), copy: buttons(row),
        linked: !!description?.props.id && description.props.id === input.props['aria-describedby'],
        copyLinked: !!label && label === find(row, n => n.type === 'button')?.props['aria-describedby'] }
    },
    removeFiles() {
      const { node } = render()
      for (const image of [false, true]) {
        const tray = find(node, n => n.props.onRemove && Array.isArray(n.props.attachments) && !!n.props.onOcr === image)
        for (const file of tray?.props.attachments ?? []) tray.props.onRemove(file.id)
      }
      return render().slot
    },
    payload() {
      const slot = render().slot
      return { ...slot, images: slot.images.map(({ name, previewUrl, ...image }) => image) }
    },
    durable: id => persist.readComposerDraft(storage, id),
    persisted: needle => Array.from(data.values()).some(value => value.includes(needle)),
    settle: (id, result) => recover.settleComposerSend(id, result),
    overflow: id => recover.composerOverflow(id),
    async submit(preview, between, duplicate = false) {
      manifest = preview
      after = between
      const button = find(render().node, n => n.props.action === 'send')
      const prior = pending.length
      try {
        if (!button || button.props.disabled) return false
        button.props.onClick()
        if (duplicate) button.props.onClick()
        await Promise.resolve()
        await Promise.allSettled(pending.slice(prior))
        await Promise.resolve()
        render()
        return pending.length > prior
      } finally { after = undefined }
    },
    async exportAction(name) {
      const index = copies.length
      action(name)?.()
      if (index === copies.length) return
      const { id, text, promise } = copies[index], result = await promise
      await Promise.resolve()
      return { id, text, result, statusShown: !!find(render().alert, n => n.props.role === 'status') }
    }
  }
}
