// Page tests. The HTTP backend is replaced by HttpTestingController, so we decide
// exactly what "the server" answers. Nothing leaves the test.
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { Dashboard } from '../dashboard.models';
import { DashboardPage } from './dashboard';

const sample: Dashboard = {
  from: '2026-12-01',
  to: '2026-12-20',
  currency: 'INR',
  testAccount: true,
  rows: [
    { campaignId: '101', name: 'Parents Search', status: 'PAUSED', impressions: 0, clicks: 0, cost: 0, signups: 0, payingUsers: 0, costPerPayingUser: null },
    { campaignId: '102', name: 'Hindi Guide', status: 'PAUSED', impressions: 0, clicks: 0, cost: 300, signups: 4, payingUsers: 2, costPerPayingUser: 150 },
  ],
  notFromAds: { signups: 7, payingUsers: 3 },
  totals: { spend: 300, signups: 4, payingUsers: 2, costPerPayingUser: 150 },
  attributionError: null,
};

async function setup() {
  TestBed.configureTestingModule({
    imports: [DashboardPage],
    providers: [provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(DashboardPage);
  const http = TestBed.inject(HttpTestingController);
  const request = http.expectOne((req) => req.url === '/api/dashboard');
  const page = () => fixture.nativeElement as HTMLElement;
  const render = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  return { fixture, http, request, page, render };
}

describe('DashboardPage', () => {
  it('sends the date range from the form', async () => {
    const { request } = await setup();
    expect(request.request.params.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(request.request.params.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('shows an API error on the page instead of numbers', async () => {
    const { request, page, render } = await setup();
    request.flush(
      { error: 'Google Ads request failed: PERMISSION_DENIED (Google request ID: REQ-1)' },
      { status: 502, statusText: 'Bad Gateway' },
    );
    await render();
    const alert = page().querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('PERMISSION_DENIED (Google request ID: REQ-1)');
    expect(page().querySelector('.cards')).toBeNull();
  });

  it('shows cards, rows, the test-account badge, and "-" when there are no paying users', async () => {
    const { request, page, render } = await setup();
    request.flush(sample);
    await render();
    expect(page().querySelector('.badge')?.textContent).toContain('Google Ads test account');
    const cards = Array.from(page().querySelectorAll('.card-value')).map((c) => c.textContent?.trim());
    expect(cards).toEqual(['₹300.00', '4', '2', '₹150.00']);
    const parentsRow = Array.from(page().querySelectorAll('tbody tr')).find((tr) => tr.textContent?.includes('Parents Search'));
    expect(parentsRow?.lastElementChild?.textContent?.trim()).toBe('-');
    expect(page().querySelector('tfoot')?.textContent).toContain('Not from ads');
  });

  it('sorts the table when a column header is clicked', async () => {
    const { request, page, render } = await setup();
    request.flush(sample);
    await render();
    const names = () => Array.from(page().querySelectorAll('tbody tr')).map((tr) => tr.firstElementChild?.textContent?.trim());
    expect(names()[0]).toContain('Hindi Guide'); // default: spend, highest first
    const nameHeader = Array.from(page().querySelectorAll('th button')).find((b) => b.textContent?.includes('Campaign')) as HTMLButtonElement;
    nameHeader.click();
    await render();
    expect(names()[0]).toContain('Hindi Guide'); // A→Z: "Hindi" before "Parents"
    nameHeader.click();
    await render();
    expect(names()[0]).toContain('Parents Search'); // Z→A
  });

  it('shows "-" (not 0) for signups when the database is unavailable', async () => {
    const { request, page, render } = await setup();
    request.flush({
      ...sample,
      rows: sample.rows.map((r) => ({ ...r, signups: null, payingUsers: null, costPerPayingUser: null })),
      notFromAds: null,
      totals: { spend: 300, signups: null, payingUsers: null, costPerPayingUser: null },
      attributionError: 'Signup data unavailable: connection refused',
    });
    await render();
    expect(page().querySelector('.warning')?.textContent).toContain('connection refused');
    const cards = Array.from(page().querySelectorAll('.card-value')).map((c) => c.textContent?.trim());
    expect(cards).toEqual(['₹300.00', '-', '-', '-']);
  });

  it('shows the empty state when the account has no campaigns', async () => {
    const { request, page, render } = await setup();
    request.flush({ ...sample, rows: [], notFromAds: { signups: 0, payingUsers: 0 }, totals: { spend: 0, signups: 0, payingUsers: 0, costPerPayingUser: null } });
    await render();
    expect(page().textContent).toContain('No campaigns in this Google Ads account yet');
  });
});
