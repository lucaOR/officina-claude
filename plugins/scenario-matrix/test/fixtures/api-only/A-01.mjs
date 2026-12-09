#!/usr/bin/env node
// scenario: A-01 compiled_from: __HASH__
import { scenario, Ensure, equals, GetRequest, LastResponse, Send, SignIn } from '../../_lib/index.mjs';

scenario('A-01', async ({ actorCalled, arrange }) => {
  const client = actorCalled('client');
  await arrange(() => client.attemptsTo(SignIn.withTheirOwnCredentials()));
  await client.attemptsTo(
    Send.a(GetRequest.to('api', '/orders/1')),
    Ensure.that(LastResponse.status(), equals(200)),
  );
}, { metaUrl: import.meta.url, compiledFrom: '__HASH__' });
