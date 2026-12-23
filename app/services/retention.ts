/**
 * Deletes personal data that is no longer needed. Run every night by
 * app/schedule.ts. The limits are promised in the privacy policy
 * (app/pages/Privacy.tyx, "How long we keep it"): change both together.
 *
 *   RETENTION_MAIL_LOG_DAYS     copies of sent emails           90
 *   RETENTION_ENQUIRY_DAYS      contact form enquiries          730
 *   RETENTION_APPLICATION_DAYS  job applications and their CVs  365
 *
 * Counted from the last change to the record (for emails, from sending).
 * 0 turns a limit off. Hired applicants are kept. Expired sign-in sessions
 * and used-up password links are always removed.
 */
import { AuthSession } from "../models/AuthSession.js";
import { MailLog } from "../models/MailLog.js";
import { JobApplication } from "../models/JobApplication.js";
import { Lead } from "../models/Lead.js";
import { PasswordReset } from "../models/PasswordReset.js";
import { deleteStoredFile } from "./files.js";
import type { Row } from "./portal.js";

const DAY = 86400_000;

// A value that isn't a whole number of days turns the limit off: a typo
// must never delete more than intended.
export function retentionDays(name: string, fallback: number): number {
    const raw = (process.env[name] ?? "").trim();
    if (raw === "") return fallback;
    if (/^\d+$/.test(raw)) return Number(raw);
    console.warn(`[retention] ${name}="${raw}" isn't a number of days; nothing is deleted for it.`);
    return 0;
}

const before = (days: number) => new Date(Date.now() - days * DAY).toISOString();

export async function deleteOldData() {
    const removed = { ...(await deleteOldRecords()), ...(await deleteExpiredSignIns()) };
    if (Object.values(removed).some(Boolean)) console.log("[retention] deleted", JSON.stringify(removed));
    return removed;
}

export async function deleteOldRecords() {
    const removed = { emails: 0, enquiries: 0, applications: 0 };

    const mailDays = retentionDays("RETENTION_MAIL_LOG_DAYS", 90);
    if (mailDays) {
        for (const row of (await MailLog.where("created_at", "<", before(mailDays)).get()) as Row[]) {
            await MailLog.delete(row.id);
            removed.emails++;
        }
    }

    const enquiryDays = retentionDays("RETENTION_ENQUIRY_DAYS", 730);
    if (enquiryDays) {
        for (const row of (await Lead.where("updated_at", "<", before(enquiryDays)).get()) as Row[]) {
            await Lead.delete(row.id);
            removed.enquiries++;
        }
    }

    const applicationDays = retentionDays("RETENTION_APPLICATION_DAYS", 365);
    if (applicationDays) {
        for (const row of (await JobApplication.where("updated_at", "<", before(applicationDays)).get()) as Row[]) {
            if (row.status === "hired") continue;
            // The file first: if that fails, the row stays and is retried.
            await deleteStoredFile(row.cv_url);
            await JobApplication.delete(row.id);
            removed.applications++;
        }
    }

    return removed;
}

async function deleteExpiredSignIns() {
    const removed = { sessions: 0, passwordLinks: 0 };
    for (const row of (await AuthSession.where("expires_at", "<", before(0)).get()) as Row[]) {
        await AuthSession.delete(row.id);
        removed.sessions++;
    }
    for (const row of (await PasswordReset.where("expires_at", "<", before(1)).get()) as Row[]) {
        await PasswordReset.delete(row.id);
        removed.passwordLinks++;
    }
    return removed;
}
