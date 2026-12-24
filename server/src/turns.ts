import type { NextFunction, Request, Response } from 'express';

/**
 * Writes take turns (#896): every booking path checks who is free and then saves,
 * so two phones on one login booking the same slot at once both got in. One
 * process per centre, so a queue here covers every path.
 * ponytail: in-process queue; a second app process would need a database lock.
 */
export function takeTurns() {
  let last: Promise<void> = Promise.resolve();
  return (_req: Request, res: Response, next: NextFunction) => {
    // A phone can give up while its save waits here, or before it got here while the sign-in was checked. Either way it has
    // closed already, and waiting for that again held every later save at the centre until a restart. The save it gave up
    // on is dropped: that phone was told nothing was saved.
    if (res.destroyed) return;
    let gone = false;
    const closed = new Promise<void>((done) => { res.once('close', () => { gone = true; done(); }); });
    last = last.then(() => { if (gone) return; next(); return closed; });
  };
}
