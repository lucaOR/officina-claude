// A project task: fetch a token from the API and keep it as the persona's bearer.
import { Interaction, Task, Ensure, equals } from './screenplay.mjs';
import { CallAnApi, LastResponse, PostRequest, Send } from './http.mjs';

export const SignIn = {
  withTheirOwnCredentials: () => Task.where(
    'sign in with their own credentials',
    Send.a(PostRequest.to('api', '/token', { json: { user: 'ann', password: 'pw' } })),
    Ensure.that(LastResponse.status(), equals(200)),
    Interaction.where('keep the token as the bearer', async (actor) => {
      const body = await actor.answer(LastResponse.json());
      CallAnApi.as(actor).client().setToken(body.token);
    }),
  ),
};
