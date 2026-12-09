// The mailpit adapter's levers and its ReadMail ability. One shared Mailpit receives every
// service's mail. Its API is read from INSIDE its container (dockerRun + wget), not from the host,
// so a different listener on a host port can never be read by mistake.
import { Blocked, Ko, Inconclusive } from './errors.mjs';
import { dockerRun } from './docker.mjs';
import { Ability, Question } from './screenplay.mjs';

const isTyped = err => err instanceof Blocked || err instanceof Ko || err instanceof Inconclusive;

// The default retention of one mailbox, so one list call returns the whole box.
export const MAIL_LIST_LIMIT = 500;

export function matchMessages(payload, { to = null, subject = null } = {}) {
  const messages = payload?.messages ?? [];
  return messages.filter(m => {
    // A bare address has no Name; it must render as nothing, not as the word "undefined" that a
    // `to` filter could then match.
    const toOk = !to || (m?.To ?? []).some(r => `${r.Name ?? ''} <${r.Address}>`.includes(to));
    const subj = String(m?.Subject ?? '');
    const subjOk = !subject || (subject instanceof RegExp ? subject.test(subj) : subj.includes(subject));
    return toOk && subjOk;
  });
}

function mailRegistry(reg) {
  const { container, api } = reg.raw.mail ?? {};
  if (!container || !api) {
    throw new Blocked(
      'infra.env_registry.mail is not set -- it needs both `container` (the mail container name) '
      + 'and `api` (the /api/v1 base URL as seen from inside that container), under '
      + 'infra.env_registry.mail in the epic file',
    );
  }
  return { container, api };
}

// Blanket Blocked, unlike a query client's narrow discrimination, for a reason: reading the mailbox
// is observation infrastructure. A refused connection or a body that is not JSON is not the product
// saying anything; what the product sent is observed in the payload by the callers.
async function mailGet(container, url, run) {
  const raw = await run(['exec', '-i', container, 'wget', '-qO-', url])
    .catch(err => { throw isTyped(err) ? err : new Blocked(`mail read failed: ${err.message}`, { cause: err }); });
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Blocked(`mail payload was not JSON: ${String(raw).slice(0, 200)}`, { cause: err });
  }
}

export async function mailPayload(reg, { run = dockerRun } = {}) {
  const { container, api } = mailRegistry(reg);
  const payload = await mailGet(container, `${api}/messages?limit=${MAIL_LIST_LIMIT}`, run);
  if (!Array.isArray(payload?.messages)) {
    throw new Blocked(
      'mail payload has no `messages` array: infra.env_registry.mail.api must be the /api/v1 base '
      + `(got a payload starting ${JSON.stringify(payload).slice(0, 120)})`,
    );
  }
  return payload;
}

export async function mail(reg, filter = {}, opts = {}) {
  return matchMessages(await mailPayload(reg, opts), filter);
}

export async function mailCount(reg, opts = {}) {
  return (await mailPayload(reg, opts)).total;
}

export async function mailMessage(reg, id, { run = dockerRun } = {}) {
  const { container, api } = mailRegistry(reg);
  if (!/^[A-Za-z0-9]+$/.test(String(id))) {
    throw new Blocked(`mail id ${JSON.stringify(id)} is not a message id`);
  }
  return mailGet(container, `${api}/message/${id}`, run);
}

// --- the Screenplay surface ---

// The ability to read the mailbox. The Stage builds one per scope per attempt and gives it to every
// actor with that scope. It carries the registry, so a script names only what it looks for.
export class ReadMail extends Ability {
  static adapter = 'mailpit';

  static using({ reg }) { return new ReadMail(reg); }

  constructor(reg) {
    super();
    this.reg = reg;
  }
}

// `opts` goes to the lever, so a test can inject the runner the way the lever's own tests do.
export const Mail = {
  matching: (filter, opts) => Question.about('the mail that matches the filter',
    actor => mail(ReadMail.as(actor).reg, filter, opts)),
};

export const MailCount = {
  total: opts => Question.about('the number of mails in the mailbox',
    actor => mailCount(ReadMail.as(actor).reg, opts)),
};

export const MailMessage = {
  withId: (id, opts) => Question.about(`the mail ${id}`,
    actor => mailMessage(ReadMail.as(actor).reg, id, opts)),
};
