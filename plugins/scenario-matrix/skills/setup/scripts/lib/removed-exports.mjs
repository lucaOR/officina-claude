// The names a 0.2.x index.mjs exported that 0.3.0 removed on purpose, each with its 0.3.0 home.
// `upgrade` reads this so a removed name is reported once and is not an old export that went missing.
export const REMOVED_EXPORTS = {
  login: 'the Flow task (Flow.called) with a sign-in task the script performs in arrange',
  assertMarker: 'ScreenShows.the(screen), a question the script checks with Ensure',
  routeFault: 'FailRequests.matching(matcher, opts), an interaction of BrowseTheWeb',
  logs: 'LogLines.of(source, opts), a question of ReadLogs',
  noLog: 'NoLogLine.in(source, pattern, opts), an interaction of ReadLogs',
  mail: 'Mail.matching(filter, opts), a question of ReadMail',
  mailCount: 'MailCount.total(), a question of ReadMail',
  mailMessage: 'MailMessage.withId(id, opts), a question of ReadMail',
  dbFault: 'PauseDatabase.container(name), an interaction of QueryADatabase',
  stopFault: 'StopContainer.named(container, opts), an interaction of ManageContainers',
  schemaFreeze: 'FreezeSchema.named(schema), an interaction of QueryADatabase',
};
