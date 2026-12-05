/**
 * A ticket row of tickets.toml. The optional fields exist in the plugin's format;
 * they are kept so that a rewrite never loses what the plugin wrote.
 */

/**
 * An imported item of imports.toml. `ruling` is not stored there: loadItems derives it
 * from the latest "Decision: <id>: ..." memlog entry, and it is "" when none exists.
 */

/**
 * A requirement of requirements.md. `supersedes` is the id of the requirement this one replaced;
 * `supersededBy` is set on the replaced one (the file's "status: superseded-by Rn"), null while active.
 */

/** A row of findings.toml. Ids are F1.. and are never reused, even after a finding is closed. */

/** A revision of a ticket's estimate in hours. Only an accepted revision is the current estimate. */

/** Hours the user logged against a ticket. */

/** Start and end the user declared for a ticket. `ended` is "" while the span is open. */

/** The content of time.toml. */

/** Everything loaded from one initiative folder. `lastLooked` is null when `.lastlooked.json` is absent. */

/** The initiative's brief: what it is for, where to read more, and a dated log of notes. Stored in brief.toml. */

/** An epic as the initiative sees it. Codes are qualified (`E1.C1`); `refines` are initiative Criterion ids. */

/** Where the initiative stands before and after the user confirms it. `digest` is the current Brief hash. */

/** What the model says about the initiative, derived on every load. Keys of `states` and `codeOf` are Criterion ids. */

/** How an initiative Criterion stands for the epic reading it: never confirmed, confirmed and unchanged, or confirmed and edited since. */
/** What an epic snapshot reads from the initiative. `items` are the initiative's Criterion items; `codes` their codes; `states` per initiative Criterion id. */
/** A text a checker run read beside the Criteria (an initiative Criterion, under a namespaced id). */

/** `epic` is the epic code when `target` is `"epics"`: the next step is inside that epic. */

/** A node of the traceability map. `group` is the parent bucket the Map collapses by. */
/** `text` is extra searchable text (a ticket description, an item evidence line) that the label leaves out. */

/** A ticket citing a criterion. */
/** An epic Criterion refining an initiative Criterion: both are Criterion ids. */
/** An epic folder of an initiative: its code and title (from epic.toml). */

/** One epic Criterion the splitter proposes: exactly one of `epic` (an existing epic code) and `newEpic` (a title) is set. */
/** The per-initiative model. `codes` maps an item id to its C<n> code. */

/** One ticket–Criterion pair the recheck proposes. `criterion` and `ticket` are stored ids, which linkTicket takes; `code` and `label` are what the user reads. */
/** A ticket whose linker run gave no answer, with the reason. */
/** What recheckLinks returns: how many Criteria had no link at the start, how many tickets ran, and the proposals. */

/** A Criterion in a ticket's link check: stored id (what linkTicket takes) and display code. */
/** What recheckTicket returns: links to add and links to remove, each in Criterion order. */
