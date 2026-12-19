# Budget App

A simple shared budget for two people. Log every purchase from your phone, and it shows how much is left in each category — with fixed bills (mortgage, car payment…) already set aside, and credit cards tracked by their own statement dates.

## How it handles the tricky parts

**Months where spending varies.** Each spending category gets a monthly amount. Turn on **rollover** for lumpy categories (gifts, clothes, car repairs): money you don't spend carries into next month, and overspending comes out of next month. Quiet months save up for expensive ones.

**Knowing when you get paid.** Add each paycheck with its schedule: weekly, every 2 weeks, twice a month (e.g. the 15th and last day), or monthly. For twice-a-month and monthly pay you can say that a weekend payday is paid the Friday before. Each month's income is the paychecks that actually land in it, so months with a third biweekly paycheck show the extra money. The Home screen shows your next payday, and **Coming up** lists paydays alongside bills.

**Credit card due dates that don't line up with the month (pay when due).** By default, a credit card purchase counts toward the budget month its **card bill is due**. Buy groceries on the Visa on Dec 3, the statement closes Dec 10 and is due Jan 5, so it counts toward **January**. When you add a purchase, the app tells you which bill it goes on and which month it counts toward.
- Each card bill appears in that month's **Fixed payments** list, made up of last cycle's purchases, with a checkbox to mark it paid. Those purchases are already counted in the spending categories, so nothing is counted twice.
- **Enter statement balance**: if the real statement is different (interest, fees, or purchases from before you started using the app), tap the card bill and type the real balance. The difference is taken out of that month's budget. Do this for your first card bills, since they include purchases you never logged.
- Prefer to count card purchases the day you buy? **Setup → Credit card purchases count toward → The month I buy**.

The **Cards** tab shows each card's last statement (due date, Mark paid) and the open cycle so far.

**Bills you know are coming.** Fixed bills are taken out of your income before anything else, so "Left to spend" is money you can actually spend. Tick each bill off when it's paid (you can enter the real amount if it varies). **Coming up** shows the next 31 days of money coming in (paydays) and going out (bills, card payments).

**Paycheck-to-paycheck months (optional).** In Setup, set "Budget month starts on day" to your payday (for example the 15th) and every month runs from payday to payday.

## Screens

- **Home**: left to spend, a per-day pace, what's coming up, each category's progress bar, and the bill checklist
- **+**: add spending in a few taps: amount, category (showing what's left in each), card, who, date, note. Tick "refund" for returns.
- **Activity**: every transaction for the month, filterable by category, card or person. Tap one to edit or delete it.
- **Cards**: statement balances and due dates for each credit card
- **Setup**: income, bills, categories, cards, household names, sync, and backup or CSV export

## Getting it on your phones

The app is a set of plain files with no build step. Host it anywhere that serves static files. **GitHub Pages** is free:

1. In this repository on GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, pick your branch and `/ (root)`, then Save.
2. After a minute it's live at `https://<your-username>.github.io/<repo-name>/`.
3. Open that link on each phone:
   - **iPhone (Safari):** Share → **Add to Home Screen**
   - **Android (Chrome):** ⋮ menu → **Add to Home screen / Install app**

It opens full-screen like a normal app and works offline.

> On its own, each phone keeps **its own separate data**. To share one budget, set up sync (below).

## Sharing one budget between two phones (Firebase, free)

Firebase is Google's app backend. Its free tier is far more than a household budget will use. This is a one-time setup of about 10 minutes.

1. Go to <https://console.firebase.google.com>, then **Add project**. Name it anything (e.g. `our-budget`); Google Analytics isn't needed.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**, then Save.
3. Still in Authentication: **Settings → Authorized domains → Add domain**, and add `<your-username>.github.io`.
4. **Build → Firestore Database → Create database** (production mode, any location near you).
5. In Firestore, open the **Rules** tab, replace everything with the contents of [`firestore.rules`](firestore.rules) from this repo, and click **Publish**. This makes sure only the two of you can see your data.
6. **Project settings** (gear icon) → **Your apps** → the **Web** icon `</>`. Register the app (any nickname, no hosting needed) and copy the `firebaseConfig = { ... }` block it shows.
7. On **phone #1**: open the app → **Setup → Sync between phones** → paste the config → **Connect Firebase** → **Sign in with Google** → **Create household**. Everything already on this phone is uploaded. You'll see a **household code**; type your partner's Google email under "Add".
8. On **phone #2**: paste the same config → sign in with *their* Google account → enter the household code → **Join**.

From then on, anything either of you adds appears on the other phone within a second or two, and it still works offline (changes sync when you're back online). The dot in the top-right corner is green while syncing.

> The Firebase config is not a secret; it only identifies your project. Your data is protected by the sign-in plus the rules from step 5.

## Backups

**Setup → Backup → Download backup** saves everything as a JSON file, and **Restore backup** loads one back. **Export CSV** gives a spreadsheet of every transaction.

## Development

```bash
npm test     # budget math tests (Node 18+)
npm start    # serve locally at http://localhost:8080
```

Files:

| File | What it does |
| --- | --- |
| `js/budget.js` | all budget math: categories, rollover, bills, card statements, upcoming (no UI code) |
| `js/dates.js` | budget-month and statement-cycle date logic |
| `js/store.js` | data storage (localStorage, mirrored to Firebase when syncing) |
| `js/sync.js` | optional Firebase sync |
| `js/app.js` | screens and interactions |

Amounts are stored as whole cents. When you change app files, bump `VERSION` in `sw.js` so installed phones pick up the update.
