/**
 * Document uploads (ticket attachments, CVs). Files arrive as base64 data
 * URLs in JSON, are checked against their real signature (a renamed .exe
 * or HTML file is refused) and saved under a random name in UPLOADS_DIR
 * (default storage/uploads), outside public/: app/routes/privacy.ts serves
 * them at /uploads/files/<name> to people allowed to see them. SVG and HTML
 * are never accepted: they can carry scripts.
 */
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { StoredFile as StoredFileRow } from "../models/StoredFile.js";
import { Ticket } from "../models/Ticket.js";
import { TicketReply } from "../models/TicketReply.js";
import { type Row, isStaff } from "./portal.js";

const FILES_DIR = path.resolve(process.env.UPLOADS_DIR || path.join("storage", "uploads"));
const OLD_PUBLIC_DIR = path.resolve("public", "uploads", "files");

export const MAX_FILE_BYTES = 3 * 1024 * 1024;

const TYPES: Record<string, { ext: string; sig: (b: Buffer) => boolean }> = {
    "application/pdf": { ext: "pdf", sig: (b) => b.toString("ascii", 0, 5) === "%PDF-" },
    "image/png": { ext: "png", sig: (b) => b[0] === 0x89 && b.toString("ascii", 1, 4) === "PNG" },
    "image/jpeg": { ext: "jpg", sig: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    "image/webp": { ext: "webp", sig: (b) => b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" },
    "image/gif": { ext: "gif", sig: (b) => b.toString("ascii", 0, 4) === "GIF8" },
    // Office files are zip containers.
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", sig: (b) => b[0] === 0x50 && b[1] === 0x4b },
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", sig: (b) => b[0] === 0x50 && b[1] === 0x4b },
    "application/msword": { ext: "doc", sig: (b) => b[0] === 0xd0 && b[1] === 0xcf },
    "text/plain": { ext: "txt", sig: (b) => !b.subarray(0, 512).includes(0) },
    "text/csv": { ext: "csv", sig: (b) => !b.subarray(0, 512).includes(0) },
};

const DATA_URL_RE = /^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i;
const FILE_RE = /^[a-f0-9]{32}\.(pdf|png|jpg|webp|gif|docx|xlsx|doc|txt|csv)$/;
export const FILE_URL_RE = /^\/uploads\/files\/[a-f0-9]{32}\.(pdf|png|jpg|webp|gif|docx|xlsx|doc|txt|csv)$/;

export interface StoredFile {
    url: string;
    name: string;
    size: number;
    type: string;
}

export interface FileOwner {
    kind: "attachment" | "cv";
    userId: number | null;
}

export async function storeDataUrl(dataUrl: unknown, originalName: unknown, owner: FileOwner, allowed?: string[]): Promise<StoredFile | { error: string }> {
    const match = DATA_URL_RE.exec(String(dataUrl ?? ""));
    if (!match) return { error: "That file couldn't be read." };
    const mime = match[1].toLowerCase();
    const type = TYPES[mime];
    if (!type || (allowed && !allowed.includes(mime))) return { error: "That file type isn't supported. Use PDF, Word, Excel, an image or text." };
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length > MAX_FILE_BYTES) return { error: "Files must be 3 MB or smaller." };
    if (buffer.length < 4 || !type.sig(buffer)) return { error: "That file doesn't look like what its name says." };

    const file = `${crypto.randomBytes(16).toString("hex")}.${type.ext}`;
    await fs.mkdir(FILES_DIR, { recursive: true });
    await fs.writeFile(path.join(FILES_DIR, file), buffer);

    const name = String(originalName ?? `file.${type.ext}`).replace(/[^\w .()-]/g, "_").slice(0, 120) || `file.${type.ext}`;
    await StoredFileRow.create({ file, name, kind: owner.kind, user_id: owner.userId });
    return { url: `/uploads/files/${file}`, name, size: buffer.length, type: mime };
}

// Attachments sent with a ticket or reply: only files this person uploaded.
// Without that check, someone holding another company's link could attach it
// to their own ticket and gain access to the file.
export async function cleanAttachments(value: unknown, user: Row): Promise<StoredFile[]> {
    if (!Array.isArray(value)) return [];
    const files = value.filter((f) => f && FILE_URL_RE.test(String(f.url))).slice(0, 5);
    if (!files.length) return [];
    const rows = (await StoredFileRow.whereIn("file", files.map((f) => path.basename(String(f.url)))).get()) as Row[];
    const own = new Set(rows.filter((r) => Number(r.user_id) === Number(user.id)).map((r) => String(r.file)));
    return files
        .filter((f) => own.has(path.basename(String(f.url))))
        .map((f) => ({ url: String(f.url), name: String(f.name ?? "file").slice(0, 120), size: Number(f.size) || 0, type: String(f.type ?? "") }));
}

// Staff open everything. A client opens what they uploaded, and what is
// attached to their company's tickets, except in staff's internal notes.
export async function canOpenFile(user: Row, file: string): Promise<boolean> {
    if (!FILE_RE.test(file)) return false;
    if (isStaff(user)) return true;
    const row = (await StoredFileRow.where("file", file).first()) as Row | null;
    if (row && row.user_id !== null && Number(row.user_id) === Number(user.id)) return true;
    if (!user.company_id) return false;
    if (await Ticket.where("company_id", user.company_id).where("attachments", "LIKE", `%${file}%`).first()) return true;
    const replies = (await TicketReply.where("attachments", "LIKE", `%${file}%`).get()) as Row[];
    for (const reply of replies.filter((r) => !r.internal)) {
        const ticket = (await Ticket.find(reply.ticket_id)) as Row | null;
        if (ticket && ticket.company_id === user.company_id) return true;
    }
    return false;
}

export async function readStoredFile(file: string): Promise<{ data: Buffer; name: string; type: string } | null> {
    if (!FILE_RE.test(file)) return null;
    try {
        const data = await fs.readFile(path.join(FILES_DIR, file));
        const row = (await StoredFileRow.where("file", file).first()) as Row | null;
        const type = Object.keys(TYPES).find((t) => TYPES[t].ext === path.extname(file).slice(1)) ?? "application/octet-stream";
        return { data, name: String(row?.name ?? file), type };
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw err;
    }
}

export async function deleteStoredFile(url: unknown): Promise<void> {
    if (!FILE_URL_RE.test(String(url ?? ""))) return;
    const file = path.basename(String(url));
    await fs.rm(path.join(FILES_DIR, file), { force: true });
    const row = (await StoredFileRow.where("file", file).first()) as Row | null;
    if (row) await StoredFileRow.delete(row.id);
}

// Moves documents saved before they became private out of public/. Runs at
// every start and does nothing once that folder is empty. Several workers may
// run it at once, so a file another worker already moved is fine.
export async function movePublicFiles(): Promise<void> {
    const names = (await fs.readdir(OLD_PUBLIC_DIR).catch(() => [] as string[])).filter((n) => FILE_RE.test(n));
    if (!names.length) return;
    await fs.mkdir(FILES_DIR, { recursive: true });
    let moved = 0;
    for (const name of names) {
        const from = path.join(OLD_PUBLIC_DIR, name);
        const to = path.join(FILES_DIR, name);
        try {
            await fs.rename(from, to).catch(async (err: NodeJS.ErrnoException) => {
                if (err.code !== "EXDEV") throw err; // another disk: copy instead
                await fs.copyFile(from, to);
                await fs.unlink(from);
            });
            moved++;
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== "ENOENT") console.error(`[files] ${name} is still public; it couldn't be moved to ${FILES_DIR}:`, err);
        }
    }
    if (moved) console.log(`[files] moved ${moved} document(s) out of public/`);
}
