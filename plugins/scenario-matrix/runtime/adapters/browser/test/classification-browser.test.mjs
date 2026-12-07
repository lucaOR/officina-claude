// Every lever types what it throws: an untyped throw is reported as a product bug. This file pins
// the browser adapter's side of that classification.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { runFlow, expandFlow } from '../flow.mjs';
import { routeFault } from '../browser.mjs';
import * as browserAdapter from '../adapter-browser.mjs';
import { __setForTest } from '../ext.mjs';
import { Blocked, Inconclusive } from '../errors.mjs';

let restoreExt;
beforeEach(() => { restoreExt = __setForTest({ adapters: { browser: browserAdapter }, providers: {}, hooks: {}, config: {} }); });
afterEach(() => restoreExt());

const page = { goto: async () => {}, url: () => 'about:blank' };
const regOf = lines => ({ flow: () => lines, host: () => 'app.example.test' });

test('a missing flow parameter is Inconclusive', async () => {
  await assert.rejects(
    () => runFlow(regOf(['type {id} into email']), page, 'r', {}),
    err => err instanceof Inconclusive && /flow param missing: id/.test(err.message),
  );
});

test('a flow op no lever implements is Inconclusive', async () => {
  await assert.rejects(
    () => runFlow(regOf(['solve the captcha']), page, 'r', {}),
    err => err instanceof Inconclusive && /unimplemented flow op/.test(err.message),
  );
});

test('an include cycle is Inconclusive', () => {
  assert.throws(
    () => expandFlow(regOf(['include r']), 'r'),
    err => err instanceof Inconclusive,
  );
  assert.throws(
    () => expandFlow(regOf([]), 'r', { seen: new Set(['r']) }),
    err => err instanceof Inconclusive,
  );
});

test('an unknown host alias in navigate is Blocked, a registry fact and not a product one', async () => {
  const reg = {
    flow: () => ['navigate {nope}'],
    host: alias => { throw new Blocked(`unknown host alias: ${alias}`); },
  };
  await assert.rejects(() => runFlow(reg, page, 'r', {}), err => err instanceof Blocked);
});

test('routeFault refuses a non-predicate matcher with Blocked', async () => {
  await assert.rejects(() => routeFault({}, '/x'), err => err instanceof Blocked);
});
