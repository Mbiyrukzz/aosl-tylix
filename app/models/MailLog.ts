import { Model } from "@tylix/orm";

// The rows @tylix/mail writes for every email sent. Read and deleted here
// (data export, account closing, retention); only the mailer creates them.
export class MailLog extends Model {
    static table = "mail_logs";
    static fillable: string[] = ["recipient", "subject", "body", "driver", "status", "error"];
}
