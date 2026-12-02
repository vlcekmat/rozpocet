# Rozpočet

A small mobile web app (PWA) for planning a monthly budget around your income and logging expenses as quickly as possible.

**Logging an expense:** type the amount → tap a category. That's it. The description fills itself in (Snídaně / Oběd / Svačina / Večeře by time of day for food, otherwise the category name).
Things you log often (e.g. *Oběd 212 Kč*) show up as quick buttons. One tap saves them.

## Features
- **Money & accounts** – track your current account, cash, and savings account. Expenses can be paid *from the account* or *in cash* (one tap). ATM withdrawals and transfers move money between accounts, and an expense in the *Spoření* (savings) category goes to the savings account automatically.
- **Statistiky** (statistics) – average daily and monthly spending and its trend, how much of your income you save, spending by month / day / weekday, categories with their trend, how your balances develop over time, and the things you spend on most often.
- **Any currency** – the Add screen has a currency button (EUR, USD, … 300+ currencies) and shows the conversion to Kč while you type. Every amount field also accepts a currency. Amounts are converted at the current rate at the moment you log them, and the original amount stays visible in the history. Expected expenses in a foreign currency are re-converted at the latest rate.
- **Replanning from your account balance** – when you change your account/cash balance or the number of days, the category budget adjusts itself to what you actually have: fixed costs and expected expenses stay reserved, flexible categories shrink proportionally, and savings get the rest (can be undone).
- **Account balance** – enter how much you have, how many days it has to last, and your expected expenses (rent, gifts…). Expected expenses are also subtracted from their category's monthly budget, so the daily and monthly limits already account for them. The app works out how much you can spend per day and how much you have left today. Expected expenses also show on the Add screen under *Čeká na zaplacení* (waiting to be paid). After you pay one, tap it to log it in one go. If you paid a different amount, type it first and then tap the expense.
- **Přidat** – numeric keypad, categories sorted by how often you use them, today's remaining limit, Undo after saving
- **Přehled** – how much is left, how much you can spend today, progress per category, and where you should be based on the day of the month
- **Historie** – expenses by day, filter by category, edit or delete with a tap, one-off income
- **Plán** – income for each month (manual, or your regular income as the default); categories of type *Proměnlivé / Fixní / Zábava / Rezerva / Spoření*
  - **Manual** plan, or **automatic**: at the start of each period the plan is recalculated from your average spending over the last N months. Fixed costs and the reserve stay as they are, and savings get the remainder.
- Budget period starting on any day (e.g. from payday)
- Works offline, can be installed to the home screen, light/dark mode
- Backup / import as JSON, export as CSV

## Privacy and backup
Data is stored in your phone's browser. This repository contains no personal data.

**Automatic cloud backup:** Plán → settings → *Záloha do cloudu*. After every change the data is saved to your own **private** GitHub repository (e.g. `rozpocet-data`), and it is downloaded and merged when you open the app. You need a fine-grained token with access to that one repository only (*Contents: Read and write*). On a new phone, or after reinstalling, just connect again and everything is restored.

Note for iPhone: an app added to the Home Screen has its own storage, separate from Safari. Deleting the icon deletes its data too, so turn the backup on first.

## Installing on your phone
1. Open the app in Safari (iPhone) or Chrome (Android).
2. Share → **Add to Home Screen**.

### Subscriptions and recurring payments

The *Předplatné a pravidelné platby* section in Plán lists what you pay regularly. It also shows the monthly and yearly totals. Each payment has a frequency (weekly, monthly, quarterly or yearly) and a next due date. When a payment falls into the current period, or before the date your money must last until, it appears in the expected expenses automatically. After you pay it with one tap on the Add screen, the next date is scheduled.

### Category ratio

Every manual change to a category amount stores your ratio between the categories. Fixed categories are not part of the ratio. Planning from the account balance first reserves fixed payments and expected expenses. It then splits the rest across the categories in that ratio, including savings.

## Hotovost v cizí měně

V Plánu → Stav peněz → „Hotovost v cizí měně“ si zapíšeš bankovky v jiné měně (např. eura z dovolené). Do peněz na utrácení se nepočítají. Tlačítkem „Rozměnit / vložit“ je převedeš na účet nebo do hotovosti v Kč za skutečně obdrženou částku (aplikace ukáže kurz a poplatek). Výdaj v té měně můžeš zaplatit přímo z ní – přepínač „Z účtu / Hotově / Hotově EUR“ na obrazovce Přidat.
