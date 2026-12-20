// Just enough of a browser for page modules to load under Node. Import it before the module under test.
const saved = new Map();
globalThis.localStorage = {
  getItem: key => (saved.has(key) ? saved.get(key) : null),
  setItem: (key, value) => saved.set(key, String(value)),
};
globalThis.document = { addEventListener() {} };
globalThis.window = { addEventListener() {} };
globalThis.setInterval = () => 0; // the page's repeating timers would keep the test process alive
