import {inject, Injectable, PLATFORM_ID, signal} from '@angular/core';
import {filter, Observable, Subject} from 'rxjs';
import {SyncEvent, SyncModule} from '../models/SyncEvent.model';
import {isPlatformBrowser} from '@angular/common';
import {variables} from '../environement/variables';
import {Client, IMessage} from '@stomp/stompjs';

@Injectable({
  providedIn: 'root'
})
export class RealtimeSyncService {
  private platformId = inject(PLATFORM_ID);
  private stompClient: Client | null = null;
  private eventsSubject = new Subject<SyncEvent>();

  // Signal optionnel pour afficher un voyant "Connecté en temps réel" dans l'interface
  isConnected = signal<boolean>(false);

  /**
   * Ouvre la connexion WebSocket (uniquement côté navigateur)
   */
  connect(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    if (this.stompClient?.active) {
      return; // Déjà connecté
    }

    this.stompClient = new Client({
      brokerURL: variables.wsUrl,
      reconnectDelay: 5000, // Reconnexion automatique toutes les 5s en cas de coupure
      heartbeatIncoming: 10000,
      heartbeatOutgoing: 10000,

      onConnect: () => {
        this.isConnected.set(true);
        console.log('[WebSocket] Connecté au serveur Spring Boot');

        this.stompClient?.subscribe('/topic/updates', (message: IMessage) => {
          if (message.body) {
            try {
              const event: SyncEvent = JSON.parse(message.body);
              this.eventsSubject.next(event);
            } catch (err) {
              console.error('[WebSocket] Erreur de parsing JSON :', err);
            }
          }
        });
      },

      onDisconnect: () => {
        this.isConnected.set(false);
        console.log('[WebSocket] Déconnecté');
      },

      onStompError: (frame) => {
        console.error('[WebSocket] Erreur STOMP :', frame.headers['message']);
      }
    });

    this.stompClient.activate();
  }

  /**
   * Ferme proprement la connexion
   */
  disconnect(): void {
    if (this.stompClient?.active) {
      this.stompClient.deactivate();
      this.isConnected.set(false);
    }
  }

  /**
   * Permet à un composant d'écouter un ou plusieurs modules spécifiques
   */
  onModuleUpdate(modules: SyncModule | SyncModule[]): Observable<SyncEvent> {
    const targetModules = Array.isArray(modules) ? modules : [modules];
    return this.eventsSubject.asObservable().pipe(
      filter((event) => targetModules.includes(event.module))
    );
  }
}
