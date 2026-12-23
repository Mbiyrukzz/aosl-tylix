/**
 * Private files, terms, data export, account closing, email log and
 * retention. Creates its own rows (marked with RUN) and deletes them again.
 * Needs the seed, like portal.test.ts.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import { createTestClient } from "@tylix/cli/testing";
import { ConnectionManager } from "@tylix/orm";
import { AuthSession } from "../app/models/AuthSession.js";
import { Company } from "../app/models/Company.js";
import { JobApplication } from "../app/models/JobApplication.js";
import { Lead } from "../app/models/Lead.js";
import { MailLog } from "../app/models/MailLog.js";
import { Notification } from "../app/models/Notification.js";
import { StoredFile } from "../app/models/StoredFile.js";
import { Ticket } from "../app/models/Ticket.js";
import { TicketReply } from "../app/models/TicketReply.js";
import { User } from "../app/models/User.js";
import { cleanAttachments, deleteStoredFile, storeDataUrl } from "../app/services/files.js";
import { TERMS_VERSION } from "../app/services/legal.js";
import { mailLogObserver, withoutTokens } from "../app/services/mailPrivacy.js";
import { deleteOldRecords, retentionDays } from "../app/services/retention.js";

type Row = Record<string, any>;
const RUN = `privacy-test-${randomBytes(6).toString("hex")}`;
const PDF = "data:application/pdf;base64," + Buffer.from("%PDF-1.4 test").toString("base64");

const client = await createTestClient();
const newestNotification = ((await Notification.query().orderBy("id", "DESC").first()) as Row | null)?.id ?? 0;
const cleanups: Array<() => Promise<unknown>> = [];
after(async () => {
    for (const undo of cleanups.reverse()) await undo();
    // Staff notices this run caused.
    for (const n of (await Notification.where("id", ">", newestNotification).get()) as Row[]) {
        if (`${n.title} ${n.body}`.includes(RUN)) await Notification.delete(n.id);
    }
    await client.close();
});

const admin = (await User.findByEmail("admin@ashmif.test")) as Row;
const amina = (await User.findByEmail("client@ashmif.test")) as Row;
const hassan = (await User.findByEmail("hassan@coastline.test")) as Row;
const bursar = (await User.findByEmail("bursar@bahari.test")) as Row;
assert.ok(admin && amina && hassan && bursar, "run npx tylix db:seed first");

async function upload(user: Row | null) {
    const stored = await storeDataUrl(PDF, `${RUN}.pdf`, { kind: user ? "attachment" : "cv", userId: user?.id ?? null });
    assert.ok("url" in stored);
    cleanups.push(() => deleteStoredFile(stored.url));
    return stored;
}
async function ticketFor(user: Row, attachments: unknown[] = []) {
    const t = (await Ticket.create({ ref: RUN.slice(-12) + randomBytes(3).toString("hex"), company_id: user.company_id, user_id: user.id, subject: RUN, body: RUN, attachments: JSON.stringify(attachments) })) as Row;
    cleanups.push(() => Ticket.delete(t.id));
    return t;
}
const status = async (url: string, as?: Row) => (await client.get(url, as ? { as: as as { id: number } } : {})).status;

test("a document opens for its uploader, their company and staff only", async () => {
    const file = await upload(amina);
    assert.equal(await status(file.url), 401);
    assert.equal(await status(file.url, amina), 200);
    assert.equal(await status(file.url, admin), 200);
    assert.equal(await status(file.url, hassan), 404); // not on a ticket yet
    await ticketFor(amina, [file]);
    assert.equal(await status(file.url, hassan), 200);
    assert.equal(await status(file.url, bursar), 404);
});

test("documents can't be reached through other spellings of the path", async () => {
    const name = (await upload(amina)).url.split("/").pop();
    for (const url of [`/uploads//files/${name}`, `/uploads/%66iles/${name}`, `/storage/uploads/${name}`, `/uploads/files/..%2f..%2f..%2fpackage.json`]) {
        assert.notEqual(await status(url), 200, url);
    }
});

test("files in internal notes stay hidden from the client", async () => {
    const file = await upload(admin);
    const ticket = await ticketFor(amina);
    const note = (await TicketReply.create({ ticket_id: ticket.id, user_id: admin.id, body: RUN, internal: 1, attachments: JSON.stringify([file]) })) as Row;
    cleanups.push(() => TicketReply.delete(note.id));
    assert.equal(await status(file.url, amina), 404);
    await TicketReply.update(note.id, { internal: 0 });
    assert.equal(await status(file.url, amina), 200);
});

test("CVs open for staff only", async () => {
    const cv = await upload(null);
    assert.equal(await status(cv.url, amina), 404);
    assert.equal(await status(cv.url, admin), 200);
});

test("nobody can attach a file they didn't upload", async () => {
    const file = await upload(amina);
    assert.equal((await cleanAttachments([file], bursar)).length, 0);
    assert.equal((await cleanAttachments([file], amina)).length, 1);
});

test("sign-up needs the terms and records them", async () => {
    const body = { name: "Test Person", company: RUN, email: `${RUN}@example.test`, password: "Correct-Horse-91x" };
    assert.equal((await client.post("/api/register", body)).status, 422);
    assert.equal(await User.findByEmail(body.email), null);

    const res = await client.post("/api/register", { ...body, terms: true });
    assert.equal(res.status, 201);
    const user = (await User.findByEmail(body.email)) as Row;
    cleanups.push(async () => {
        await User.delete(user.id);
        await Company.delete(user.company_id);
        for (const to of [body.email, `closed-${user.id}@account.invalid`]) for (const m of (await MailLog.where("recipient", to).get()) as Row[]) await MailLog.delete(m.id);
    });
    assert.equal(user.terms_version, TERMS_VERSION);
    assert.ok(user.terms_accepted_at);

    // Someone without a record is asked, and can accept.
    await User.update(user.id, { terms_version: null, terms_accepted_at: null });
    const as = { as: { id: user.id } };
    assert.equal((await client.get("/api/me", as)).data.terms_due, true);
    assert.equal((await client.post("/api/account/accept-terms", {}, as)).status, 422);
    assert.equal((await client.post("/api/account/accept-terms", { terms: true }, as)).status, 200);
    assert.equal((await client.get("/api/me", as)).data.terms_due, false);

    // Their data, without the password hash.
    const data = (await client.get("/api/account/export", as)).data;
    assert.equal(data.profile.email, body.email);
    assert.ok(!JSON.stringify(data).includes(user.password));

    // Closing needs the password, then erases who they are.
    const session = (await AuthSession.create({ sid: RUN, user_id: user.id, token_hash: RUN, last_used_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400_000).toISOString(), persistent: 1 })) as Row;
    assert.equal((await client.post("/api/account/close", { password: "wrong" }, as)).status, 422);
    assert.equal((await User.find(user.id))?.email, body.email);
    assert.equal((await client.post("/api/account/close", { password: body.password }, as)).status, 200);
    const closed = (await User.find(user.id)) as Row;
    assert.equal(closed.name, "Closed account");
    assert.equal(closed.company_id, null);
    assert.ok(!JSON.stringify(closed).includes(RUN));
    assert.equal(await AuthSession.find(session.id), null);
    assert.equal((await client.post("/api/login", { email: body.email, password: body.password })).status, 401);
});

test("staff accounts can't be closed from Settings", async () => {
    assert.equal((await client.post("/api/account/close", { password: "x" }, { as: admin as { id: number } })).status, 403);
});

test("the version people accept is the one shown on /terms", async () => {
    const page = await fs.readFile("app/pages/Terms.tyx", "utf8");
    const shown = /updated: "([^"]+)"/.exec(page)![1];
    assert.equal(new Date(`${shown} UTC`).toISOString().slice(0, 10), TERMS_VERSION);
});

test("the email log keeps no working links", () => {
    const link = "https://ashmif.com/reset-password?token=abc.DEF-123_x&email=a%40b.c";
    assert.equal(withoutTokens(`<a href="${link}">go</a>`), '<a href="https://ashmif.com/reset-password?token=[removed]&email=a%40b.c">go</a>');
    assert.ok(!String(mailLogObserver.creating({ driver: "smtp", body: link }).body).includes("abc.DEF"));
    assert.ok(String(mailLogObserver.creating({ driver: "log", body: link }).body).includes("abc.DEF"));
});

test("old records are deleted, recent and hired ones kept", async () => {
    // A 100-year limit and rows dated 1900, so only this test's rows can match.
    for (const name of ["MAIL_LOG", "ENQUIRY", "APPLICATION"]) process.env[`RETENTION_${name}_DAYS`] = "36500";
    const age = (table: string, id: number) => ConnectionManager.getAdapter().run(`UPDATE ${table} SET created_at = ?, updated_at = ? WHERE id = ?`, ["1900-01-01 00:00:00", "1900-01-01 00:00:00", id]);
    const person = { name: RUN, email: `${RUN}@example.test` };
    const make = async (M: any, data: Row, old: boolean) => {
        const row = (await M.create(data)) as Row;
        cleanups.push(() => M.delete(row.id));
        if (old) await age(M.table, row.id);
        return row.id as number;
    };
    const cv = await upload(null);
    const lead = { ...person, message: RUN };
    const mail = { recipient: person.email, subject: RUN, body: RUN, driver: "smtp", status: "sent", error: "" };
    const gone = [[Lead, await make(Lead, lead, true)], [MailLog, await make(MailLog, mail, true)], [JobApplication, await make(JobApplication, { ...person, cv_url: cv.url, status: "rejected" }, true)]] as const;
    const kept = [[Lead, await make(Lead, lead, false)], [MailLog, await make(MailLog, mail, false)], [JobApplication, await make(JobApplication, { ...person, status: "hired" }, true)]] as const;

    assert.deepEqual(await deleteOldRecords(), { emails: 1, enquiries: 1, applications: 1 });
    for (const [M, id] of gone) assert.equal(await M.find(id), null);
    for (const [M, id] of kept) assert.ok(await M.find(id));
    assert.equal(await status(cv.url, admin), 404);
});

test("a mistyped retention limit deletes nothing", () => {
    for (const [value, days] of [["", 90], ["30", 30], ["0", 0], ["-5", 0], ["90d", 0]] as const) {
        process.env.RETENTION_TEST_DAYS = value;
        assert.equal(retentionDays("RETENTION_TEST_DAYS", 90), days, value);
    }
});

