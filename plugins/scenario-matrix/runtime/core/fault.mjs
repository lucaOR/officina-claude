// Concurrency. race() is technology-free: it runs n calls at once and reports each outcome.
export async function race(n, fn) {
  const settled = await Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
  return settled.map(s => s.status === 'fulfilled'
    ? { ok: true, value: s.value }
    : { ok: false, error: s.reason?.message ?? String(s.reason) });
}
