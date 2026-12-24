import {Component, DestroyRef, inject, OnDestroy, OnInit} from '@angular/core';
import {ActivatedRouteSnapshot, NavigationEnd, Router, RouterOutlet} from '@angular/router';
import {TokenMonitorService} from './core/services/token-monitor.service';
import {StorageService} from './core/services/storage.service';
import {ConfirmationModalComponent} from './shared/confirmation-modal/confirmation-modal.component';
import {NotificationWrapperComponent} from './shared/notification-wrapper/notification-wrapper.component';
import {NavbarComponent} from './shared/navbar/navbar.component';
import { ChatbotWidgetComponent } from './features/pages/chatbot/components/chatbot-widget/chatbot-widget.component';
import {NgIf} from '@angular/common';
import {RealtimeSyncService} from './core/services/realtime-sync.service';
import {filter} from 'rxjs';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet,
    ConfirmationModalComponent,
    NotificationWrapperComponent,
    NavbarComponent,
    ChatbotWidgetComponent,
    NgIf],
  templateUrl: './app.component.html',
  standalone: true,
  styleUrl: './app.component.scss'
})
export class AppComponent implements OnInit,OnDestroy{

  title = 'elegant-hive';

  private tokenMonitor = inject(TokenMonitorService);
  private storage = inject(StorageService);
  private router = inject(Router);
  private realtimeSync = inject(RealtimeSyncService);
  private destroyRef = inject(DestroyRef);

  // Masqué par défaut jusqu'au premier NavigationEnd pour éviter un flash visuel
  // et un appel API inutile du chatbot sur /landing
  private hideLayout = true;

  ngOnInit(): void {
    this.realtimeSync.connect();

    if (this.router.navigated) {
      this.updateLayoutVisibility();
    }

    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => this.updateLayoutVisibility());
  }

  ngOnDestroy(): void {
    // Arrêter la surveillance quand l'application se ferme
    this.tokenMonitor.stopMonitoring();
    this.realtimeSync.disconnect();
  }

  // Vérifie si on doit afficher la navbar
 /* showNavbar(): boolean {
    const currentUrl = this.router.url.split('?')[0]; // Ignore les queryParams
    return !this.hiddenNavbarRoutes.includes(currentUrl);
  }*/

  showNavbar(): boolean {
    return !this.hideLayout;
  }

  showChatbot(): boolean {
    return this.storage.isLoggedIn() && this.storage.isClient() && this.showNavbar();
  }

  private updateLayoutVisibility(): void {
    let route: ActivatedRouteSnapshot | null = this.router.routerState.snapshot.root;
    let shouldHide = false;

    while (route) {
      if (route.data?.['hideLayout'] === true) {
        shouldHide = true;
        break;
      }
      route = route.firstChild;
    }

    this.hideLayout = shouldHide;
  }
}
