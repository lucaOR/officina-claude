import { html } from "../html.mjs";
import { codeOf, criteriaOf, labeller } from "../logic/helpers.mjs";
import { hrefFor } from "../router.mjs";
import { gateLine, linkTo, plural, signoff } from "./parts.mjs";

/** The proposed specs, each with a box that ticks it for writing. A spec that replaces another is written together with it, so its box stands for both ids. */
function proposed(s, picks) {
  if (picks.length === 0) return html``;
  return html`<section aria-label="Proposed specs" data-fields-scope><p>Proposed from the memlog. Tick the ones to write:</p>
    <ul>${picks.map((p) => html`<li><label><input type="checkbox" data-field="ids" value="${p.supersedes === null ? p.id : `${p.id} ${p.supersedes}`}" aria-label="Write ${p.id}"> <strong>${p.id}</strong> ${p.text}${p.supersedes === null ? "" : html` <span class="muted">(replaces ${p.supersedes})</span>`}</label></li>`)}</ul>
    ${signoff("Write selected specs", "writeSpec", { cls: "primary" })}</section>`;
}

/** An epic's Requirements: pick a Criterion to see its requirements graph, and write the specs the memlog proposes. */
export function renderRequirements(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const epic = d.route.epic;
  const criteria = criteriaOf(s);
  const active = s.reqs.filter((r) => r.supersededBy === null);
  const name = labeller(s);
  const picks = s.proposals.new;
  return html`${gateLine(`${plural(active.length, "spec", "specs")} written${picks.length === 0 ? "" : `, ${picks.length} proposed`}`)}
<div class="requirements">
  ${criteria.length === 0 ? html`<p>No Criteria yet.</p>` : html`<p>Pick a Criterion to see its requirements graph.</p>
    <ul aria-label="Criteria">${criteria.map((c) => {
      const code = codeOf(s, c.id);
      return html`<li>${epic === undefined ? code : linkTo(hrefFor({ slug, view: "requirement", epic, code: code.split(".").at(-1) ?? code }), code, "mono")}</li>`;
    })}</ul>`}
  <section aria-labelledby="r-specs"><h3 id="r-specs">Specs</h3>
    ${proposed(s, picks)}
    ${active.length === 0 ? html`<p>No specs yet.</p>` : html`<ul aria-label="Specs">${active.map((r) => html`<li aria-label="${r.id}"><strong>${r.id}</strong> ${r.text}${r.sources.length === 0 ? "" : html` <span class="muted">(from ${r.sources.map(name).join(", ")})</span>`}</li>`)}</ul>`}
  </section>
</div>`;
}
