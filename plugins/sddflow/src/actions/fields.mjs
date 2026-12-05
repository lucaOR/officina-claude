import { list, opt, refine, str } from "./check.mjs";

const ID = /^[A-Za-z]+[1-9][0-9]*$/;

export const ticketId = str({ pattern: [ID, "not a ticket id"] });
export const criterionId = str({ pattern: [ID, "not a Criterion id"] });
export const ymd = str({ pattern: [/^\d{4}-\d{2}-\d{2}$/, "date must be YYYY-MM-DD"] });
export const stamp = opt(refine(str({ min: 1 }), (s) => !Number.isNaN(Date.parse(s)), "not a timestamp"));
export const line = (what) =>
  refine(str({ trim: true, min: 1, max: 500 }), (s) => !/[\r\n]/.test(s), `${what} must be a single line`);
export const refinesList = list(criterionId, { min: 1, max: 50 });
