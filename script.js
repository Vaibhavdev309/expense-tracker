/* =========================================================
   Expense Tracker — single source of truth + render pattern
   state  ──►  render()  ──►  DOM
   Every user action changes `state`, renders, then persists the
   change to IndexedDB (see db.js) in the background.
   ========================================================= */

const LEGACY_KEY = "expense-tracker:v1"; // old localStorage data, migrated once
const THEME_KEY = "expense-tracker:theme";
const LEGACY_BUDGET_KEY = "expense-tracker:budget";

const CATEGORIES = {
  expense: [
    { id: "food", label: "Food", icon: "🍔" },
    { id: "transport", label: "Transport", icon: "🚕" },
    { id: "shopping", label: "Shopping", icon: "🛍️" },
    { id: "bills", label: "Bills", icon: "💡" },
    { id: "rent", label: "Rent", icon: "🏠" },
    { id: "health", label: "Health", icon: "💊" },
    { id: "entertainment", label: "Entertainment", icon: "🎬" },
    { id: "other-exp", label: "Other", icon: "📦" },
  ],
  income: [
    { id: "salary", label: "Salary", icon: "💼" },
    { id: "freelance", label: "Freelance", icon: "🧑‍💻" },
    { id: "investment", label: "Investment", icon: "📈" },
    { id: "gift", label: "Gift", icon: "🎁" },
    { id: "other-inc", label: "Other", icon: "💵" },
  ],
};
const ALL_CATEGORIES = [...CATEGORIES.expense, ...CATEGORIES.income];
const categoryById = (id) => ALL_CATEGORIES.find((c) => c.id === id) || { label: id, icon: "❓" };

/* ---------- State ---------- */
const state = {
  transactions: [], // loaded from IndexedDB in init()
  filters: { search: "", type: "all", category: "all", month: "" },
  editingId: null,
  lastDeleted: null, // for undo
  budget: 0,
};

// Write to the DB. The UI is already updated ("optimistic update");
// if the write fails we tell the user instead of failing silently.
function persist(promise) {
  return promise.catch((err) => {
    console.error("DB error:", err);
    toast("⚠️ Could not save to database");
  });
}

// One-time move of old localStorage data into IndexedDB.
async function migrateFromLocalStorage() {
  const raw = localStorage.getItem(LEGACY_KEY);
  if (raw) {
    try {
      const old = JSON.parse(raw) || [];
      if (old.length) await DB.putMany(old);
    } catch (err) {
      console.error("Migration failed:", err);
      return; // keep the old data so nothing is lost
    }
    localStorage.removeItem(LEGACY_KEY);
  }
  const oldBudget = localStorage.getItem(LEGACY_BUDGET_KEY);
  if (oldBudget !== null) {
    await DB.setSetting("budget", Number(oldBudget) || 0);
    localStorage.removeItem(LEGACY_BUDGET_KEY);
  }
}

/* ---------- DOM refs ---------- */
const $ = (sel) => document.querySelector(sel);
const el = {
  form: $("#txForm"),
  formTitle: $("#formTitle"),
  desc: $("#desc"),
  amount: $("#amount"),
  date: $("#date"),
  category: $("#category"),
  submitBtn: $("#submitBtn"),
  cancelEdit: $("#cancelEdit"),
  formError: $("#formError"),
  balance: $("#balance"),
  income: $("#income"),
  expense: $("#expense"),
  list: $("#txList"),
  empty: $("#emptyState"),
  breakdown: $("#breakdown"),
  filteredTotal: $("#filteredTotal"),
  search: $("#search"),
  filterType: $("#filterType"),
  filterCategory: $("#filterCategory"),
  filterMonth: $("#filterMonth"),
  clearFilters: $("#clearFilters"),
  toast: $("#toast"),
  themeBtn: $("#themeBtn"),
  exportBtn: $("#exportBtn"),
  budgetBtn: $("#budgetBtn"),
  budgetFill: $("#budgetFill"),
  budgetText: $("#budgetText"),
  budgetMonth: $("#budgetMonth"),
};

/* ---------- Helpers ---------- */
const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const fmt = (n) => money.format(n);
// local date (not UTC) — toISOString() would give yesterday before 5:30 AM in IST
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const selectedType = () => el.form.querySelector('input[name="type"]:checked').value;

function escapeHTML(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// sum of amounts for a given type — the core use of reduce()
const sumBy = (list, type) =>
  list.filter((t) => t.type === type).reduce((acc, t) => acc + t.amount, 0);

/* ---------- Derived data ---------- */
function getFiltered() {
  const { search, type, category, month } = state.filters;
  const q = search.trim().toLowerCase();
  return state.transactions
    .filter((t) => type === "all" || t.type === type)
    .filter((t) => category === "all" || t.category === category)
    .filter((t) => !month || t.date.startsWith(month))
    .filter((t) => !q || t.desc.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
}

/* ---------- Render ---------- */
function render() {
  renderSummary();
  renderList();
  renderBreakdown();
  renderBudget();
}

function renderBudget() {
  // budget applies to the filtered month, or the current month
  const month = state.filters.month || today().slice(0, 7);
  const label = new Date(month + "-01T00:00").toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  el.budgetMonth.textContent = `· ${label}`;

  if (!state.budget) {
    el.budgetFill.style.width = "0%";
    el.budgetText.textContent = "No budget set. Set one to track your monthly spending.";
    return;
  }
  const spent = sumBy(state.transactions.filter((t) => t.date.startsWith(month)), "expense");
  const pct = (spent / state.budget) * 100;
  el.budgetFill.style.width = Math.min(pct, 100) + "%";
  el.budgetFill.classList.toggle("warn", pct >= 80 && pct < 100);
  el.budgetFill.classList.toggle("over", pct >= 100);
  const left = state.budget - spent;
  el.budgetText.textContent =
    `${fmt(spent)} of ${fmt(state.budget)} (${pct.toFixed(0)}%) · ` +
    (left >= 0 ? `${fmt(left)} left` : `over by ${fmt(-left)} ⚠️`);
}

function editBudget() {
  const wrap = document.createElement("span");
  wrap.className = "budget-input";
  wrap.innerHTML = `<input type="number" min="0" step="100" placeholder="₹ amount" value="${state.budget || ""}" />
    <button class="btn primary small">Save</button>`;
  el.budgetBtn.replaceWith(wrap);
  const input = wrap.querySelector("input");
  input.focus();
  const done = (saveIt) => {
    if (saveIt) {
      const v = parseFloat(input.value);
      state.budget = v > 0 ? v : 0;
      persist(DB.setSetting("budget", state.budget));
      toast(state.budget ? "Budget saved" : "Budget removed");
    }
    wrap.replaceWith(el.budgetBtn);
    el.budgetBtn.textContent = state.budget ? "Edit budget" : "Set budget";
    renderBudget();
  };
  wrap.querySelector("button").addEventListener("click", () => done(true));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") done(true);
    if (e.key === "Escape") done(false);
  });
}

function renderSummary() {
  const inc = sumBy(state.transactions, "income");
  const exp = sumBy(state.transactions, "expense");
  const bal = inc - exp;
  el.income.textContent = fmt(inc);
  el.expense.textContent = fmt(exp);
  el.balance.textContent = fmt(bal);
  el.balance.classList.toggle("negative", bal < 0);
}

function renderList() {
  const items = getFiltered();
  el.empty.classList.toggle("hidden", items.length > 0);
  el.empty.textContent = state.transactions.length
    ? "No transactions match these filters."
    : "No transactions yet. Add one above 👆";

  const net = sumBy(items, "income") - sumBy(items, "expense");
  el.filteredTotal.textContent = items.length
    ? `${items.length} transaction${items.length > 1 ? "s" : ""} · net ${fmt(net)}`
    : "";

  el.list.innerHTML = items
    .map((t) => {
      const cat = categoryById(t.category);
      const sign = t.type === "income" ? "+" : "−";
      const dateStr = new Date(t.date + "T00:00").toLocaleDateString("en-IN", {
        day: "numeric", month: "short", year: "numeric",
      });
      return `
        <li class="tx ${t.type}" data-id="${t.id}">
          <div class="tx-icon">${cat.icon}</div>
          <div>
            <div class="tx-desc">${escapeHTML(t.desc)}</div>
            <div class="tx-meta">${cat.label} · ${dateStr}</div>
          </div>
          <div class="tx-amount">${sign}${fmt(t.amount)}</div>
          <div class="tx-actions">
            <button class="icon-btn" data-action="edit" title="Edit">✏️</button>
            <button class="icon-btn" data-action="delete" title="Delete">🗑️</button>
          </div>
        </li>`;
    })
    .join("");
}

function renderBreakdown() {
  // respect month filter so you can see "this month's" spending
  const month = state.filters.month;
  const expenses = state.transactions.filter(
    (t) => t.type === "expense" && (!month || t.date.startsWith(month))
  );

  const totals = expenses.reduce((acc, t) => {
    acc[t.category] = (acc[t.category] || 0) + t.amount;
    return acc;
  }, {});

  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
  if (!entries.length) {
    el.breakdown.innerHTML = `<p class="empty">No expenses${month ? " this month" : ""} yet.</p>`;
    return;
  }
  const max = entries[0][1];
  const total = entries.reduce((s, [, v]) => s + v, 0);

  el.breakdown.innerHTML = entries
    .map(([id, amt]) => {
      const cat = categoryById(id);
      const pct = ((amt / total) * 100).toFixed(0);
      return `
        <div class="bar-row">
          <div class="bar-head">
            <span>${cat.icon} ${cat.label}</span>
            <span>${fmt(amt)} · ${pct}%</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${(amt / max) * 100}%"></div></div>
        </div>`;
    })
    .join("");
}

function fillCategorySelect(type, selected) {
  el.category.innerHTML = CATEGORIES[type]
    .map((c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`)
    .join("");
  if (selected) el.category.value = selected;
}

function fillFilterCategories() {
  const opt = (c) => `<option value="${c.id}">${c.icon} ${c.label}</option>`;
  el.filterCategory.innerHTML =
    `<option value="all">All categories</option>` +
    `<optgroup label="Expense">${CATEGORIES.expense.map(opt).join("")}</optgroup>` +
    `<optgroup label="Income">${CATEGORIES.income.map(opt).join("")}</optgroup>`;
}

/* ---------- Actions ---------- */
function handleSubmit(e) {
  e.preventDefault();
  const desc = el.desc.value.trim();
  const amount = parseFloat(el.amount.value);
  const date = el.date.value;

  if (!desc) return showError("Please enter a description.");
  if (!(amount > 0)) return showError("Amount must be greater than 0.");
  if (!date) return showError("Please pick a date.");
  showError("");

  const data = {
    desc,
    amount: Math.round(amount * 100) / 100,
    date,
    type: selectedType(),
    category: el.category.value,
  };

  let saved;
  if (state.editingId) {
    const old = state.transactions.find((t) => t.id === state.editingId);
    saved = { ...old, ...data };
    state.transactions = state.transactions.map((t) => (t.id === saved.id ? saved : t));
    toast("Transaction updated");
  } else {
    saved = { id: uid(), createdAt: Date.now(), ...data };
    state.transactions.push(saved);
    toast(`${data.type === "income" ? "Income" : "Expense"} added`);
  }

  persist(DB.put(saved)); // one row written, not the whole list
  resetForm();
  render();
}

function startEdit(id) {
  const t = state.transactions.find((x) => x.id === id);
  if (!t) return;
  state.editingId = id;
  el.form.querySelector(`input[value="${t.type}"]`).checked = true;
  fillCategorySelect(t.type, t.category);
  el.desc.value = t.desc;
  el.amount.value = t.amount;
  el.date.value = t.date;
  el.formTitle.textContent = "Edit transaction";
  el.submitBtn.textContent = "Save";
  el.cancelEdit.classList.remove("hidden");
  el.form.scrollIntoView({ behavior: "smooth", block: "center" });
  el.desc.focus();
}

function deleteTx(id) {
  const index = state.transactions.findIndex((t) => t.id === id);
  if (index === -1) return;
  state.lastDeleted = { tx: state.transactions[index], index };
  state.transactions.splice(index, 1);
  if (state.editingId === id) resetForm();
  persist(DB.remove(id));
  render();
  toast("Transaction deleted", { label: "Undo", onClick: undoDelete });
}

function undoDelete() {
  if (!state.lastDeleted) return;
  const { tx, index } = state.lastDeleted;
  state.transactions.splice(index, 0, tx);
  state.lastDeleted = null;
  persist(DB.put(tx));
  render();
  toast("Restored");
}

function resetForm() {
  state.editingId = null;
  el.form.reset();
  el.date.value = today();
  fillCategorySelect("expense");
  el.formTitle.textContent = "Add transaction";
  el.submitBtn.textContent = "Add";
  el.cancelEdit.classList.add("hidden");
  showError("");
}

function showError(msg) {
  el.formError.textContent = msg;
}

let toastTimer;
function toast(msg, action) {
  el.toast.innerHTML = `<span>${escapeHTML(msg)}</span>`;
  if (action) {
    const btn = document.createElement("button");
    btn.textContent = action.label;
    btn.onclick = () => {
      action.onClick();
    };
    el.toast.appendChild(btn);
  }
  el.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove("show"), action ? 5000 : 2200);
}

function exportCSV() {
  if (!state.transactions.length) return toast("Nothing to export");
  const header = ["Date", "Type", "Category", "Description", "Amount"];
  const rows = [...state.transactions]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((t) => [t.date, t.type, categoryById(t.category).label, t.desc, t.amount]);
  const csv = [header, ...rows]
    .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `expenses-${today()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  el.themeBtn.textContent = theme === "dark" ? "☀️" : "🌙";
  localStorage.setItem(THEME_KEY, theme);
}

/* ---------- Event wiring ---------- */
el.form.addEventListener("submit", handleSubmit);
el.cancelEdit.addEventListener("click", resetForm);

// switching Income/Expense swaps category options
el.form.querySelectorAll('input[name="type"]').forEach((r) =>
  r.addEventListener("change", () => fillCategorySelect(selectedType()))
);

// event delegation: one listener for all edit/delete buttons
el.list.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = btn.closest(".tx").dataset.id;
  if (btn.dataset.action === "edit") startEdit(id);
  if (btn.dataset.action === "delete") deleteTx(id);
});

// filters
el.search.addEventListener("input", (e) => { state.filters.search = e.target.value; renderList(); });
el.filterType.addEventListener("change", (e) => { state.filters.type = e.target.value; renderList(); });
el.filterCategory.addEventListener("change", (e) => { state.filters.category = e.target.value; renderList(); });
el.filterMonth.addEventListener("change", (e) => { state.filters.month = e.target.value; render(); });
el.clearFilters.addEventListener("click", () => {
  state.filters = { search: "", type: "all", category: "all", month: "" };
  el.search.value = "";
  el.filterType.value = "all";
  el.filterCategory.value = "all";
  el.filterMonth.value = "";
  render();
});

el.themeBtn.addEventListener("click", () =>
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark")
);
el.exportBtn.addEventListener("click", exportCSV);
el.budgetBtn.addEventListener("click", editBudget);

// Esc cancels editing
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && state.editingId) resetForm();
});

/* ---------- Init ---------- */
applyTheme(
  localStorage.getItem(THEME_KEY) ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
);
fillFilterCategories();
resetForm();
render(); // show the empty UI right away, then fill it from the DB

async function init() {
  try {
    await migrateFromLocalStorage();
    const [transactions, budget] = await Promise.all([DB.getAll(), DB.getSetting("budget")]);
    state.transactions = transactions || [];
    state.budget = Number(budget) || 0;
  } catch (err) {
    console.error("Could not open database:", err);
    toast("⚠️ Database unavailable. Changes won't be saved");
  }
  el.budgetBtn.textContent = state.budget ? "Edit budget" : "Set budget";
  render();
}
init();
