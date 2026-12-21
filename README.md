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

**Fixed payments charged automatically to a card.** For subscriptions, insurance, phone and so on, add the payment, choose **Charged automatically to [card]**, and set the day it posts. You can also add these from the card on the **Cards** tab.
- Each month's charge posts by itself (no ticking off) and goes on the statement covering its charge date. A Netflix charge on the 12th of a card that closes on the 10th lands on the *next* statement.
- Upcoming card bills already include charges that haven't happened yet, so you see the full amount ahead of time.
- In pay-when-due mode, the charge counts toward the month you pay that card bill, the same as a purchase. It's listed under Fixed payments with a 💳, and it isn't counted again inside the card bill's total.
- Amount different one month (price went up, or it was skipped)? Tap it and enter that month's amount; **Use usual amount** undoes it.

**Bills you know are coming.** Fixed bills are taken out of your income before anything else, so "Left to spend" is money you can actually spend. Tick each bill off when it's paid (you can enter the real amount if it varies). **Coming up** shows the next 31 days of money coming in (paydays) and going out (bills, card payments).

**Bills whose amount changes (electric, water, gas).** When adding the payment, tick **Amount changes each month**. Until the month's real bill arrives, the budget uses an estimate (marked "≈"): the average of the last 3 months you actually paid or entered, or the typical amount you gave if there's no history yet. When the bill comes, tap the payment on Home and type the amount; "Left to spend" updates right away, and **Use estimate** undoes it. Tick it off when you pay. This works for bills paid from the bank and for ones charged automatically to a card.

**Payments after each paycheck, every 2 weeks or every week.** For a tithe, savings or anything tied to payday, add a fixed payment and choose **How often → After each paycheck**. Pick which paycheck (or every paycheck) and either a fixed amount or a **percent** (type 10 for 10%). It's due on each real payday, so months with a third paycheck get a third payment. **Every 2 weeks** and **Every week** work from the date of any one payment. Each one is ticked off on its own on Home.

**Budget start date.** The budget starts on January 1, 2027 (change it in Setup → Budget starts). Earlier months are ignored: Home opens on the first month until it begins, you can't page back before it, rollover categories start fresh, and the money-over-time graph starts at $0 that day. Card purchases from before the start still count in the month their card bill is due, since that's when the money goes out.

**Money in & out.** For upcoming months, Home lists every paycheck coming in and every bill and card bill going out, by date, and what's left in checking after bills.

**Card balances from before you started.** A statement balance you type in that's bigger than the purchases you logged counts as a **bill** in the month it's due: it comes out of your paychecks before the spending budget, and your categories only count purchases you actually logged. Once every purchase is entered, the two match and nothing extra is counted. (If you'd rather, **Split into categories** on the Cards tab assigns the difference to categories.)

**Starting in the middle of a month.** Bills and card payments whose due date has passed but aren't ticked off appear in an **Already due — paid?** card; tap **All of these are paid** if you paid them before you started. Paychecks you've already received this month are listed at the top of **Coming up**, which otherwise only shows today onward. A card statement balance you type in that's bigger than the purchases you logged counts as a bill.

**Money over time.** A graph that starts at $0 on January 1, 2027 and shows whether you're making or losing money: it goes up with paychecks and extra income, and down with money that leaves checking (debit and cash purchases, bills ticked off as paid, credit card bills marked paid). Card purchases count when the card gets paid; moving money to savings doesn't count. Home shows the running total with a small graph; tap it for the full graph (1M / 3M / YTD / All, tap or drag to see any day), a dotted estimate to the end of the month, and a month-by-month table. Tap a paycheck to enter what actually landed in checking, or add extra income (bonus, refund, sold something); both also count in that month's budget. The start date can be changed at the bottom of the page.

**Extra income (bonus, tax refund, gift cash).** Tap **+**, switch to **Income**, enter the amount and pick what it is. It adds to that month's income (so "Unplanned" goes up), shows in Activity and Recent activity, and moves the money-over-time graph up. There's also an **Add extra income** link on Home.

**Today.** Home shows today's date, how many days are left in the month, how much you can spend per day, the next payday, and what still has to be paid before then. If the app stays open past midnight it moves to the new day by itself.

**Month wrap-up: how far under budget, and what can go to savings.** Go back to a finished month on Home (‹) to see its wrap-up: paychecks − fixed payments − spending = **left over**. It's split into income you never budgeted and how far each category came in under or over. Unspent money in rollover categories stays there and isn't counted as free. For the first 10 days of a month, Home shows a note about how last month went. When you move money to savings, tap **Record a transfer to savings**: the wrap-up then shows what's still free to move.

**Paycheck-to-paycheck months (optional).** In Setup, set "Budget month starts on day" to your payday (for example the 15th) and every month runs from payday to payday.

## Who did what

The first time you open the app on a phone, it asks **"Who's using this phone?"**: type both your names and tap the one that's you. The names are shared between your phones. Each phone remembers which of the two of you it belongs to, so renaming either person (Setup → Household) carries over everywhere.
- New spending defaults to the phone owner's name. You can switch it with the **Who** buttons, for example when logging something your partner bought.
- The app records who added and who last changed every entry. **Recent activity** on the Home screen shows the latest ("Sam added $18.75 · Dining out · Tacos"), and **Activity** notes "added by …" when someone logged a purchase for the other person.
- To fix a mix-up: Setup → Household → **Change who's who**.

## Screens

- **Home**: left to spend, a per-day pace, what's coming up, each category's progress bar, and the bill checklist
- **+**: add spending in a few taps: amount, category (showing what's left in each), card, who, date, note. Tick "refund" for returns.
- **Activity**: every transaction for the month, filterable by category, card or person. Tap one to edit or delete it.
- **Cards**: statement balances and due dates for each credit card
- **Setup**: paychecks, fixed payments, categories, cards, household names, sync, and backup or CSV export

## Getting it on your phones

The app is a set of plain files with no build step. Host it anywhere that serves static files. **GitHub Pages** is free:

1. In this repository on GitHub: **Settings → Pages → Build and deployment → Source: Deploy from a branch**, pick your branch and `/ (root)`, then Save.
2. After a minute it's live at `https://<your-username>.github.io/<repo-name>/`.
3. Open that link on each phone:
   - **iPhone (Safari):** Share → **Add to Home Screen**
   - **Android (Chrome):** ⋮ menu → **Add to Home screen / Install app**

It opens full-screen like a normal app and works offline.

> On its own, each phone keeps **its own separate data**. To share one budget, set up sync (below).

## Sharing one budget between two phones (Supabase, free)

Supabase is a hosted database. Its free tier is far more than a household budget will use. You share the budget with a **family code**, a phrase only the two of you know. There's no email and no account to create. This is a one-time setup of about 10 minutes.

1. Sign up at <https://supabase.com> and click **New project**. Name it anything (e.g. `our-budget`), set a database password (the app doesn't need it), and pick a region near you.
2. **Authentication → Sign In / Providers**: turn on **Allow anonymous sign-ins** and save. Each phone then gets its own invisible login.
3. **SQL Editor → New query**: paste the contents of [`supabase/schema.sql`](supabase/schema.sql) from this repo and click **Run**. This creates the tables and the security rules: only phones that entered your family code can see or change your data, and anyone guessing codes gets locked out after 30 wrong tries in an hour.
4. Connect the app to your project, using **one** of these options:
   - **Easiest:** put your **Project URL** and **publishable key** (from **Project Settings → API Keys**, or the **Connect** button) into [`js/config.js`](js/config.js) in this repo. Then the phones only need the family code. Both values are designed to be public; **never** use the secret / `service_role` key.
   - Or paste the URL and key into **Setup → Sync between phones** on each phone.
5. On **phone #1**: **Setup → Sync between phones** → type a family code, or tap **Make one for me** → **Start a family**. Everything already on this phone is uploaded.
6. On **phone #2**: type the **same code** → **Join family**. Spaces, dashes and capital letters don't matter.

From then on, anything either of you adds shows up on the other phone within a second or two. With no signal, the app keeps working: changes are saved on the phone and upload as soon as you're back online. The dot in the top-right corner is green when everything is uploaded and orange when changes are waiting.

Good to know:
- **The family code is the password to your budget.** It must be at least 10 letters or numbers, and a generated one (like `otter-maple-lantern-river-27`) is a good choice. You can see it later under Setup → Sync (tap to show).
- **New or reset phone?** Just enter the family code again. If a phone is lost, disconnect it from the list of phones in Setup → Sync.
- Free Supabase projects **pause after a week with no activity**. If you take a break, open the Supabase dashboard and click **Restore**. Your data is kept.
- You can see the raw data anytime in **Table Editor → family_records**.

## Backups

**Setup → Backup → Download backup** saves everything as a JSON file, and **Restore backup** loads one back. **Export CSV** gives a spreadsheet of every transaction.

## Development

```bash
npm test     # budget math + sync tests (Node 18+)
npm start    # serve locally at http://localhost:8080
```

Files:

| File | What it does |
| --- | --- |
| `js/budget.js` | all budget math: categories, rollover, bills, card statements, upcoming (no UI code) |
| `js/dates.js` | budget-month and statement-cycle date logic |
| `js/store.js` | data storage (localStorage, mirrored to Supabase when syncing) |
| `js/sync.js` | optional Supabase sync (family code, offline queue) |
| `js/config.js` | optional: your Supabase URL + publishable key built into the app |
| `supabase/schema.sql` | database tables and security rules for Supabase |
| `vendor/supabase.js` | the Supabase client library (v2.120.1, MIT license), bundled so the app needs no CDN |
| `js/app.js` | screens and interactions |

Amounts are stored as whole cents. When you change app files, bump `VERSION` in `sw.js` so installed phones pick up the update.

## Calendar and weekly meeting

The **Calendar** tab shows the month with paydays (green), bills and card bills
due (red, hollow once paid), automatic card charges (purple) and planned spending
(blue, orange if it went over). Days show what was spent, or the planned budget.
Tap a day to see everything on it, tick bills off, add spending for that day or
plan spending.

**Planned spending** is spending you intend to do with a budget each time, like
"Grocery run · Groceries · every Monday · $150". It doesn't add to your budget:
it's part of that category's money. Spending logged in that category on that day
is compared with the plan, so you can see if you came in over or under. Tap a
planned day to log spending for it, skip just that day, or change the plan.

**Weekly meeting** (the switch at the top of the Calendar tab) shows:
- things to talk about: a month that comes up short, bills not ticked off,
  categories over budget or going fast, planned days with nothing logged, and
  categories doing well;
- so far this month: money in, bills paid, category spending, left to spend,
  the past 7 days by category and how planned spending went;
- the rest of the month, week by week: paydays, bills, card bills and planned
  spending.

## Budget every 2 paychecks (4-week pay periods)

Setup → Household → **Budget period** can be **Every 2 paychecks (4 weeks)**
instead of calendar months. Each period starts on a payday and has exactly 2
paychecks (with pay every 2 weeks), e.g. Dec 24 – Jan 20, Jan 21 – Feb 17, …
(13 periods a year).

- Switching asks for the payday the first period starts on, changes category
  amounts from monthly to per period (× 12 ÷ 13, to the dollar), moves bill
  payments and savings transfers to the period holding the same date, and
  starts the money-over-time graph on that payday.
- Bills keep their due dates. A monthly bill counts in the period holding its
  due date; once a year each monthly bill has no due date in a period (for a
  bill due on the 1st with periods from Dec 24, that's Sep 2 – 29), which
  shows up as extra money.
- Card purchases count in the period their card bill is due.
- The Calendar tab still shows calendar months.
- Switching back to calendar months reverses the amounts (× 13 ÷ 12).

## Checking balance (will we run short before payday?)

Home's **Checking balance** card lists every paycheck, bill, card bill, debit-card
purchase and transfer to savings in the budget period by date, with what's left
in checking after each one. It starts with what was in checking when the budget
started (tap the first line to enter it), and each period after that starts with
what the one before ended with.

If the balance would go below $0 (for example the mortgage and a card bill both
due before the next paycheck), Home and the weekly meeting warn you ahead of
time: when it goes below $0, how low it gets and which paycheck brings it back
up, with a button to cover the gap from savings.

## Moving what's left over to savings

At the end of each period, everything left over (category money you didn't
spend plus income you never budgeted) is what to move to savings:
- the first days of the next period, Home says "Dec 24 – Jan 20 is done. You
  finished $X under budget" with a **Move $X to savings** button;
- the period's wrap-up (‹ on Home) and the weekly meeting show the same;
- the amount is capped so checking stays at $0 or above until the next
  paycheck (it says how much to keep and when to move the rest);
- tap the button once the money is moved; the transfer comes out of the
  checking balance and the reminder goes away.

During the period, Home and the meeting say how much will go to savings if
you stay on budget (the money that isn't planned).

**Minimum in checking:** Setup → Checking account → "Always keep at least" (or
the link on Home's checking card). Warnings then say when checking would go
below that amount (orange below the minimum, red below $0), "Cover from
savings" brings it back up to the minimum, and savings suggestions leave it in
checking.

## One page

There's no tab bar: everything starts from Home. ⚙️ in the top corner opens
Setup, and ‹ goes back from any other page. Home has:
- **The green banner:** the pay period (‹ › to move between them), what's left
  to spend, and a bar for how much of the category budget is spent. Three tiles
  under it: on track to save (tap for what that means), up or down since the
  start (tap for the graph) and the lowest checking balance (tap for the schedule).
- **Categories:** small squares with what's left (or how much over). Tap one for
  its purchases, or its **+** to add spending to it. **Edit** opens them in Setup.
- **Checking:** the balance now, the lowest point and where it ends, the next
  few things coming in and out, and the **Full schedule**.
- **Overview:** Bills (opens in place), Cards, Weekly meeting (with the
  calendar) and Activity.

Warnings (checking running low, bills past due, a period to wrap up) show
under the banner only when there's something to do. The round **+** adds
spending. Pop-up forms slide up from the bottom.
