# Personal data breach: what to do

For Ashmif staff. A breach is any loss of, or unauthorised access to,
personal data: a leaked database, an email sent to the wrong client, a stolen
laptop, a staff account someone else used.

**The deadline is 72 hours from when we become aware of it.** If the breach
carries a real risk of harm to people, the Data Commissioner (ODPC) must be
told within that time. A late report must explain the delay. If you don't
have all the facts yet, report what you know and follow up.

## Before anything happens: fill these in

| Role | Name | Phone |
| --- | --- | --- |
| Breach lead (decides and reports) | | |
| Technical lead (stops it, keeps evidence) | | |
| Advocate | | |

## 1. First hour: contain and record

- Tell the breach lead by phone. Write down the time: the 72 hours start now.
- Stop the leak: disable the account, revoke the key, take the page down.
- Keep evidence. Copy logs before they rotate (daily files are kept 14 days).
  Don't wipe or rebuild a server first.
- Start a log of what happened, who did what, and when.

Useful in this app:

- One person's sessions: they can use Settings → Sign out everywhere, or reset
  their password, which ends every session.
- Everyone's sessions: change `AUTH_SECRET` and restart. Everybody has to sign
  in again.
- Keys to replace if `.env.production` leaked: `AUTH_SECRET`, database, mail,
  `ASHMIF_SMS_TOKEN`, `HUB_API_KEY`, Google and GitHub secrets.

## 2. Same day: work out who is affected

- What data, whose, how many people, and since when?
- Could it harm them? Treat health data, children's data, KRA PINs, CVs and
  passwords as high risk.
- **Whose data is it?** For the portal and website, it is ours: we report it.
  For data a client keeps in our products (patients, students, employees,
  tenants), the client is the controller: **tell the client within 48 hours**,
  and they report it.

## 3. Within 72 hours: report

Report to the ODPC at <https://www.odpc.go.ke>. Have ready:

- what happened and when, and when we found out
- the kinds of data and roughly how many people
- what we have done and will do about it
- what affected people should do
- a contact person

Tell affected people in plain words: what happened, what data, what we are
doing, what they should do (for example, change a password), and who to call.
Decide with the advocate if there is a reason to delay telling them.

## 4. Afterwards

- Write down the cause and the fix, even when no report was needed, and why.
- Fix the cause, then update this page.

Sources: Data Protection Act, 2019, section 43, and
[Bowmans on breach notification](https://bowmanslaw.com/insights/kenya-a-few-insights-on-navigating-data-breaches-in-kenya-under-the-kenyan-data-protection-law/).
Not legal advice; have the advocate check it.
