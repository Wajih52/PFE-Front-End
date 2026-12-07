import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import {Router, RouterLink} from '@angular/router';
import { NotificationPersistantService } from '../../services/notification-persistant.service';
import {getNotificationIcon, NotificationResponse} from '../../core/models/notification.model';

@Component({
  selector: 'app-notification-panel',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './notification-panel.component.html',
  styleUrls: ['./notification-panel.component.scss']
})
export class NotificationPanelComponent implements OnInit {
  private notificationService = inject(NotificationPersistantService);
  private router = inject(Router);

  // State
  isOpen = signal<boolean>(false);
  notifications = computed(() => this.notificationService.notificationsNonLues());
  count = computed(() => this.notificationService.countNonLues());
  isLoading = computed(() => this.notificationService.isLoading());

  ngOnInit(): void {
    this.loadNotifications();
  }

  /**
   * Toggle du panneau
   */
  togglePanel(): void {
    this.isOpen.update(value => !value);
    if (this.isOpen()) {
      this.loadNotifications();
    }
  }

  /**
   * Charger les notifications
   */
  loadNotifications(): void {
    this.notificationService.refreshNotifications();
  }

  /**
   * Cliquer sur une notification
   */
  onNotificationClick(notification: NotificationResponse): void {
    // Marquer comme lue
    this.notificationService.marquerCommeLue(notification.idNotification).subscribe(() => {
      // Navigation si URL d'action existe
      if (notification.urlAction) {
        this.router.navigateByUrl(notification.urlAction);
        this.isOpen.set(false);
      }
    });
  }

  /**
   * Marquer toutes comme lues
   */
  marquerToutesCommeLues(): void {
    this.notificationService.marquerToutesCommeLues().subscribe();
  }

  /**
   * Supprimer une notification
   */
  supprimerNotification(event: Event, id: number): void {
    event.stopPropagation();
    this.notificationService.supprimerNotification(id).subscribe();
  }

  /**
   * Fermer le panneau en cliquant à l'extérieur
   */
  closePanel(): void {
    this.isOpen.set(false);
  }

  /**
   * Formater la date relative
   */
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
