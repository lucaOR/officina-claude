/** A request the action refuses because it is malformed (status 400); domain failures are plain Errors. */
export class ActionError extends Error {
  status;
  constructor(message, status = 400) {
    super(message);
    this.name = "ActionError";
    this.status = status;
  }
}
