/** "Download my data" and "Close my account" (Settings). */
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { AuthSession } from "../models/AuthSession.js";
import { Company } from "../models/Company.js";
import { MailLog } from "../models/MailLog.js";
import { JobApplication } from "../models/JobApplication.js";
import { Lead } from "../models/Lead.js";
import { Notification } from "../models/Notification.js";
import { OAuthAccount } from "../models/OAuthAccount.js";
import { PasswordReset } from "../models/PasswordReset.js";
import { StoredFile } from "../models/StoredFile.js";
import { SupportMessage } from "../models/SupportMessage.js";
import { Ticket } from "../models/Ticket.js";
import { TicketReply } from "../models/TicketReply.js";
import { User } from "../models/User.js";
import { type Row, notifyStaff, parseJson, safeUser, sendNotice } from "./portal.js";
import { ticketThread } from "./tickets.js";

const AVATAR_RE = /^\/uploads\/([a-f0-9]{32}\.(?:png|jpg|webp|gif))$/;

/** Everything held about one person. Company records (invoices, projects) are not included. */
export async function exportAccount(user: Row) {
    const company = user.company_id ? ((await Company.find(user.company_id)) as Row | null) : null;
    const tickets = (await Ticket.where("user_id", user.id).orderBy("id", "ASC").get()) as Row[];
    const own = new Set(tickets.map((t) => t.id));
    const replies = (await TicketReply.where("user_id", user.id).orderBy("id", "ASC").get()) as Row[];
    const pick = (rows: Row[], fields: string[]) => rows.map((r) => Object.fromEntries(fields.map((f) => [f, r[f] ?? null])));

    return {
        exported_at: new Date().toISOString(),
        profile: safeUser(user),
        company: company ? { name: company.name, tier: company.tier } : null,
        sign_in_providers: pick((await OAuthAccount.where("user_id", user.id).get()) as Row[], ["provider", "provider_user_id", "email", "created_at"]),
        signed_in_devices: pick((await AuthSession.where("user_id", user.id).get()) as Row[], ["ip", "user_agent", "created_at", "last_used_at", "expires_at"]),
        tickets: await Promise.all(tickets.map((t) => ticketThread(t, false))),
        replies_on_other_tickets: replies
            .filter((r) => !own.has(r.ticket_id))
            .map((r) => ({ ticket_id: r.ticket_id, body: r.body, attachments: parseJson(r.attachments, []), created_at: r.created_at })),
        support_messages: pick((await SupportMessage.where("client_id", user.id).orderBy("id", "ASC").get()) as Row[], ["direction", "body", "page_url", "created_at"]),
        uploaded_files: ((await StoredFile.where("user_id", user.id).get()) as Row[]).map((f) => ({ name: f.name, url: `/uploads/files/${f.file}`, created_at: f.created_at })),
        notifications: pick((await Notification.where("user_id", user.id).get()) as Row[], ["title", "body", "created_at", "read_at"]),
        emails_sent_to_you: pick((await MailLog.where("recipient", user.email).get()) as Row[], ["subject", "status", "created_at"]),
        enquiries: pick((await Lead.where("email", user.email).get()) as Row[], ["name", "email", "phone", "company", "topic", "product", "message", "created_at"]),
        job_applications: pick((await JobApplication.where("email", user.email).get()) as Row[], ["name", "email", "phone", "portfolio", "cover_letter", "cv_name", "status", "created_at"]),
    };
}

/**
 * Closes a client's account for good. What identifies them on the account is
 * erased; tickets and messages stay with their company under "Closed
 * account", because the company still needs that history.
 */
export async function closeAccount(user: Row) {
    const email = String(user.email);
    const company = user.company_id ? ((await Company.find(user.company_id)) as Row | null) : null;

    await User.updatePassword(user.id, randomBytes(32).toString("base64url"));
    await User.update(user.id, {
        name: "Closed account",
        // .invalid never resolves, so nothing can be mailed to it, and the
        // real address is free to register again.
        email: `closed-${user.id}@account.invalid`,
        phone: null,
        job_title: null,
        avatar_url: null,
        company_id: null,
        notify_email: 0,
        notify_sms: 0,
    });
    for (const M of [AuthSession, OAuthAccount, Notification]) {
        for (const row of (await M.where("user_id", user.id).get()) as Row[]) await M.delete(row.id);
    }
    for (const row of (await PasswordReset.where("email", email).get()) as Row[]) await PasswordReset.delete(row.id);
    for (const row of (await MailLog.where("recipient", email).get()) as Row[]) {
        await MailLog.delete(row.id);
    }
    const avatar = AVATAR_RE.exec(String(user.avatar_url ?? ""));
    if (avatar) await fs.rm(path.join(process.cwd(), "public", "uploads", avatar[1]), { force: true });

    await notifyStaff({
        kind: "signup",
        title: "A client closed their account",
        body: company ? company.name : "No company",
        url: company ? `/admin/clients/${company.id}` : "/admin/clients",
    });
    sendNotice(email, {
        subject: "Your Ashmif account is closed",
        heading: "Your account is closed",
        intro: "Your profile, sign-in details and photo have been removed. Tickets and messages stay with your company without your name on the account, and billing records are kept as the law requires.",
        footnote: "Didn't do this? Reply to this email or call us straight away.",
    });
}
