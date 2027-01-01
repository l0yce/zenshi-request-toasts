// @ts-check
// Copyright (c) 2026 BigPizzaV3 · MIT，见 LICENSE。
/** @typedef {Record<string, number>} Config */
/** @typedef {{id: string, label?: string, providerLabel?: string, model?: string}} Endpoint */
/** @typedef {{appearance?: {locale?: string}, routing?: {endpoints?: Endpoint[]}}} Settings */
/** @typedef {{inputTokens: number, outputTokens: number}} Usage */
/** @typedef {{reqId: string, timestamp: number, sourceId?: string, groupId?: string, toNode?: string, nextNode?: string, targetNode?: string, durationMs?: number, usage?: Usage, error?: string, statusCode?: number}} Route */
/** @typedef {{node?: string, group?: string, start?: number}} Trace */
/** @typedef {{node: string, group: string, duration?: number, usage?: Usage, ok: boolean, status: string, time: number}} Entry */
/** @typedef {{invoke(method: 'settings.get', args: {}): Promise<Settings>, invoke(method: 'plugins.list', args: {}): Promise<{id: string, enabled: boolean, installed: boolean}[]>, onEvent(fn: (event: {type: string, payload: unknown}) => void): () => void}} Bridge */
/** @typedef {Window & {zenshiBridge?: Bridge, zenshiRequestToasts?: {update(config: Config): void, dispose(): void}}} Desktop */

// 以独立函数在 Zenshi 主窗口执行，不捕获主进程变量。
/** @param {Config | null} initial */
export function render(initial) {
  const desktop = /** @type {Desktop} */ (window);
  if (!initial) return desktop.zenshiRequestToasts?.dispose();
  if (desktop.zenshiRequestToasts) return desktop.zenshiRequestToasts.update(initial);
  const bridge = desktop.zenshiBridge;
  if (!bridge) return;

  const host = document.createElement('div');
  host.id = 'zenshi-request-toasts';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `
    :host { position: fixed; z-index: 49; pointer-events: none; width: min(300px, 100vw); }
    .rt-stack { display: flex; flex-direction: column; align-items: flex-end; }
    .rt-item {
      display: grid;
      grid-template-rows: 0fr;
      width: 100%;
      opacity: 0;
      transform: translateX(24px);
      transition: grid-template-rows 280ms cubic-bezier(.2,.8,.2,1), opacity 600ms ease,
                  transform 280ms cubic-bezier(.2,.8,.2,1);
    }
    .rt-item[data-state="shown"] { grid-template-rows: 1fr; transform: none; }
    .rt-item[data-state="leaving"] {
      grid-template-rows: 0fr;
      opacity: 0 !important;
      transition: grid-template-rows 360ms ease 420ms, opacity 520ms ease, transform 280ms ease;
    }
    .rt-clip { min-height: 0; overflow: hidden; }
    .rt-card {
      position: relative;
      margin-top: 8px;
      padding: 9px 12px 9px 16px;
      border-radius: 10px;
      border: 1px solid var(--zenshi-border, rgba(255,255,255,.08));
      background: color-mix(in srgb, var(--zenshi-card, #1c1c20) 94%, transparent);
      color: var(--zenshi-fg, #e8e8ea);
      box-shadow: 0 6px 20px rgba(0,0,0,.28);
      backdrop-filter: blur(8px);
      font-size: 12px;
      line-height: 1.45;
      font-variant-numeric: tabular-nums;
    }
    .rt-card::before {
      content: "";
      position: absolute;
      left: 6px; top: 9px; bottom: 9px;
      width: 3px;
      border-radius: 2px;
      background: var(--zenshi-success, #3fa76b);
    }
    .rt-item[data-ok="false"] .rt-card::before { background: var(--zenshi-error, #e5534b); }
    .rt-row { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
    .rt-model, .rt-relay { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rt-model { font-size: 13px; font-weight: 600; }
    .rt-duration { flex: none; font-weight: 600; }
    .rt-meta { margin-top: 2px; opacity: .78; }
    .rt-tokens, .rt-status { flex: none; white-space: nowrap; }
    .rt-item[data-ok="false"] .rt-status { color: var(--zenshi-error, #e5534b); }
    @media (prefers-reduced-motion: reduce) {
      .rt-item, .rt-item[data-state="leaving"] { transition: opacity 200ms linear; transform: none; }
    }
    @media (prefers-contrast: more), (forced-colors: active) {
      .rt-item[data-state="shown"], .rt-meta { opacity: 1 !important; }
      .rt-card { border-color: currentColor; background: var(--zenshi-card, Canvas); }
    }
  `;
  const stack = document.createElement('div');
  stack.className = 'rt-stack';
  stack.setAttribute('role', 'log');
  stack.setAttribute('aria-live', 'polite');
  root.append(style, stack);

  /** @param {number} n */
  function compact(n) {
    const unit = n >= 1e6 ? 1e6 : n >= 1e3 ? 1e3 : 1;
    if (unit === 1) return String(n);
    return (n / unit).toFixed(n >= unit * 10 ? 0 : 1).replace(/\.0$/, '') + (unit === 1e6 ? 'M' : 'K');
  }

  /** @param {number | undefined} ms */
  function duration(ms) {
    if (ms == null || !Number.isFinite(ms)) return '—';
    const seconds = Math.max(0, ms) / 1000;
    if (seconds < 10) return `${seconds.toFixed(1)} s`;
    const rounded = Math.round(seconds);
    if (seconds < 100) return `${rounded} s`;
    return `${Math.floor(rounded / 60)} m ${rounded % 60} s`;
  }

  /** @param {string} token */
  function maskToken(token) {
    if (token.length <= 2) return `${token[0] || ''}*`;
    if (token.length <= 4) return `${token[0]}**${token.slice(-1)}`;
    return `${token.slice(0, 2)}***${token.slice(-1)}`;
  }

  /** @param {string} name */
  function maskRelay(name) {
    const masked = name.replace(
      /(^|[^A-Za-z0-9._%+*-])([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g,
      (_, lead, user, domain) => `${lead}${maskToken(user)}@${domain}`,
    );
    const match = /^((?:ChatGPT|Copilot|SuperGrok|GitHub Copilot)[^·]*·\s*)(.+)$/.exec(masked);
    if (!match || /[@*]/.test(match[2])) return masked;
    return match[1] + maskToken(match[2].trim());
  }

  /** @param {string} cls @param {string} value */
  function span(cls, value) {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = value;
    return el;
  }

  let config = initial;
  let language = navigator.language;
  /** @type {Map<HTMLDivElement, ReturnType<typeof setTimeout>>} */
  const timers = new Map();
  /** @type {HTMLDivElement[]} */
  const live = [];
  /** @type {Entry[]} */
  const pending = [];

  function restyle() {
    while (live.length > config.maxVisible) dismiss(live[0]);
    live.forEach((node, index) => {
      node.style.opacity = String(Math.max(0.35, 1 - (live.length - 1 - index) * 0.17));
    });
  }

  /** @param {HTMLDivElement} node */
  function dismiss(node) {
    clearTimeout(timers.get(node));
    live.splice(live.indexOf(node), 1);
    node.dataset.state = 'leaving';
    node.setAttribute('aria-hidden', 'true');
    timers.set(node, setTimeout(() => {
      node.remove();
      timers.delete(node);
    }, 900));
  }

  /** @param {Entry} entry */
  function push(entry) {
    const endpoint = endpoints.get(entry.node);
    const model = maskRelay(endpoint?.model || entry.node || entry.group || '?');
    const relay = endpoint?.relay || maskRelay(entry.node || entry.group);
    const zh = language.toLowerCase().startsWith('zh');
    const node = document.createElement('div');
    node.className = 'rt-item';
    node.dataset.ok = String(entry.ok);
    const clip = document.createElement('div');
    clip.className = 'rt-clip';
    const card = document.createElement('div');
    card.className = 'rt-card';
    const head = document.createElement('div');
    head.className = 'rt-row';
    head.append(span('rt-model', model), span('rt-duration', duration(entry.duration)));
    const meta = document.createElement('div');
    meta.className = 'rt-row rt-meta';
    meta.append(span('rt-relay', relay));
    const u = entry.usage;
    if (u) meta.append(span('rt-tokens', `↑${compact(u.inputTokens)} ↓${compact(u.outputTokens)}`));
    const status = entry.ok ? (zh ? '✓ 成功' : '✓ OK') : (zh ? '✕ 失败' : '✕ Failed');
    meta.append(span('rt-status', entry.status ? `${status} ${entry.status}` : status));
    card.append(head, meta);
    clip.append(card);
    node.append(clip);
    if (!host.isConnected) document.body.append(host);
    stack.append(node);
    live.push(node);
    void node.offsetHeight;
    node.dataset.state = 'shown';
    timers.set(node, setTimeout(() => { dismiss(node); restyle(); }, config.lifetimeSeconds * 1000));
    restyle();
  }

  /** @param {Config} next */
  function update(next) {
    config = next;
    host.style.right = `min(${config.rightOffset}px, max(0px, 100vw - 300px))`;
    host.style.bottom = `min(${config.bottomOffset}px, max(0px, 100vh - 72px))`;
    restyle();
  }

  /** @type {Map<string, {model: string, relay: string}>} */
  const endpoints = new Map();
  /** @type {Map<string, Trace | null>} */
  const requests = new Map();
  /** @type {boolean | undefined} */
  let enabled;
  let ready = false;

  function flush() {
    if (!enabled || !ready || document.hidden) return;
    pending.splice(0).slice(-config.maxVisible).forEach(push);
  }

  /** @param {Settings} settings */
  function settingsChanged({ appearance, routing }) {
    const locale = appearance?.locale;
    language = locale && locale !== 'system' ? locale : navigator.language;
    endpoints.clear();
    for (const ep of routing?.endpoints ?? []) {
      endpoints.set(ep.id, { model: ep.model || ep.id, relay: maskRelay(ep.providerLabel || ep.label || ep.id) });
    }
    ready = true;
    flush();
  }

  /** @param {string} type @param {Route} p */
  function route(type, p) {
    const id = p.reqId;
    if (enabled === false || typeof id !== 'string' || !id || id.startsWith('sim-') || p.sourceId === 'route-simulator') return;
    const prev = requests.get(id);
    if (prev === null) return;
    const trace = prev ?? {};
    if (!prev && requests.size >= 400) requests.delete(requests.keys().next().value ?? '');
    if (type === 'route:dispatch') {
      requests.set(id, { start: p.timestamp, group: p.groupId });
    } else if (type === 'route:hop' || type === 'route:failover') {
      trace.node = p.toNode || p.nextNode;
      requests.set(id, trace);
    } else if (type === 'route:complete' || type === 'route:error') {
      requests.set(id, null);
      const node = p.targetNode || trace.node || '';
      const ok = type === 'route:complete' && !(Number(p.statusCode) >= 400);
      const status = p.statusCode || /\bHTTP\s+([45]\d\d)\b/i.exec(p.error || '')?.[1];
      const entry = {
        node, group: trace.group || '',
        duration: p.durationMs ?? (trace.start == null ? undefined : p.timestamp - trace.start),
        ok, status: !ok && status ? String(status) : '', usage: p.usage, time: p.timestamp,
      };
      pending.push(entry);
      pending.sort((a, b) => a.time - b.time);
      if (pending.length > config.maxVisible) pending.shift();
      flush();
    }
  }

  function clear() {
    timers.forEach(timer => clearTimeout(timer));
    timers.clear();
    live.length = pending.length = 0;
    requests.clear();
    stack.replaceChildren();
    host.remove();
  }

  // 0.1.43 切换插件后会刷新命令列表，但已打开的会话可能仍持有旧插件实例。
  let revision = 0;
  async function checkEnabled() {
    const current = ++revision;
    const list = await bridge?.invoke('plugins.list', {}).catch(() => undefined);
    if (current !== revision) return;
    enabled = !!list?.some(p => p.installed && p.enabled &&
      (p.id === 'local.zenshi-request-toasts' || p.id === 'local.pkg.zenshi-request-toasts'));
    if (enabled) flush();
    else clear();
  }
  const unsubscribe = bridge.onEvent(({ type, payload }) => {
    if (type === 'settings:updated') settingsChanged(/** @type {Settings} */ (payload));
    if (type === 'slashCommands:updated') void checkEnabled();
    if (type.startsWith('route:') && payload) route(type, /** @type {Route} */ (payload));
  });
  document.addEventListener('visibilitychange', flush);
  desktop.zenshiRequestToasts = {
    update,
    dispose() {
      revision++;
      enabled = false;
      unsubscribe();
      document.removeEventListener('visibilitychange', flush);
      clear();
      delete desktop.zenshiRequestToasts;
    },
  };
  update(initial);
  void checkEnabled();
  void bridge.invoke('settings.get', {}).then(settings => {
    if (!ready) settingsChanged(settings);
  }).catch(() => settingsChanged({}));
}
