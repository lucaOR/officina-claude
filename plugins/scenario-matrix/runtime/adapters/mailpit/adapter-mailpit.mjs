// The mailpit adapter's contribution module: the `mail` registry key, the `mail`, `mailCount` and
// `mailMessage` drivers (the levers live in mail.mjs beside the ReadMail ability), and one read-only selftest probe. The keys of `drivers` equal the
// `drivers` array of adapter.json.
//
// One shared Mailpit receives every service's mail. Its API is read from INSIDE its container
// (dockerRun + wget), not from the host, so a different listener on a host port can never be read
// by mistake.
import { mail, mailCount, mailMessage, ReadMail } from './mail.mjs';

export const name = 'mailpit';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// --- environment ---

// Every actor in an attempt gets the ability to read the mailbox.
export const environment = (scope, { reg, row }) => ReadMail.using({ reg, row, scope });

// --- registry: mail ---

export const registry = {
  keys: {
    mail: {
      validate(value) {
        if (!isMapping(value)) return 'must be a mapping with `container` and `api`';
        if (typeof value.container !== 'string' || value.container === '') return 'container must be the mail container name';
        if (typeof value.api !== 'string' || value.api === '') return 'api must be the /api/v1 base URL as seen from inside that container';
        return null;
      },
    },
  },
};

export const drivers = { mail, mailCount, mailMessage };

// --- selftest ---

export const selftest = [
  {
    // Reads only. The mailbox total is shared and only ever grows, so no "unchanged" or "grew by
    // one" claim is made without a send, and a send belongs to the application under test.
    name: 'mailCount: reads the mailbox total',
    needs: ['adapters.mailpit.selftest.enabled'],
    run: async reg => Number.isInteger(await mailCount(reg)),
  },
];
