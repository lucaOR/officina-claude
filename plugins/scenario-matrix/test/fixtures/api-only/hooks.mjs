// The project's cast: one persona, `client`, who can call the API through the http adapter.
import { Cast } from './screenplay.mjs';
import { CallAnApi } from './http.mjs';

export const cast = Cast.of({
  client: (actor, { reg, scope }) => actor.whoCan(CallAnApi.at(reg, { scope })),
});
