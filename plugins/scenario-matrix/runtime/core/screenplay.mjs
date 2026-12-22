// The Screenplay core: the names and call shapes of Serenity/JS 3.x
// (Actor, Ability, Interaction, Task, Question, Cast, Ensure), with simpler
// semantics. There are no Answerable proxies, no meta-questions and no
// description formatting: a description is the plain string the author gives.
//
// The core names no technology. An adapter ships its own Ability subclass, and
// a script reaches it through `Ability.as(actor)`.
//
// Imports are limited to errors.mjs, timing.mjs, hash.mjs and node: builtins.
// hooks.mjs imports this module at its top level and ext.mjs imports hooks.mjs,
// so any import back into those would close a cycle around this module's own
// declarations.
import { AsyncLocalStorage } from 'node:async_hooks';
import { inspect, isDeepStrictEqual } from 'node:util';
import { Ko, Blocked, Inconclusive } from './errors.mjs';
import { timed } from './timing.mjs';
import { canonical } from './hash.mjs';

// JSON.stringify throws on a BigInt or a circular value, and wording a message must never decide an assert.
function json(value) {
  try { return JSON.stringify(value); } catch { return inspect(value, { breakLength: Infinity }); }
}

// A Ko or an untyped throw out of setup says nothing about the product, so it
// becomes Blocked with the same message. Blocked and Inconclusive keep their type.
function retype(error) {
  if (error instanceof Blocked || error instanceof Inconclusive) return error;
  return new Blocked(error?.message ?? String(error));
}

// The assert ledger of the current attempt. scenario() opens one around the body.
// The store is { ledger, counting }: `counting` is off inside set-up work, where an
// assert checks a precondition and says nothing about the claim. It is async-local,
// not a module variable, because set-up and a counted assert can run concurrently.
const ledgers = new AsyncLocalStorage();

export function newLedger({ control = false } = {}) {
  return { control, asserts: 0, failed: [], held: [] };
}

export const withLedger = (ledger, fn) => ledgers.run({ ledger, counting: true }, fn);

// True in the run that makes the claim false, set-up work included.
export const inControlRun = () => ledgers.getStore()?.ledger?.control === true;

const uncounted = fn => ledgers.run({ ...ledgers.getStore(), counting: false }, fn);

// Every assert goes through here. A failed one throws Ko, except in a control run,
// where it is recorded and the body goes on, so one run shows every assert that failed.
// `label` and `why` are functions, so a passing assert never pays for a message nobody reads.
export function judge(holds, label, why) {
  const { ledger, counting } = ledgers.getStore() ?? {};
  if (!ledger || !counting) {
    if (!holds) throw new Ko(why());
    return;
  }
  ledger.asserts += 1;
  if (ledger.control) (holds ? ledger.held : ledger.failed).push(holds ? label() : why());
  else if (!holds) throw new Ko(why());
}

// Abilities already discarded, across every actor and every stage of this process.
const discarded = new WeakSet();

async function discardOnce(ability) {
  if (typeof ability.discard !== 'function' || discarded.has(ability)) return;
  discarded.add(ability);
  try { await ability.discard(); } catch { /* a failed discard must not hide the outcome */ }
}

export class Ability {
  static as(actor) { return actor.abilityTo(this); }
}

// The private context an ability hands to a lever that takes one: the epic, the row id and a list
// that the lever pushes its undo functions onto. The ability drains it when it is discarded.
export function leverContext({ epic, id }) {
  return { epic, id, cleanups: [] };
}

// Runs the cleanups pushed onto ctx.cleanups since index `from`, in reverse registration order, and
// returns the new high-water mark. Slicing by mark, instead of mutating the list or always running
// all of it, is what lets a retry restore each attempt's own state before the next attempt starts
// while every cleanup still runs exactly once: a later drain only sees what was registered after the
// mark it was handed. The list itself is never mutated, so whoever holds it still sees everything
// that was ever pushed. Each cleanup runs in its own try, so one that throws or rejects neither
// stops the rest nor changes the outcome.
export async function drainCleanups(ctx, from = 0) {
  const pending = ctx.cleanups.slice(from).reverse();
  for (const cleanup of pending) {
    try { await cleanup(); } catch { /* a failed cleanup must not stop the others */ }
  }
  return ctx.cleanups.length;
}

export class Actor {
  #abilities = [];

  constructor(name) { this.name = name; }

  whoCan(...abilities) {
    for (const ability of abilities) {
      if (this.#abilities.some(a => a.constructor === ability.constructor)) {
        throw new Inconclusive(`${this.name} already has ${ability.constructor.name}`);
      }
      this.#abilities.push(ability);
    }
    return this;
  }

  abilityTo(Type) {
    const found = this.#abilities.find(a => a instanceof Type);
    if (found) return found;
    const adapter = Type.adapter ? ` (the ${Type.adapter} adapter)` : '';
    throw new Inconclusive(`${this.name} cannot ${Type.name}${adapter}: give it to ${this.name} in the cast`);
  }

  abilities() { return [...this.#abilities]; }

  async #initialise() {
    for (const ability of this.#abilities) {
      if (typeof ability.initialise !== 'function' || ability.isInitialised?.() === true) continue;
      try { await uncounted(() => ability.initialise()); } catch (error) { throw retype(error); }
    }
  }

  async attemptsTo(...activities) {
    await this.#initialise();
    for (const activity of activities) await activity.performAs(this);
  }

  async answer(questionOrValue) {
    await this.#initialise();
    if (typeof questionOrValue?.answeredBy === 'function') return questionOrValue.answeredBy(this);
    return await questionOrValue;
  }

  async dismiss() {
    for (const ability of this.#abilities) await discardOnce(ability);
  }
}

export const Interaction = {
  where: (description, fn) => ({ description, performAs: actor => fn(actor) }),
};

export const Task = {
  where: (description, ...activities) => ({
    description,
    performAs: actor => timed(description, () => actor.attemptsTo(...activities)),
  }),
};

export const Question = {
  about: (description, fn) => ({ description, answeredBy: actor => fn(actor) }),
};

export const Cast = {
  of(map) {
    const names = () => Object.keys(map);
    return {
      names,
      prepare(actor, { row, reg, scope }) {
        const { name } = actor;
        if (!Object.hasOwn(map, name)) throw new Inconclusive(`${name} is not in the cast [${names().join(', ')}]`);
        const prepared = map[name](actor, { row, reg, scope });
        if (typeof prepared?.then === 'function') throw new Inconclusive(`cast entry ${name} must return the actor, not a promise`);
        if (!(prepared instanceof Actor)) throw new Inconclusive(`cast entry ${name} must return the actor it was given`);
        return prepared;
      },
    };
  },
};

export class TakeNotes extends Ability {
  #notes = new Map();
  static usingAnEmptyNotepad() { return new TakeNotes(); }
  has(key) { return this.#notes.has(key); }
  recall(key) { return this.#notes.get(key); }
  take(key, value) { this.#notes.set(key, value); }
}

export const notes = () => ({
  get: key => Question.about(`the note ${key}`, actor => {
    const pad = TakeNotes.as(actor);
    if (!pad.has(key)) throw new Inconclusive(`note ${key} was never taken`);
    return pad.recall(key);
  }),
  set: (key, value) => Interaction.where(`take note of ${key}`, actor => TakeNotes.as(actor).take(key, value)),
});

export const equals = expected => ({
  description: `equal to ${json(expected)}`,
  test: actual => isDeepStrictEqual(actual, expected),
});

export const includes = expected => ({
  description: `including ${json(expected)}`,
  test: actual => {
    if (typeof actual === 'string') return actual.includes(expected);
    return Array.isArray(actual) && actual.some(item => isDeepStrictEqual(item, expected));
  },
});

export const matches = pattern => ({
  description: `matching ${pattern}`,
  test: actual => {
    if (typeof actual !== 'string') return false;
    pattern.lastIndex = 0; // a g or y flag would otherwise carry state between calls
    return pattern.test(actual);
  },
});

export const isTrue = () => ({ description: 'true', test: actual => actual === true });

export const Ensure = {
  that: (questionOrValue, expectation) => ({
    async performAs(actor) {
      const actual = await actor.answer(questionOrValue);
      const what = () => questionOrValue?.description ?? json(questionOrValue);
      judge(expectation.test(actual), () => `${what()}: ${expectation.description}`,
        () => `${what()}: expected ${expectation.description}, got ${json(actual)}`);
    },
  }),
};

// Runs set-up work for a scenario. A Ko or an untyped throw there is the
// environment's failure, not the product's, so it becomes Blocked. Its asserts are not counted.
export async function arrange(fn) {
  try { return await uncounted(fn); } catch (error) { throw retype(error); }
}

// One Stage per attempt: it builds each actor the first time a script asks for
// it, and it owns every ability those actors share.
export class Stage {
  #actors = new Map();
  #shared = new Map(); // "<adapter>:<scope>" -> the environment ability built for that scope
  #received = new Set(); // environment abilities some actor holds

  constructor({ row, reg, cast, scopeOf, environment, coreAbilities }) {
    this.row = row;
    this.reg = reg;
    this.cast = cast;
    this.scopeOf = scopeOf;
    this.environment = environment;
    this.coreAbilities = coreAbilities;
  }

  actorCalled(name) {
    const cached = this.#actors.get(name);
    if (cached) return cached;
    const { row, reg } = this;
    let actor;
    try {
      const scope = this.scopeOf({ row, actorName: name });
      actor = this.cast.prepare(new Actor(name), { row, reg, scope });
      const has = ability => actor.abilities().some(a => a.constructor === ability.constructor);
      for (const { fn, adapter } of this.environment) {
        const key = `${adapter}:${canonical(scope)}`;
        let ability = this.#shared.get(key);
        if (!ability) {
          ability = fn(scope, { reg, row });
          if (!ability) continue;
          this.#shared.set(key, ability);
        }
        if (has(ability)) continue;
        actor.whoCan(ability);
        this.#received.add(ability);
      }
      for (const ability of this.coreAbilities()) if (!has(ability)) actor.whoCan(ability);
    } catch (error) {
      throw retype(error); // preparing an actor is arranging: nothing was learned about the product
    }
    this.#actors.set(name, actor);
    return actor;
  }

  async evidence(dir) {
    const distinct = new Set([...this.#actors.values()].flatMap(actor => actor.abilities()));
    let first = null;
    for (const ability of distinct) {
      if (typeof ability.evidence !== 'function') continue;
      try {
        const found = await ability.evidence(dir);
        first ??= found ?? null;
      } catch { /* evidence is best effort */ }
    }
    return first;
  }

  async dismiss() {
    for (const actor of this.#actors.values()) await actor.dismiss();
    for (const ability of this.#shared.values()) {
      if (!this.#received.has(ability)) await discardOnce(ability);
    }
  }
}
