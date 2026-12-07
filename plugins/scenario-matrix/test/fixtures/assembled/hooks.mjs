// A project's hooks, as an adopting project would write them. The assembled lib runs the plugin's
// own tests beside this file, so a test whose fake lacks a member a real hook calls fails here.
export const browser = {
  prepareContext: async context => { await context.route('**/*', route => route.continue()); },
};

export const http = {
  extendClient: (client, { reg, scope, opts }) => { client.projectMember = async () => ({ scope, base: reg.raw, transport: opts.transport }); },
};

// A flow rewrite that reads what a flow run hands it, as a sign-in rewrite does.
browser.transformFlow = (flow, { name, scope, reg }) => { void [name, scope, reg.raw]; return flow; };
