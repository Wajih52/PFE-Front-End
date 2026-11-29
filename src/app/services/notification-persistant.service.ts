import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, interval, switchMap, tap, catchError, of } from 'rxjs';
import { NotificationResponse, NotificationCount } from '../core/models/notification.model';
import{variables} from '../core/environement/variables';
import {RealtimeSyncService} from '../core/services/realtime-sync.service';
import {StorageService} from '../core/services/storage.service';

@Injectable({
  providedIn: 'root'
})
export class NotificationPersistantService {
  private http = inject(HttpClient);
  private readonly API_URL = `${variables.apiUrl}/notifications`;
  private realtimeSync = inject(RealtimeSyncService);
  private storage = inject(StorageService);

  // Signals pour state management réactif
  notificationsNonLues = signal<NotificationResponse[]>([]);
  countNonLues = signal<number>(0);
  isLoading = signal<boolean>(false);


  constructor() {
    this.initRealtimeNotifications();
  }

  private initRealtimeNotifications(): void {
    // 1. Chargement initial unique si l'utilisateur est déjà connecté
    if (this.storage.isLoggedIn()) {
      this.refreshCount();
    }

    // 2. Écoute WebSocket
    this.realtimeSync.onModuleUpdate('NOTIFICATION').subscribe((event) => {
      const currentUser = this.storage.getUser();
      if (!this.storage.isLoggedIn() || !currentUser) {
        return;
      }

      // Ne rafraîchir que si la notification est destinée à l'utilisateur connecté
      if (!event.entityId || event.entityId === currentUser.idUtilisateur) {
        this.refreshCount();
        this.getNotificationsNonLues().subscribe(); // Met à jour la liste de la cloche silencieusement
      }
    });
  }

  /**
   * Récupérer toutes les notifications
   */
  getNotifications(): Observable<NotificationResponse[]> {
    return this.http.get<NotificationResponse[]>(this.API_URL);
  }

  /**
   * Récupérer les notifications non lues
   */
  getNotificationsNonLues(): Observable<NotificationResponse[]> {
    return this.http.get<NotificationResponse[]>(`${this.API_URL}/non-lues`).pipe(
      tap(notifications => this.notificationsNonLues.set(notifications))
    );
  }

  /**
   * Compter les notifications non lues
   */
  getCount(): Observable<NotificationCount> {
    return this.http.get<NotificationCount>(`${this.API_URL}/count`).pipe(
      tap(result => this.countNonLues.set(result.count))
    );
  }

  /**
   * Marquer une notification comme lue
   */
  marquerCommeLue(id: number): Observable<NotificationResponse> {
    return this.http.put<NotificationResponse>(`${this.API_URL}/${id}/lire`, {}).pipe(
      tap(() => this.refreshCount())
    );
  }

  /**
   * Marquer toutes les notifications comme lues
   */
  marquerToutesCommeLues(): Observable<any> {
    return this.http.put(`${this.API_URL}/lire-toutes`, {}).pipe(
      tap(() => {
        this.countNonLues.set(0);
        this.refreshNotifications();
      })
    );
  }

  /**
   * Supprimer une notification
   */
  supprimerNotification(id: number): Observable<void> {
    return this.http.delete<void>(`${this.API_URL}/${id}`).pipe(
      tap(() => this.refreshNotifications())
    );
  }

  /**
   * Rafraîchir le compteur
   */
  refreshCount(): void {
    this.getCount().subscribe();
  }

  /**
   * Rafraîchir les notifications
   */
  refreshNotifications(): void {
    this.isLoading.set(true);
    this.getNotificationsNonLues().subscribe({
      next: () => this.isLoading.set(false),
      error: () => this.isLoading.set(false)
    });
  }

  reset(): void {
    this.notificationsNonLues.set([]);
    this.countNonLues.set(0);
    this.isLoading.set(false);
  }
}
