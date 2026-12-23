import { isStaff, nowIso, type Row } from "./portal.js";

/**
 * The version of the terms people accept: the date shown on /terms
 * (`updated` in app/pages/Terms.tyx). Change both together. Every client is
 * then asked to accept the new version on their next portal visit, so do it
 * only when the meaning changes, not for a typo.
 */
export const TERMS_VERSION = "2026-12-23";

export function termsAccepted() {
    return { terms_version: TERMS_VERSION, terms_accepted_at: nowIso() };
}

export function termsDue(user: Row | null | undefined): boolean {
    return Boolean(user && !isStaff(user) && user.terms_version !== TERMS_VERSION);
}
