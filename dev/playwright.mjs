// Shared browser tooling for development suites (npm ci --prefix dev/vm installs it).
const module = process.env.PLAYWRIGHT_MODULE || new URL('./vm/node_modules/playwright/index.mjs', import.meta.url).href;
const {chromium: original} = await import(module);
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy; // Playwright ignores it otherwise
export const chromium = new Proxy(original, {
  get(target, key) {
    if (key === 'launch') return (options = {}) => target.launch({
      ...options, ...(process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {}),
      ...(proxy && !options.proxy ? {proxy: {server: proxy, bypass: 'localhost,127.0.0.1'}} : {}),
    });
    const value = Reflect.get(target, key);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});
