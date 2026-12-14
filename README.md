# All Natural Tree Experts KPI Dashboard

Sales, plant health care, operations and accounts receivable for All Natural Tree Experts, pulled from SingleOps every 30 minutes. Built the same way as the Call Desk: a small Node server on Render with its own logins.

## What is in here

- `server.js`: the app server. Sign-in, roles, storage, the pull schedule and the one data feed the page reads.
- `singleops.js`: signs in to SingleOps and reads the Jobs, Visits, Invoices and Line Item report tables. It only reads; it never changes anything in SingleOps.
- `derive.js`: turns those rows into the facts the page filters (sold jobs, proposals, proposal groups, visits, invoices, PHC members).
- `public/kpi.js`: the arithmetic behind every number. `public/app.js` and `public/index.html`: the dashboard page.
- `public/login.html`, `public/users.html`: sign-in and the People page.
- `render.yaml`: tells Render what to create.
- `test.js`: checks all of the above against a pretend SingleOps (`npm test`).

## Roles

| Role | Can do |
|---|---|
| Viewer | See every tab. |
| Manager | Everything a viewer can, plus **Sync now** and adding or removing viewers and managers. |
| Owner | Everything, plus adding or changing owners. |

## Put it online with Render

1. In Render choose **New > Blueprint** and pick this repository.
2. Render asks for these values:
   - `OWNER_EMAIL` and `OWNER_PASSWORD`: your own login for the dashboard (password of 10 or more characters). Used once, to create the first owner.
   - `SINGLEOPS_EMAIL` and `SINGLEOPS_PASSWORD`: a SingleOps user for the dashboard to sign in as. Use a user made for this (for example the "ANTE KPI Dashboard" user), not a person's own login, and give it the least access that can still open the Jobs, Visits, Invoices and Line Item reports.
3. Press **Apply**. When the service shows Live, open its address and sign in with the owner email and password.
4. The first pull starts by itself about 15 seconds after the service starts and reads 13 months of history, which takes roughly 10 to 20 minutes. The page fills in when it finishes.
5. Open **People** and add the team.

## How the pull works

- Every 30 minutes (`SYNC_MINUTES`, 15 at the least): a quick pull of jobs and visits changed in the last 3 days, this month's and last month's invoices, and line items for jobs sold in the last 14 days.
- Once a night between 1am and 4am (`TIME_ZONE`, Eastern by default): a full pull of the last 13 months, which also clears out anything deleted in SingleOps.
- Managers and owners can press **Sync now** at the bottom of any tab.
- If a pull fails, the page keeps showing the last good numbers and managers see the reason at the bottom of the page.

## Things to know

- **SingleOps has no reporting API.** This signs in as a user and reads the same report tables the website shows. SingleOps does not officially support that, so it can stop working if they change their sign-in or report pages; `npm test` passing does not prove the live sign-in works. If SingleOps shows a robot check or a verification code on sign-in, the pull stops and says so. It will not try to get around either.
- The first live pull is the real test. If it fails with a "columns" message, SingleOps changed a report layout and `singleops.js` needs updating.
- `EXCLUDE_CLIENTS` is a comma-separated list of client names left out of every number (default `Brian Test`).
- Location and service come from the SingleOps operation name: anything with "Charlottesville" or "Christiansburg" in it, and "(PHC)" for plant health care.
- Google reviews and Discord referrals are not in this version.
- To run it on a laptop: `npm install`, then `OWNER_EMAIL=you@example.com OWNER_PASSWORD=a-long-password npm start`. Without `DATABASE_URL` it stores data in `local-data.json`.

Once the Render GitHub app is installed on this repository, updates pushed to `main` deploy automatically.
