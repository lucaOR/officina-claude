#!/usr/bin/env node
// scenario: A-03 compiled_from: __HASH__
import { scenario, Ensure, equals, GetRequest, LastResponse, Send } from '../../_lib/index.mjs';

scenario('A-03', async ({ actorCalled }) => {
  const client = actorCalled('client');
  await client.attemptsTo(
    Send.a(GetRequest.to('api', '/orders/1')),
    Ensure.that(LastResponse.status(), equals(200)),
  );
}, { metaUrl: import.meta.url, compiledFrom: '__HASH__' });
