/**
 * What someone typed on a private link and has not sent. sessionStorage on purpose, never localStorage: a plan is health
 * data and a guest's details hold a passport number, and these phones are shared. It outlives a reload, not the tab.
 */
const KEY = "draft:";
export function readDraft<T>(id: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(KEY + id) || "null") as T | null; } catch { return null; }
}
/** null forgets it: sent, or put back as it was. */
export function keepDraft(id: string, value: unknown) {
  try { if (value == null) sessionStorage.removeItem(KEY + id); else sessionStorage.setItem(KEY + id, JSON.stringify(value)); } catch { /* storage switched off: kept until the page closes, as before */ }
}
