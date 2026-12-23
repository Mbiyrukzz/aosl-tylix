import type { Schema } from "@tylix/shared";

// Which version of the terms a person accepted, and when. Empty for
// accounts made before this existed and for invited teammates: the portal
// asks them on their next visit.
export const up = async (schema: Schema) => {
    await schema.alterTable("users", (table: any) => {
        table.string("terms_version", 20).nullable();
        table.datetime("terms_accepted_at").nullable();
    });
};

export const down = async (schema: Schema) => {
    await schema.alterTable("users", (table: any) => {
        for (const c of ["terms_version", "terms_accepted_at"]) table.dropColumn(c);
    });
};
