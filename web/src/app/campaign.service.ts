// Talks to our Express API. Components never call HttpClient directly:
// they ask this service, which Angular hands them through dependency injection.
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, throwError } from 'rxjs';
import type { Dashboard } from './dashboard.models';

@Injectable({ providedIn: 'root' }) // one shared instance for the whole app
export class CampaignService {
  private readonly http = inject(HttpClient);

  /** Ad spend + signups + paying users per campaign for a date range (YYYY-MM-DD). */
  getDashboard(from: string, to: string): Observable<Dashboard> {
    const params = new HttpParams().set('from', from).set('to', to);
    return this.http
      .get<Dashboard>('/api/dashboard', { params })
      .pipe(catchError((err: HttpErrorResponse) => throwError(() => new Error(errorMessage(err)))));
  }
}

/** Turn an HTTP failure into one sentence for the page. Uses the server's message when there is one. */
export function errorMessage(err: HttpErrorResponse): string {
  const serverMessage = (err.error as { error?: unknown } | null)?.error;
  if (typeof serverMessage === 'string') return serverMessage;
  if (err.status === 0) return 'Cannot reach the API server. Is it running on port 4000?';
  return `Request failed (HTTP ${err.status})`;
}
