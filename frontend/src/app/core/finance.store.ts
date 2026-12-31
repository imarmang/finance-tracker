import { computed, inject, Injectable, signal } from '@angular/core';
import {
  CATEGORIES,
  DrawerState,
  EntryType,
  Expense,
  ExpenseInput,
  Filters,
  Income,
  IncomeInput,
  PaymentMethod,
  PaymentMethodInput,
  SavingsAccount,
  SavingsAccountInput,
  SavingsDeposit,
  SavingsDepositInput,
  SavingsDirection,
} from './model';
import { daysIn, MONTHS, pad, TODAY, TODAY_MONTH } from './format';
import { multFor, summarize } from './finance';
import { ExpenseApi } from './expense.api';
import { IncomeApi } from './income.api';
import { PaymentMethodApi } from './payment-method.api';
import { BudgetApi, MonthBudgetDto } from './budget.api';
import { SavingsAccountApi } from './savings-account.api';
import { SavingsDepositApi } from './savings-deposit.api';
import { SavingsSummaryApi, SavingsSummaryDto } from './savings-summary.api';
import { ToastService } from './feedback.service';

const CPP_STORAGE_KEY = 'finance-tracker.cpp';

/** Reads the saved points value from this browser, or 1 (one cent per point) if none was saved. */
function loadCpp(): number {
  try {
    const raw = localStorage.getItem(CPP_STORAGE_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 1;
  } catch {
    return 1;
  }
}

/** Persists the points value to this browser so it survives a reload. Fails silently if storage is unavailable. */
function saveCpp(value: number): void {
  try {
    localStorage.setItem(CPP_STORAGE_KEY, String(value));
  } catch {
    // Private browsing or blocked storage: the value just won't survive a reload.
  }
}

/**
 * Holds every piece of app state. Expenses, income and payment methods are loaded from and saved to
 * the backend, including each month's budget and expected take-home pay.
 */
@Injectable({ providedIn: 'root' })
export class FinanceStore {
  private readonly api = inject(ExpenseApi);
  private readonly incomeApi = inject(IncomeApi);
  private readonly paymentApi = inject(PaymentMethodApi);
  private readonly budgetApi = inject(BudgetApi);
  private readonly savingsAccountApi = inject(SavingsAccountApi);
  private readonly savingsDepositApi = inject(SavingsDepositApi);
  private readonly savingsSummaryApi = inject(SavingsSummaryApi);
  private readonly toast = inject(ToastService);

  readonly categories = CATEGORIES;
  readonly months = MONTHS;

  readonly cards = signal<PaymentMethod[]>([]);
  /** True once the payment methods have been fetched successfully. Tells an empty list apart from a failed load. */
  readonly cardsLoaded = signal(false);
  readonly expenses = signal<Expense[]>([]);
  readonly income = signal<Income[]>([]);
  readonly budgets = signal<Record<string, Record<string, number>>>({});
  readonly expected = signal<Record<string, number>>({});
  readonly savingsAccounts = signal<SavingsAccount[]>([]);
  /** True once the savings accounts have been fetched successfully. Tells an empty list apart from a failed load. */
  readonly savingsAccountsLoaded = signal(false);
  readonly savingsDeposits = signal<SavingsDeposit[]>([]);
  readonly savingsSummary = signal<SavingsSummaryDto | null>(null);
  readonly cpp = signal(loadCpp());
  readonly month = signal(TODAY_MONTH);
  readonly filters = signal<Filters>({ q: '', type: 'all', cat: '', card: '' });
  readonly drawer = signal<DrawerState | null>(null);

  readonly summary = computed(() =>
    summarize(this.month(), this.expenses(), this.income(), this.cpp()),
  );
  readonly yearSummaries = computed(() =>
    MONTHS.map((key) => summarize(key, this.expenses(), this.income(), this.cpp())),
  );
  readonly vendors = computed(() => [...new Set(this.expenses().map((e) => e.vendor))].sort());
  readonly budgetForMonth = computed(() => this.budgets()[this.month()] ?? {});
  readonly budgetTotal = computed(() =>
    Object.values(this.budgetForMonth()).reduce((t, v) => t + v, 0),
  );
  readonly expectedForMonth = computed(() => this.expected()[this.month()] ?? 0);

  multFor(cardName: string, category: string): number {
    return multFor(this.cards(), cardName, category);
  }

  /** The most recent purchase at a vendor, used to pre-fill the form. */
  lastPurchaseFrom(vendor: string): Expense | undefined {
    const name = vendor.trim().toLowerCase();
    if (!name) return undefined;
    return this.expenses()
      .filter((e) => e.vendor.toLowerCase() === name)
      .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  }

  /** Date a new entry starts on: today in the current month, otherwise the last day of the month shown. */
  defaultDate(): string {
    const month = this.month();
    return month === TODAY_MONTH ? TODAY : `${month}-${pad(daysIn(month))}`;
  }

  /** Latest date a transaction can have: today, or the last day of the month being viewed if that is earlier. */
  readonly maxDate = computed(() => {
    const monthEnd = `${this.month()}-${pad(daysIn(this.month()))}`;
    return monthEnd < TODAY ? monthEnd : TODAY;
  });

  setMonth(key: string): void {
    this.month.set(key);
    this.loadSavingsSummary();
  }

  shiftMonth(step: number): void {
    const i = MONTHS.indexOf(this.month()) + step;
    if (i >= 0 && i < MONTHS.length) {
      this.month.set(MONTHS[i]);
      this.loadSavingsSummary();
    }
  }

  openDrawer(
    type: EntryType = 'expense',
    id: number | null = null,
    accountId: number | null = null,
    direction: SavingsDirection = 'deposit',
  ): void {
    this.drawer.set({ type, id, accountId, direction });
  }

  closeDrawer(): void {
    this.drawer.set(null);
  }

  /** Fetches every expense from the backend. Shows a toast if the request fails. */
  async loadExpenses(): Promise<void> {
    try {
      this.expenses.set(await this.api.list());
    } catch {
      this.toast.show('Could not load transactions. Check that the backend is running.');
    }
  }

  async saveExpense(input: ExpenseInput, id: number | null): Promise<Expense> {
    if (id !== null) {
      const updated = await this.api.update(id, input);
      this.expenses.update((list) => list.map((e) => (e.id === id ? updated : e)));
      return updated;
    }
    const created = await this.api.create(input);
    this.expenses.update((list) => [...list, created]);
    return created;
  }

  async removeExpense(id: number): Promise<Expense | undefined> {
    const removed = this.expenses().find((e) => e.id === id);
    await this.api.remove(id);
    this.expenses.update((list) => list.filter((e) => e.id !== id));
    return removed;
  }

  /** Re-creates a deleted expense. The backend assigns it a new id. */
  async restoreExpense(expense: Expense): Promise<void> {
    const { id: _id, ...input } = expense;
    const created = await this.api.create(input);
    this.expenses.update((list) => [...list, created]);
  }

  /** Fetches every income entry from the backend. Shows a toast if the request fails. */
  async loadIncome(): Promise<void> {
    try {
      this.income.set(await this.incomeApi.list());
    } catch {
      this.toast.show('Could not load income. Check that the backend is running.');
    }
  }

  async saveIncome(input: IncomeInput, id: number | null): Promise<Income> {
    if (id !== null) {
      const updated = await this.incomeApi.update(id, input);
      this.income.update((list) => list.map((i) => (i.id === id ? updated : i)));
      return updated;
    }
    const created = await this.incomeApi.create(input);
    this.income.update((list) => [...list, created]);
    return created;
  }

  async removeIncome(id: number): Promise<Income | undefined> {
    const removed = this.income().find((i) => i.id === id);
    await this.incomeApi.remove(id);
    this.income.update((list) => list.filter((i) => i.id !== id));
    return removed;
  }

  /** Re-creates a deleted income entry. The backend assigns it a new id. */
  async restoreIncome(income: Income): Promise<void> {
    const { id: _id, ...input } = income;
    const created = await this.incomeApi.create(input);
    this.income.update((list) => [...list, created]);
  }

  setFilters(patch: Partial<Filters>): void {
    this.filters.update((f) => ({ ...f, ...patch }));
  }

  /** Fetches every saved month's budget. Shows a toast if the request fails. */
  async loadBudgets(): Promise<void> {
    try {
      const months = await this.budgetApi.list();
      this.budgets.set(Object.fromEntries(months.map((m) => [m.month, m.categories])));
      this.expected.set(Object.fromEntries(months.map((m) => [m.month, m.expectedIncome])));
    } catch {
      this.toast.show('Could not load budgets. Check that the backend is running.');
    }
  }

  setBudget(category: string, amount: number): void {
    const key = this.month();
    this.budgets.update((all) => ({ ...all, [key]: { ...(all[key] ?? {}), [category]: amount } }));
    this.saveMonth(key);
  }

  copyBudgetFromPrevious(): void {
    const i = MONTHS.indexOf(this.month());
    if (i <= 0) return;
    const key = this.month();
    const prev = MONTHS[i - 1];
    this.budgets.update((all) => ({ ...all, [key]: { ...(all[prev] ?? {}) } }));
    this.expected.update((all) => ({ ...all, [key]: all[prev] ?? 0 }));
    this.saveMonth(key);
  }

  setExpected(amount: number): void {
    const key = this.month();
    this.expected.update((all) => ({ ...all, [key]: amount }));
    this.saveMonth(key);
  }

  /** Saves one month's budget. Limits of zero or less mean "no limit", so they are not stored. */
  private saveMonth(month: string): void {
    const categories = Object.fromEntries(
      Object.entries(this.budgets()[month] ?? {}).filter(([, amount]) => amount > 0),
    );
    const input: Pick<MonthBudgetDto, 'expectedIncome' | 'categories'> = {
      expectedIncome: this.expected()[month] ?? 0,
      categories,
    };
    this.budgetApi.save(month, input).catch(() => this.toast.show('Could not save the budget. Try again.'));
  }

  setCpp(value: number): void {
    this.cpp.set(value);
    saveCpp(value);
  }

  /** Fetches every payment method from the backend. Shows a toast if the request fails. */
  async loadCards(): Promise<void> {
    try {
      this.cards.set(await this.paymentApi.list());
      this.cardsLoaded.set(true);
    } catch {
      this.toast.show('Could not load payment methods. Check that the backend is running.');
    }
  }

  /** Saves a new payment method. Rejects with a 409 HttpErrorResponse when the name is already used. */
  async addCard(input: PaymentMethodInput): Promise<PaymentMethod> {
    const created = await this.paymentApi.create(input);
    this.cards.update((list) => [...list, created]);
    return created;
  }

  /** True when at least one saved expense was paid with this payment method. Such a method cannot be deleted. */
  cardInUse(name: string): boolean {
    return this.expenses().some((e) => e.card === name);
  }

  async removeCard(index: number): Promise<PaymentMethod> {
    const removed = this.cards()[index];
    await this.paymentApi.remove(removed.id);
    this.cards.update((list) => list.filter((c) => c.id !== removed.id));
    return removed;
  }

  /** Re-creates a removed payment method at the position it had. The backend assigns it a new id. */
  async restoreCard(index: number, card: PaymentMethod): Promise<void> {
    const { id: _id, ...input } = card;
    const created = await this.paymentApi.create(input);
    this.cards.update((list) => [...list.slice(0, index), created, ...list.slice(index)]);
  }

  setCardDefault(index: number, value: number): Promise<void> {
    return this.updateCard(index, (c) => ({ ...c, defaultMult: value }));
  }

  setCardRule(index: number, category: string, value: number): Promise<void> {
    return this.updateCard(index, (c) => ({ ...c, rules: { ...c.rules, [category]: value } }));
  }

  /** Moves a bonus to another category. Does nothing if that category already has a bonus. */
  renameCardRule(index: number, from: string, to: string): Promise<void> {
    return this.updateCard(index, (c) => {
      if (c.rules[to] !== undefined) return c;
      const rules = { ...c.rules };
      rules[to] = rules[from];
      delete rules[from];
      return { ...c, rules };
    });
  }

  removeCardRule(index: number, category: string): Promise<void> {
    return this.updateCard(index, (c) => {
      const rules = { ...c.rules };
      delete rules[category];
      return { ...c, rules };
    });
  }

  addCardRule(index: number): Promise<void> {
    const card = this.cards()[index];
    const free = this.categories.find((k) => card.rules[k.name] === undefined);
    if (!free) return Promise.resolve();
    return this.setCardRule(index, free.name, Math.max(card.defaultMult, 1) + 1);
  }

  /**
   * Applies a change to one payment method and saves the whole method. The list updates right away;
   * if the save fails the change is rolled back and the error is rethrown for the page to show.
   */
  private async updateCard(index: number, change: (card: PaymentMethod) => PaymentMethod): Promise<void> {
    const previous = this.cards()[index];
    const next = change(previous);
    this.cards.update((list) => list.map((c) => (c.id === previous.id ? next : c)));
    try {
      const { id, ...input } = next;
      const saved = await this.paymentApi.update(id, input);
      this.cards.update((list) => list.map((c) => (c.id === id ? saved : c)));
    } catch (error) {
      this.cards.update((list) => list.map((c) => (c.id === previous.id ? previous : c)));
      throw error;
    }
  }

  /** Fetches every savings account from the backend. Shows a toast if the request fails. */
  async loadSavingsAccounts(): Promise<void> {
    try {
      this.savingsAccounts.set(await this.savingsAccountApi.list());
      this.savingsAccountsLoaded.set(true);
    } catch {
      this.toast.show('Could not load savings accounts. Check that the backend is running.');
    }
  }

  /** Fetches every savings deposit from the backend. Shows a toast if the request fails. */
  async loadSavingsDeposits(): Promise<void> {
    try {
      this.savingsDeposits.set(await this.savingsDepositApi.list());
    } catch {
      this.toast.show('Could not load savings deposits. Check that the backend is running.');
    }
  }

  /** Fetches the savings summary for the month currently shown. Shows a toast if the request fails. */
  async loadSavingsSummary(): Promise<void> {
    try {
      this.savingsSummary.set(await this.savingsSummaryApi.get(this.month()));
    } catch {
      this.toast.show('Could not load the savings summary. Check that the backend is running.');
    }
  }

  async addSavingsAccount(input: SavingsAccountInput): Promise<SavingsAccount> {
    const created = await this.savingsAccountApi.create(input);
    this.savingsAccounts.update((list) => [...list, created]);
    return created;
  }

  async updateSavingsAccount(id: number, input: SavingsAccountInput): Promise<SavingsAccount> {
    const updated = await this.savingsAccountApi.update(id, input);
    this.savingsAccounts.update((list) => list.map((a) => (a.id === id ? updated : a)));
    return updated;
  }

  async removeSavingsAccount(id: number): Promise<void> {
    await this.savingsAccountApi.remove(id);
    this.savingsAccounts.update((list) => list.filter((a) => a.id !== id));
  }

  /** Re-creates a removed savings account. The backend assigns it a new id. */
  async restoreSavingsAccount(account: SavingsAccount): Promise<void> {
    const { id: _id, balance: _balance, ...input } = account;
    const created = await this.savingsAccountApi.create(input);
    this.savingsAccounts.update((list) => [...list, created]);
  }

  async saveSavingsDeposit(input: SavingsDepositInput, id: number | null): Promise<SavingsDeposit> {
    const saved =
      id !== null
        ? await this.savingsDepositApi.update(id, input)
        : await this.savingsDepositApi.create(input);
    this.savingsDeposits.update((list) =>
      id !== null ? list.map((d) => (d.id === id ? saved : d)) : [...list, saved],
    );
    await Promise.all([this.loadSavingsAccounts(), this.loadSavingsSummary()]);
    return saved;
  }

  async removeSavingsDeposit(id: number): Promise<SavingsDeposit | undefined> {
    const removed = this.savingsDeposits().find((d) => d.id === id);
    await this.savingsDepositApi.remove(id);
    this.savingsDeposits.update((list) => list.filter((d) => d.id !== id));
    await Promise.all([this.loadSavingsAccounts(), this.loadSavingsSummary()]);
    return removed;
  }

  /** Re-creates a deleted savings deposit. The backend assigns it a new id. */
  async restoreSavingsDeposit(deposit: SavingsDeposit): Promise<void> {
    const { id: _id, ...input } = deposit;
    const created = await this.savingsDepositApi.create(input);
    this.savingsDeposits.update((list) => [...list, created]);
    await Promise.all([this.loadSavingsAccounts(), this.loadSavingsSummary()]);
  }
}
