import { Model } from "@tylix/orm";

export class StoredFile extends Model {
    static table = "stored_files";
    static fillable: string[] = ["file", "name", "kind", "user_id"];
}
