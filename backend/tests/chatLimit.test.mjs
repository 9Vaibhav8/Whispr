import test from 'node:test';
import assert from 'node:assert/strict';
import { createChatLimit } from '../middleware/chatLimit.mjs';

function setup() {
  let time = 0;
  const limit = createChatLimit(() => time);
  return (id, ms = 0) => {
    time = ms;
    const res = {
      set(k,v) { this[k] = v; },
      status(code) { this.code = code; return this; },
      json(body) { return [this.code, this['Retry-After'], body.retryAfter]; }
    };
    return limit({user:{id}}, res, () => 'allowed');
  };
}

test('requires verified identity', () => assert.equal(setup()(null)[0], 401));
test('rejects request 11 and isolates accounts', () => {
  const send = setup();
  for (let i=0; i<10; i++) assert.equal(send('a'), 'allowed');
  assert.deepEqual(send('a'), [429,'60',60]);
  assert.equal(send('b'), 'allowed');
});
test('expires individual requests without resetting the whole window', () => {
  const send = setup();
  send('a', 100);
  for (let i=0; i<9; i++) send('a', 59000);
  assert.deepEqual(send('a', 60000), [429,'1',1]);
  assert.equal(send('a', 60100), 'allowed');
  assert.deepEqual(send('a', 60100), [429,'59',59]);
});
