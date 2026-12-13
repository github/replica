// Original browser helpers. No top-level browser access; safe to import during SSR.
export function observeReducedMotion(callback, win = globalThis.window) {
  if (!win?.matchMedia) { callback(true); return () => {}; }
  const media = win.matchMedia('(prefers-reduced-motion: reduce)');
  const change = () => callback(media.matches);
  change();
  if (media.addEventListener) { media.addEventListener('change', change); return () => media.removeEventListener('change', change); }
  media.addListener(change); return () => media.removeListener(change);
}
export function progress(value, start, end) {
  if (![value,start,end].every(Number.isFinite) || end <= start) return 0;
  return Math.min(1, Math.max(0, (value-start)/(end-start)));
}
// Call cleanup on unmount. Does not alter native scrolling.
export function observeScrollProgress(element, callback, win = globalThis.window) {
  if (!win || !element) return () => {};
  let frame = null;
  const update = () => { frame = null; const r = element.getBoundingClientRect(); callback(progress(win.innerHeight-r.top,0,win.innerHeight+r.height)); };
  const queue = () => { if(frame === null) frame = win.requestAnimationFrame(update); };
  win.addEventListener('scroll',queue,{passive:true}); win.addEventListener('resize',queue); queue();
  return () => {win.removeEventListener('scroll',queue); win.removeEventListener('resize',queue); if(frame !== null) win.cancelAnimationFrame(frame);};
}
