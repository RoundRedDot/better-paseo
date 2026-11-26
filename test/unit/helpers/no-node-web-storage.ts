// Node 25 and later define `localStorage` and `sessionStorage` on the global
// (Web Storage, unflagged), and the session store lives as long as the test
// worker. The plugin's client treats them as the browser's: the board keeps
// its route and search query in `sessionStorage` (`client/tasks/board/params.ts`),
// so under Node 26 one test's query reached the next and a whole file of board
// tests failed, while Node 24 (CI) passed. Hermes has neither, and tests that
// need one stub it (`vi.stubGlobal`), so every test starts without both,
// whichever Node runs it. Defining the value, rather than reading Node's
// getter, also keeps Node 24's "localStorage is not available" warning away.
for (const name of ["localStorage", "sessionStorage"] as const) {
  Object.defineProperty(globalThis, name, { value: undefined, configurable: true, writable: true, enumerable: false });
}
