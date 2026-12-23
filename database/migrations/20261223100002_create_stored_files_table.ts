import type { Schema, CreateTableBuilder } from "@tylix/shared";

// Who uploaded each private document (app/services/files.ts). user_id is
// empty for CVs, which come from people without an account.
export const up = async (schema: Schema) => {
    await schema.createTable("stored_files", (table: CreateTableBuilder) => {
        table.increments("id");
        table.string("file", 60).unique();
        table.string("name", 120);
        table.string("kind", 20).default("attachment");
        table.integer("user_id").nullable().index();
        table.timestamps();
    });
};

export const down = async (schema: Schema) => {
    await schema.dropTable("stored_files");
};
