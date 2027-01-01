// @ts-check
import { connect } from './desktop.mjs';

const fields = [
  { key: 'lifetimeSeconds', label: '每条停留时长（秒）', defaultValue: 3, min: 2, max: 60, step: 0.5 },
  { key: 'maxVisible', label: '最多同时显示几条', defaultValue: 3, min: 1, max: 10, step: 1 },
  { key: 'bottomOffset', label: '距窗口底部（像素）', defaultValue: 220, min: 0, max: 600, step: 1 },
  { key: 'rightOffset', label: '距窗口右侧（像素）', defaultValue: 18, min: 0, max: 600, step: 1 },
];

/** @param {Readonly<Record<string, unknown>>} config */
export function options(config) {
  return Object.fromEntries(fields.map(({ key, min, max, defaultValue }) => {
    const value = Number(config[key] ?? defaultValue);
    const n = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : defaultValue;
    return [key, key === 'maxVisible' ? Math.round(n) : n];
  }));
}

/** @param {import('@zenshi/plugin-sdk').PluginContext} ctx */
export default async function activate(ctx) {
  ctx.registerSettingsPage({
    title: '请求滚动提示',
    description: '新提示从底部出现，超出上限时最早的提示提前淡出。',
    fields: fields.map(field => ({ ...field, type: 'number' })),
  });
  if (process.type !== 'browser' || !process.versions.electron) {
    ctx.logger.warn('请求滚动提示需要 Zenshi 桌面版的嵌入式运行时。');
    return;
  }
  const { app, BrowserWindow } = await import('electron');
  if (ctx.invalidated) return;
  const view = connect(app, BrowserWindow, options(ctx.config.get()));
  ctx.onDispose(view.dispose);
  ctx.config.onChange(config => view.update(options(config)));
}
