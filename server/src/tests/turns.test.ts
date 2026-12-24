/**
 * Writes take turns, and a phone that gives up while waiting does not hold the
 * queue: every later save at the centre once waited for it until a restart.
 */
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { takeTurns } from '../turns.js';

const app = express();
const ran: string[] = [];
let busy = 0;
// The sign-in check comes first, and a phone can be gone before it is done.
app.use((req, _res, next) => { setTimeout(next, req.path === '/early' ? 60 : 0); });
app.use(takeTurns());
app.post('/:name', async (req, res) => {
  busy += 1;
  assert.equal(busy, 1, 'one write at a time');
  await new Promise((r) => setTimeout(r, 150));
  ran.push(req.params.name);
  busy -= 1;
  res.json({ ok: true });
});
const server = app.listen(0, async () => {
  const post = (name: string, signal?: AbortSignal) => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/${name}`, { method: 'POST', signal });
  try {
    const first = post('first');
    await new Promise((r) => setTimeout(r, 30));
    const left = post('left', AbortSignal.timeout(40)).catch(() => 'gave up');
    await new Promise((r) => setTimeout(r, 10));
    const early = post('early', AbortSignal.timeout(20)).catch(() => 'gave up');
    await new Promise((r) => setTimeout(r, 90));
    const last = post('last', AbortSignal.timeout(3000));
    assert.equal((await first).status, 200);
    assert.deepEqual([await left, await early], ['gave up', 'gave up']);
    assert.equal((await last).status, 200, 'the save after it goes through');
    assert.deepEqual(ran, ['first', 'last'], 'and the ones given up on are not saved behind their back');
    console.log('turns: ok');
  } catch (e) { console.error(e); process.exitCode = 1; } finally { server.closeAllConnections(); server.close(); }
});
