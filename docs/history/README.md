# Project history

These documents are how HUGRPT was planned and built, ticket by ticket, while it ran as a hosted beta (Vercel, Supabase) and then during its move to an open-source local app (Milestone 17, T0135–T0145). They are kept for reference; nothing here is needed to run, use or contribute to the app.

- [Tickets.md](Tickets.md): every ticket and milestone, including Milestone 17.
- [verification/](verification/): what was checked for each ticket. Milestone 17's end-to-end run is [verification/M17-end-to-end.md](verification/M17-end-to-end.md).
- [Known_Issues_And_Followups.md](Known_Issues_And_Followups.md): recorded bugs and follow-ups.
- [MVP_Technical_Design.md](MVP_Technical_Design.md) and [Repo_Current_State.md](Repo_Current_State.md): design and the last accepted state of the hosted version.
- Hosted-era operations ([Deployment.md](Deployment.md), [AI_Usage_Controls.md](AI_Usage_Controls.md), [Preinvite_Release_Verification.md](Preinvite_Release_Verification.md), [T0022_Production_Auth_Email.md](T0022_Production_Auth_Email.md)) describe services a local install doesn't use.

Paths inside these documents (for example `docs/verification/…` or `supabase/migrations/`) refer to where things were when each was written.
