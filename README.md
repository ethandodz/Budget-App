# Budget App

A simple shared budget for two people. Log every purchase from your phone, and it shows how much is left in each category — with fixed bills (mortgage, car payment…) already set aside, and credit cards tracked by their own statement dates.

## How it handles the tricky parts

**Months where spending varies.** Each spending category gets a monthly amount. Turn on **rollover** for lumpy categories (gifts, clothes, car repairs): money you don't spend carries into next month, and overspending comes out of next month. Quiet months save up for expensive ones.

**Credit card due dates that don't line up with the month.** The budget counts a purchase in the month you *made* it, whichever card you used and whenever that card is due. Separately, the **Cards** tab uses each card's statement-closing day and due day to show:
- the last statement balance and when it's due (with a "Mark paid" button)
- the open cycle: what's on the card so far and when that will be due

**Bills you know are coming.** Fixed bills are taken out of your income before anything else, so "Left to spend" is money you can actually spend. Tick each bill off on the Home screen when it's paid (you can enter the real amount if it varies). The **Coming up** list shows every bill and card payment due in the next 31 days, so you know how much cash you'll need.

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
