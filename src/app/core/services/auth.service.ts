// src/app/core/services/auth.service.ts

import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import {Observable, BehaviorSubject, tap, switchMap} from 'rxjs';
import {
  UserRegistration,
  PasswordResetRequest,
  PasswordReset,
  UserResponse
} from '../models';
import { StorageService } from './storage.service';
import { TokenMonitorService } from './token-monitor.service';
import{variables} from '../environement/variables';
import {NotificationPersistantService} from '../../services/notification-persistant.service';

/**
 * Service d'authentification
 * Gère toutes les opérations liées à l'authentification
 */
@Injectable({
  providedIn: 'root'
})
export class AuthService {

  private http = inject(HttpClient);
  private storage = inject(StorageService);
  private tokenMonitor = inject(TokenMonitorService);

  private readonly API_URL = `${variables.apiUrl}`;
  private readonly AUTH_URL = `${variables.apiUrl}/auth`;
  private readonly INSCRIPTION_URL = `${variables.apiUrl}/inscriptions`;

  private isAuthenticatedSubject = new BehaviorSubject<boolean>(this.storage.isLoggedIn());
  public isAuthenticated$ = this.isAuthenticatedSubject.asObservable();

  // BehaviorSubject pour l'utilisateur actuel
  private currentUserSubject = new BehaviorSubject<any>(this.storage.getUser());
  public currentUser$ = this.currentUserSubject.asObservable();

  private notificationPersist = inject(NotificationPersistantService);


  // ==================== INSCRIPTION ====================

  /**
   * Inscription d'un nouvel utilisateur
   * POST /inscriptions/inscrire
   */
  register(data: UserRegistration): Observable<any> {
    return this.http.post(`${this.INSCRIPTION_URL}/inscrire`, data);
  }

  /**
   * Activation du compte après inscription
   * GET /inscriptions/activation?token=xxx
   */
  activateAccount(token: string): Observable<any> {
    return this.http.get(`${this.INSCRIPTION_URL}/activation`, {
      params: { token }
    });
  }

  // ==================== CONNEXION ====================

  /**
   * Connexion d'un utilisateur
   * POST /auth/login
   *
   *  Cette méthode retourne un Observable qui ne se termine
   * que lorsque l'utilisateur est complètement chargé.
   * Ne redirigez qu'après que cet Observable soit complete !
   */
  login(credentials: any): Observable<UserResponse> {
    return this.http.post<{token: string}>(`${this.AUTH_URL}/login`, credentials).pipe(
      switchMap((response) => {
        console.log('Réponse backend login:', response);

        // Stocker le token
        this.storage.saveToken(response.token);

        //  Émettre seulement isAuthenticated (pas currentUser encore)
        this.isAuthenticatedSubject.next(true);

        // Charger le profil utilisateur
        return this.loadCurrentUser().pipe(
          tap((user)=>{
            //  APRÈS avoir chargé l'utilisateur, émettre le currentUser
            this.currentUserSubject.next(user);
            console.log(' CurrentUser émis:', user);
          })
        );
      })
    );
  }

  // ==================== DÉCONNEXION ====================

  /**
   * Déconnexion de l'utilisateur
   * POST /auth/logout avec le token dans le header
   */
  logout(): Observable<any> {
    // Appeler le backend pour blacklister le token
    return this.http.post(`${this.AUTH_URL}/logout`, {})
      .pipe(
        tap(() => {
          //  Arrêter la surveillance
          this.tokenMonitor.stopMonitoring();

          // Supprimer les données locales
          this.storage.clear();

          // Mettre à jour l'état de connexion
          this.isAuthenticatedSubject.next(false);
          this.currentUserSubject.next(null);

          this.notificationPersist.reset(); // Vide le compteur et la liste des notifications
        })
      );
  }

  // ==================== RÉCUPÉRATION UTILISATEUR ====================

  /**
   * Récupérer les informations de l'utilisateur connecté
   * GET /utilisateurs/me
   */
  loadCurrentUser(): Observable<UserResponse> {
    return this.http.get<UserResponse>(`${this.API_URL}/utilisateurs/me`)
      .pipe(
        tap(user => {
          // Sauvegarder les infos utilisateur
          this.storage.saveUser(user);
          this.notificationPersist.refreshCount(); // Initialise immédiatement le badge après connexion
          console.log(' Utilisateur sauvegardé dans le storage');
        })
      );
  }

  /**
   * Obtenir l'utilisateur connecté depuis le storage
   */
  getCurrentUser(): UserResponse | null {
    return this.storage.getUser();
  }

  // ==================== RÉINITIALISATION MOT DE PASSE ====================

  /**
   * Demander la réinitialisation du mot de passe
   * POST /auth/forgot-password
   */
  requestPasswordReset(data: PasswordResetRequest): Observable<any> {
    return this.http.post(`${this.AUTH_URL}/forgot-password`, data);
  }

  /**
   * Réinitialiser le mot de passe avec le token
   * POST /auth/reset-password
   */
  resetPassword(data: PasswordReset): Observable<any> {
    return this.http.post(`${this.AUTH_URL}/reset-password`, data);
  }

  verifyPasswordResetToken(token: string): Observable<any> {
    return this.http.get(`${this.AUTH_URL}/verifier-token-reset`, { params: { token } });
  }

  /**
   * Renvoyer l'email d'activation
   * POST /inscriptions/resend-activation
   */
  resendActivationEmail(email: string): Observable<any> {
    return this.http.post(`${this.INSCRIPTION_URL}/resend-activation`, null, {
      params: { email }
    });
  }

  // ==================== VÉRIFICATIONS ====================

  /**
   * Vérifier si l'utilisateur est connecté (avec token valide)
   */
  isLoggedIn(): boolean {
    return this.storage.isLoggedIn();
  }

}
