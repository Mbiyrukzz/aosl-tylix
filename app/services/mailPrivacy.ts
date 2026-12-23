/**
 * @tylix/mail saves every email it sends in mail_logs. Password reset,
 * invitation and verification emails carry a link that opens the account,
 * so the token is removed before the row is written. Imported by everything
 * that sends mail (app/mail/mailer.ts, app/services/portal.ts).
 *
 * With MAIL_DRIVER=log in development nothing is delivered and the log is
 * the only place to find the link, so it is kept there.
 */
import { MailLog } from "@tylix/mail";

type Entry = Record<string, unknown>;

export function withoutTokens(value: string): string {
    return value.replace(/([?&](?:amp;)?token=)[^&"'\s<>]+/gi, "$1[removed]");
}

export const mailLogObserver = {
    creating(entry: Entry): Entry {
        if (entry.driver === "log" && process.env.NODE_ENV !== "production") return entry;
        const clean = { ...entry };
        for (const field of ["subject", "body", "error"]) {
            if (typeof clean[field] === "string") clean[field] = withoutTokens(clean[field] as string);
        }
        return clean;
    },
};

(MailLog as unknown as { observe?: (...o: unknown[]) => void }).observe?.(mailLogObserver);
