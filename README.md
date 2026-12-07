# 💰 Expense Tracker

A simple expense tracker built with vanilla **HTML, CSS and JavaScript**: no frameworks, no backend.

## Features
- Add income & expenses with category, amount and date
- Live balance, income and expense summary
- Edit / delete with undo
- Search and filter by type, category and month
- Spending-by-category breakdown
- Monthly budget with progress bar (green → amber at 80% → red when over)
- Export to CSV
- Light / dark theme, responsive on mobile
- Data stored in **IndexedDB**, the browser's built-in database (old localStorage data is migrated automatically)

## Run locally
Open `index.html` in a browser, or:
```bash
python3 -m http.server 5500
```

## How it works
One `state` object is the single source of truth. Every action updates `state`, then calls `save()` and `render()`. Totals are always derived with `reduce`, never stored, so they can't go out of sync.

`db.js` is a small repository layer over IndexedDB (`getAll`, `put`, `remove`, settings). The UI updates first, and each change then writes a single row to the DB.
