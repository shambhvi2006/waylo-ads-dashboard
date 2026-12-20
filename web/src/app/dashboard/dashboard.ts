// The one page: date filter, summary cards, sortable table, bar chart.
//
// State lives in signals. A signal is a value that tells Angular when it changes,
// so the template re-renders by itself. `computed` signals update automatically
// when the signals they read change (like a spreadsheet formula).
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { CampaignService } from '../campaign.service';
import type { Dashboard } from '../dashboard.models';

type SortKey = 'name' | 'status' | 'impressions' | 'clicks' | 'cost' | 'signups' | 'payingUsers' | 'costPerPayingUser';

/** Local date as YYYY-MM-DD (toISOString would use UTC and can be off by a day in India). */
export function toIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Form-level check: "from" must not be after "to". */
function fromBeforeTo(group: AbstractControl): ValidationErrors | null {
  const { from, to } = group.value as { from: string; to: string };
  return from && to && from > to ? { fromAfterTo: true } : null;
}

@Component({
  selector: 'app-dashboard',
  imports: [ReactiveFormsModule, CurrencyPipe, DecimalPipe],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class DashboardPage {
  private readonly campaigns = inject(CampaignService);

  // Reactive form: the form's structure and rules are defined here in TypeScript.
  readonly form = new FormGroup(
    {
      from: new FormControl(toIsoDate(new Date(Date.now() - 29 * 86_400_000)), { nonNullable: true, validators: Validators.required }),
      to: new FormControl(toIsoDate(new Date()), { nonNullable: true, validators: Validators.required }),
    },
    { validators: fromBeforeTo },
  );

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly data = signal<Dashboard | null>(null);
  readonly sortKey = signal<SortKey>('cost');
  readonly sortAsc = signal(false);

  readonly columns: Array<{ key: SortKey; label: string; numeric: boolean }> = [
    { key: 'name', label: 'Campaign', numeric: false },
    { key: 'status', label: 'Status', numeric: false },
    { key: 'impressions', label: 'Impressions', numeric: true },
    { key: 'clicks', label: 'Clicks', numeric: true },
    { key: 'cost', label: 'Spend', numeric: true },
    { key: 'signups', label: 'Signups', numeric: true },
    { key: 'payingUsers', label: 'Paying users', numeric: true },
    { key: 'costPerPayingUser', label: 'Cost per paying user', numeric: true },
  ];

  /** Rows in the chosen order. Unknown values (null) always go last. */
  readonly sortedRows = computed(() => {
    const rows = [...(this.data()?.rows ?? [])];
    const key = this.sortKey();
    const direction = this.sortAsc() ? 1 : -1;
    return rows.sort((a, b) => {
      const x = a[key];
      const y = b[key];
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * direction;
    });
  });

  /** Bar lengths as a percentage of the biggest value, so the longest bar fills the width. */
  readonly chartRows = computed(() => {
    const rows = (this.data()?.rows ?? []).filter((r) => r.cost !== null);
    const maxSpend = Math.max(...rows.map((r) => r.cost ?? 0), 0);
    const maxPayers = Math.max(...rows.map((r) => r.payingUsers ?? 0), 0);
    return rows.map((r) => ({
      row: r,
      spendPct: maxSpend > 0 ? ((r.cost ?? 0) / maxSpend) * 100 : 0,
      payersPct: maxPayers > 0 ? ((r.payingUsers ?? 0) / maxPayers) * 100 : 0,
    }));
  });

  constructor() {
    this.load();
  }

  load(): void {
    if (this.form.invalid) return;
    const { from, to } = this.form.getRawValue();
    this.loading.set(true);
    this.error.set(null);
    // subscribe() is what actually sends the request: an Observable does nothing until subscribed.
    this.campaigns.getDashboard(from, to).subscribe({
      next: (dashboard) => {
        this.data.set(dashboard);
        this.loading.set(false);
      },
      error: (err: Error) => {
        this.data.set(null); // never keep showing old numbers under a new date range
        this.error.set(err.message);
        this.loading.set(false);
      },
    });
  }

  sortBy(key: SortKey): void {
    if (this.sortKey() === key) this.sortAsc.update((asc) => !asc);
    else {
      this.sortKey.set(key);
      this.sortAsc.set(key === 'name' || key === 'status');
    }
  }

  ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    if (this.sortKey() !== key) return 'none';
    return this.sortAsc() ? 'ascending' : 'descending';
  }

  /** Used by the template for number cells: null -> "-". */
  isKnown(value: number | null | undefined): value is number {
    return value !== null && value !== undefined;
  }
}
