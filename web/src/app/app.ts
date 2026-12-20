import { Component } from '@angular/core';
import { DashboardPage } from './dashboard/dashboard';

// Root component: the app has one page.
@Component({
  selector: 'app-root',
  imports: [DashboardPage],
  template: '<main><app-dashboard /></main>',
})
export class App {}
