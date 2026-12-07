// A small state machine standing in for a real application, so a test can drive
// the Screenplay core without any technology behind it. Each screen maps control
// names to the screen that pressing that control leads to.
import { Ability, Interaction, Question } from '../../screenplay.mjs';
import { Ko } from '../../errors.mjs';

export function createFakeApp({ screens, start }) {
  return { screens, start, current: null, started: false, refuseStart: false, log: [] };
}

export class OperateTheFakeApp extends Ability {
  static using(app) { return new OperateTheFakeApp(app); }

  constructor(app) {
    super();
    this.app = app;
  }

  isInitialised() { return this.app.started; }

  initialise() {
    if (this.app.refuseStart) throw new Error('the fake app refuses to start');
    this.app.started = true;
    this.app.current = this.app.start;
  }

  evidence() {
    this.app.log.push('evidence');
    return null;
  }

  discard() { this.app.log.push('discard'); }
}

export const Start = {
  theApp: () => Interaction.where('start the app', actor => { OperateTheFakeApp.as(actor); }),
};

export const Press = {
  the: control => Interaction.where(`press the ${control} control`, actor => {
    const { app } = OperateTheFakeApp.as(actor);
    const next = app.screens[app.current]?.[control];
    if (next === undefined) throw new Ko(`the ${app.current} screen has no ${control} control`);
    app.current = next;
  }),
};

export const CurrentScreen = {
  name: () => Question.about('the current screen', actor => OperateTheFakeApp.as(actor).app.current),
};
