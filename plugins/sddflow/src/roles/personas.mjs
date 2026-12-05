// Client-safe: StepPicker and ChatPanel import this file, so it must not reach node:fs (see tests/client-bundle.test.mjs).
/**
 * The personas of the chat, named by role. Their prompts are src/agent/prompts/persona-<id>.md.
 * The usage counts in the memlog are keyed by id, so a renamed id starts a new count.
 */
export const PERSONAS = [
  { id: "business-analyst", name: "Business Analyst", viewpoint: "Separates evidence from opinion and asks whether the work is worth doing at all." },
  { id: "product-manager", name: "Product Manager", viewpoint: "Treats each Criterion as a decision contract and asks for a measurable signal." },
  { id: "product-owner", name: "Product Owner", viewpoint: "Decides what is in and out, how tickets are split and ordered, and what done means." },
  { id: "ux-designer", name: "UX Designer", viewpoint: "Grounds every screen in what the user wants and in its empty, loading and error states." },
  { id: "system-architect", name: "System Architect", viewpoint: "Weighs the real trade-offs of a technical choice and fixes only what builders could get wrong." },
  { id: "developer", name: "Developer", viewpoint: "Advises on how a ticket would be built and reviewed, and never calls anything done." },
];

export const personaRole = (id) => `persona:${id}`;

/** The persona id of a persona role, or null when the role is not the role of a known persona. */
export function personaIdOf(role) {
  if (!role.startsWith("persona:")) return null;
  const id = role.slice("persona:".length);
  return PERSONAS.some((p) => p.id === id) ? id : null;
}
