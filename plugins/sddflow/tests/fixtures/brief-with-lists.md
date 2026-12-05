This note describes how the export tool should treat empty folders.

The tool walks a directory tree and writes one file per folder it finds. Folders without files are the open question.

Nobody has decided yet whether those folders deserve an entry of their own, so the team wants a clear default.

The skip setting has three values:
- First option: default 1.
- Second option: always 1.
- Third option: always 0.

Whichever value wins, the log should say how many folders were skipped.

Two reports use the result:
- **Daily summary**: lists skipped folders.
- **Audit report**: counts them per owner.

Reviewers should check the log wording before the change ships.

The change can be rolled back by restoring the old setting.
