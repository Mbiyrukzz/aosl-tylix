/**
 * Private documents, and each person's control over their own data:
 *   GET  /uploads/files/:file        a document, for people allowed to see it
 *   POST /api/account/accept-terms   records the current terms version
 *   GET  /api/account/export         "Download my data"
 *   POST /api/account/close          "Close my account"
 */
import type { Router } from "@tylix/core";
import { createRateLimiter } from "@tylix/core";
import { verifyPassword } from "@tylix/auth";
import { User } from "../models/User.js";
import { closeAccount, exportAccount } from "../services/account.js";
import { canOpenFile, movePublicFiles, readStoredFile } from "../services/files.js";
import { termsAccepted } from "../services/legal.js";
import { isStaff, viewer } from "../services/portal.js";

type Handler = Parameters<Router["get"]>[1];

const exportLimiter = createRateLimiter({ name: "account-export", max: 5, windowMs: 60 * 60 * 1000, store: "shared" });
const closeLimiter = createRateLimiter({ name: "account-close", max: 5, windowMs: 15 * 60 * 1000, store: "shared" });

export async function routes(router: Router, { auth }: { auth: (handler: Handler) => Handler }) {
    // Documents used to live in public/, where anyone with the link could
    // open them. Moves any that are still there.
    await movePublicFiles();

    router.get(
        "/uploads/files/:file",
        auth(async (req, res) => {
            const user = await viewer(req);
            const file = String(req.params.file ?? "");
            // The same answer for "missing" and "not yours".
            const stored = user && (await canOpenFile(user, file)) ? await readStoredFile(file) : null;
            if (!stored) return res.status(404).json({ error: "File not found." });
            res.setHeader("Cache-Control", "private, no-store");
            res.setHeader("Content-Type", stored.type);
            res.setHeader("Content-Length", String(stored.data.length));
            res.setHeader("X-Content-Type-Options", "nosniff");
            // Names are limited to plain characters when stored (files.ts).
            const show = /\.(pdf|png|jpg|webp|gif)$/.test(file) ? "inline" : "attachment";
            res.setHeader("Content-Disposition", `${show}; filename="${stored.name}"`);
            res.end(stored.data);
        }),
    );

    router.post(
        "/api/account/accept-terms",
        auth(async (req, res) => {
            const user = await viewer(req);
            if (!user) return res.status(404).json({ error: "Account not found." });
            if (req.body?.terms !== true) return res.status(422).json({ errors: { terms: ["Tick the box to accept the terms."] } });
            await User.update(user.id, termsAccepted());
            return res.json({ ok: true });
        }),
    );

    router.get(
        "/api/account/export",
        auth(async (req, res) => {
            const user = await viewer(req);
            if (!user) return res.status(404).json({ error: "Account not found." });
            const limit = await exportLimiter(String(user.id));
            if (!limit.allowed) return res.status(429).json({ error: "You've downloaded your data several times. Try again in an hour." });
            res.setHeader("Cache-Control", "private, no-store");
            return res.json(await exportAccount(user));
        }),
    );

    router.post(
        "/api/account/close",
        auth(async (req, res) => {
            const user = await viewer(req);
            if (!user) return res.status(404).json({ error: "Account not found." });
            if (isStaff(user)) return res.status(403).json({ error: "An administrator closes staff accounts." });
            const limit = await closeLimiter(String(user.id));
            if (!limit.allowed) return res.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." });
            if (!(await verifyPassword(String(req.body?.password ?? ""), user.password))) {
                return res.status(422).json({ errors: { password: ["That password is incorrect."] } });
            }
            await closeAccount(user);
            return res.json({ ok: true });
        }),
    );
}
