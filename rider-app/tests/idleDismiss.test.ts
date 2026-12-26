import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdleDismiss, IDLE_DISMISS_MS } from '../src/lib/idleDismiss';

function fakeTimers() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set: (fn: () => void, ms: number) => { const id = next++; pending.set(id, { at: now + ms, fn }); return id; },
      clear: (id: unknown) => { pending.delete(id as number); },
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...pending]) if (t.at <= now) { pending.delete(id); t.fn(); }
    },
  };
}

test('the keyboard closes 15 seconds after the last keystroke', () => {
  const clock = fakeTimers();
  let closed = 0;
  const idle = createIdleDismiss(IDLE_DISMISS_MS, () => closed++, clock.timers);
  idle.touch();
  clock.advance(14999);
  assert.equal(closed, 0);
  clock.advance(1);
  assert.equal(closed, 1);
});

test('every keystroke restarts the countdown', () => {
  const clock = fakeTimers();
  let closed = 0;
  const idle = createIdleDismiss(3000, () => closed++, clock.timers);
  for (let i = 0; i < 5; i++) { idle.touch(); clock.advance(2000); }
  assert.equal(closed, 0);
  clock.advance(1000);
  assert.equal(closed, 1);
});

test('blur or unmount (cancel) stops the countdown', () => {
  const clock = fakeTimers();
  let closed = 0;
  const idle = createIdleDismiss(3000, () => closed++, clock.timers);
  idle.touch();
  clock.advance(1500);
  idle.cancel();
  clock.advance(10_000);
  assert.equal(closed, 0);
});

test('no keystroke, no countdown; a zero delay turns it off', () => {
  const clock = fakeTimers();
  let closed = 0;
  createIdleDismiss(3000, () => closed++, clock.timers);
  clock.advance(10_000);
  const off = createIdleDismiss(0, () => closed++, clock.timers);
  off.touch();
  clock.advance(10_000);
  assert.equal(closed, 0);
});
