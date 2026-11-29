import assert from "node:assert/strict";
import { createVisibleClock } from "../src/visibleClock";

let visible = true, time = 10_000, timers = 0, updates = 0;
let onVisibility: (() => void) | undefined, onTick: (() => void) | undefined;
const clock = createVisibleClock({
  now: () => time, visible: () => visible,
  onVisibility(fn) { onVisibility = fn; return () => { onVisibility = undefined; }; },
  everySecond(fn) { timers++; onTick = fn; return () => { timers--; onTick = undefined; }; }
});
assert.equal(timers, 0);
const first = clock.subscribe(() => updates++);
const second = clock.subscribe(() => updates++);
assert.equal(timers, 1);
assert.equal(clock.snapshot(), time);
time += 1000; onTick!();
assert.equal(updates, 3);
visible = false; onVisibility!();
assert.equal(timers, 0);
time += 20_000;
assert.notEqual(clock.snapshot(), time);
visible = true; onVisibility!();
assert.equal(clock.snapshot(), time);
assert.equal(timers, 1);
first(); second(); assert.equal(timers, 0); assert.equal(onVisibility, undefined);
visible = false;
const hidden = clock.subscribe(() => updates++);
assert.equal(timers, 0);
hidden();
console.log("visible task clock: ok");
