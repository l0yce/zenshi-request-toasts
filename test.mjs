import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { options } from './index.mjs';
import { render } from './renderer.mjs';
import manifest from './zenshi-plugin.json' with { type: 'json' };

test('设置默认值、范围和整数条数', () => {
  const defaults = { lifetimeSeconds: 3, maxVisible: 3, bottomOffset: 220, rightOffset: 18 };
  assert.deepEqual(options({}), defaults);
  assert.deepEqual(options({ lifetimeSeconds: 4.5, bottomOffset: 0 }),
    { ...defaults, lifetimeSeconds: 4.5, bottomOffset: 0 });
  assert.deepEqual(options({ lifetimeSeconds: -2, maxVisible: 2.5, bottomOffset: 'abc', rightOffset: 2000 }),
    { lifetimeSeconds: 2, maxVisible: 3, bottomOffset: 220, rightOffset: 600 });
});

test('并发、重试去重、打码、后台补弹、停用和卸载', async () => {
  class Element {
    children = []; dataset = {}; style = {};
    attachShadow() { return this.shadowRoot = new Element(); }
    append(...els) { for (const el of els) { this.children.push(el); el.parent = this; el.isConnected = true; } }
    remove() { this.isConnected = false; if (this.parent) this.parent.children = this.parent.children.filter(x => x !== this); }
    replaceChildren() { this.children = []; }
    setAttribute() {}
    get text() { return this.textContent ?? this.children.map(el => el.text).join(' '); }
  }
  let event, visible, enabled = true;
  const window = { zenshiBridge: {
    onEvent(fn) { assert.equal(event, undefined); event = fn; return () => { event = undefined; }; },
    async invoke(method) {
      if (method === 'plugins.list') return [{ id: manifest.id, installed: true, enabled }];
      assert.equal(method, 'settings.get');
      return { appearance: { locale: 'zh-CN' }, routing: { endpoints: [
        { id: 'a', model: 'test-model', label: 'alice@example.org' },
        { id: 'b', model: 'model-b', label: 'Copilot · Alice' },
      ] } };
    },
  } };
  const document = { body: new Element(), createElement: () => new Element(),
    addEventListener(_, fn) { visible = fn; }, removeEventListener() { visible = undefined; } };
  const mount = runInNewContext(`(${render})`, { window, document, navigator: { language: 'en' }, setTimeout, clearTimeout });
  const emit = (type, reqId, data) => event({ type: `route:${type}`, payload: { reqId, timestamp: 3000, ...data } });
  const shown = () => document.body.children[0]?.shadowRoot.children[1].children.filter(n => n.dataset.state === 'shown') ?? [];
  const settle = () => new Promise(resolve => setImmediate(resolve));
  try {
    mount(options({}));
    emit('dispatch', 'one', { timestamp: 100 });
    emit('hop', 'one', { toNode: 'a' });
    emit('dispatch', 'two', { timestamp: 200 });
    emit('failover', 'two', { nextNode: 'b', statusCode: 500 });
    emit('complete', 'sim-0', {});
    assert.equal(shown().length, 0);
    emit('complete', 'two', { durationMs: 119900, usage: { inputTokens: 1200, outputTokens: 2200000 } });
    emit('error', 'one', { error: 'HTTP 429 rate limited: private text' });
    emit('error', 'one', {});
    await settle();
    assert.deepEqual(shown().map(n => n.text), [
      'model-b 2 m 0 s Copilot · Al***e ↑1.2K ↓2.2M ✓ 成功',
      'test-model 2.9 s al***e@example.org ✕ 失败 429',
    ]);
    assert.equal(shown()[0].style.opacity, '0.83');
    mount(options({ maxVisible: 1 }));
    assert.equal(shown().length, 1);
    document.hidden = true;
    emit('complete', 'three', { targetNode: 'b', timestamp: 4000 });
    emit('complete', 'four', { targetNode: 'a', timestamp: 3500 });
    assert.match(shown()[0].text, /429/);
    document.hidden = false;
    visible();
    assert.match(shown()[0].text, /^model-b/);
    enabled = false;
    event({ type: 'slashCommands:updated' });
    await settle();
    emit('complete', 'ignored', {});
    enabled = true;
    event({ type: 'slashCommands:updated' });
    await settle();
    assert.equal(shown().length, 0);
    emit('complete', 'five', { targetNode: 'a' });
    assert.equal(shown().length, 1);
  } finally { mount(null); }
  assert.equal(document.body.children.length, 0);
  assert.equal(event, undefined);
  assert.equal(visible, undefined);
});
