/** Remembers which requests are on their way, so a second click on the same control (a double click on Retry) sends nothing. */
export function createInflight() {
  const busy = new Set();
  return {
    begin(key) {
      if (busy.has(key)) return false;
      busy.add(key);
      return true;
    },
    end: (key) => void busy.delete(key),
    has: (key) => busy.has(key),
  };
}
