import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NotificationPersistantService } from '../../services/notification-persistant.service';
import { AuthService } from '../../core/services/auth.service';
import { NotificationResponse, getNotificationIcon } from '../../core/models/notification.model';

type NotificationTheme = 'admin' | 'employe' | 'client';

@Component({
  selector: 'app-notification-panel',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './notification-panel.component.html',
  styleUrls: ['./notification-panel.component.scss']
})
export class NotificationPanelComponent implements OnInit {
  private notificationService = inject(NotificationPersistantService);
  private authService = inject(AuthService);
  private destroyRef = inject(DestroyRef);
  private router = inject(Router);

  isOpen = signal<boolean>(false);
  isMarkingAll = signal<boolean>(false);
  userRoles = signal<string[]>([]);

  notifications = computed(() => this.notificationService.notificationsNonLues());
  count = computed(() => this.notificationService.countNonLues());
  isLoading = computed(() => this.notificationService.isLoading());

  theme = computed<NotificationTheme>(() => {
    const roles = this.userRoles();
    if (roles.includes('ADMIN') || roles.includes('MANAGER')) {
      return 'admin';
    }
    if (roles.includes('EMPLOYE')) {
      return 'employe';
    }
    return 'client';
  });

  themeClass = computed(() => `theme-${this.theme()}`);

  ngOnInit(): void {
    this.loadNotifications();
    this.loadUserTheme();
  }

  private loadUserTheme(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => {
        this.userRoles.set(this.normalizeRoles(user?.roles));
      });
  }

  private normalizeRoles(roles: any[] | null | undefined): string[] {
    const normalized = (roles ?? [])
      .map((r: any) => String(r?.nom ?? r ?? '').trim().toUpperCase().replace(/^ROLE_/, ''))
      .filter(Boolean);
    return Array.from(new Set(normalized));
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.isOpen()) {
      this.closePanel();
    }
  }

  togglePanel(): void {
    this.isOpen.update((value) => !value);
    if (this.isOpen()) {
      this.loadNotifications();
    }
  }

  loadNotifications(): void {
    this.notificationService.refreshNotifications();
  }

  onNotificationClick(notification: NotificationResponse): void {
    this.notificationService.marquerCommeLue(notification.idNotification).subscribe(() => {
      if (notification.urlAction) {
        this.router.navigateByUrl(notification.urlAction);
        this.isOpen.set(false);
      }
    });
  }

  marquerToutesCommeLues(): void {
    if (this.isMarkingAll() || this.count() === 0) return;

    this.isMarkingAll.set(true);
    this.notificationService.marquerToutesCommeLues().subscribe({
      next: () => this.isMarkingAll.set(false),
      error: () => this.isMarkingAll.set(false)
    });
  }

  supprimerNotification(event: Event, id: number): void {
    event.stopPropagation();
    this.notificationService.supprimerNotification(id).subscribe();
  }

  closePanel(): void {
    this.isOpen.set(false);
  }

  getTempsRelatif(dateString: string): string {
    const date = new Date(dateString);
    const maintenant = new Date();
    const diffMs = maintenant.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'À l\'instant';
    if (diffMins < 60) return `Il y a ${diffMins} min`;
    if (diffHours < 24) return `Il y a ${diffHours}h`;
    if (diffDays < 7) return `Il y a ${diffDays}j`;

    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short'
    });
  }

  getIcon(type: string): string {
    return getNotificationIcon(type);
  }

  getNotificationClass(type: string): string {
    const typeMap: Record<string, string> = {
      PAIEMENT_RECU: 'notif-success',
      PAIEMENT_VALIDE: 'notif-success',
      NOUVEAU_PAIEMENT: 'notif-success',
      DEVIS_VALIDE: 'notif-success',
      RESERVATION_CONFIRMEE: 'notif-success',
      CONGE_ACCEPTE: 'notif-success',
      STOCK_CRITIQUE: 'notif-danger',
      RETOUR_EN_RETARD: 'notif-danger',
      CONGE_REFUSE: 'notif-danger',
      PAIEMENT_REFUSE: 'notif-danger',
      RESERVATION_ANNULEE: 'notif-danger',
      NOUVELLE_RECLAMATION: 'notif-warning',
      SYSTEME_ALERTE: 'notif-warning',
      LIVRAISON_PREVUE: 'notif-info',
      LIVRAISON_A_EFFECTUER: 'notif-info',
      SYSTEME_INFO: 'notif-info',
      NOUVELLE_DEMANDE_CONGE: 'notif-info',
      NOUVELLE_RESERVATION: 'notif-primary',
      NOUVEAU_DEVIS: 'notif-primary'
    };
    return typeMap[type] || 'notif-default';
  }
}
