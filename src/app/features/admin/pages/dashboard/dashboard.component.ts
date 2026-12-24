import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, of } from 'rxjs';

import { StorageService } from '../../../../core/services/storage.service';
import { AuthService } from '../../../../core/services/auth.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { NotificationService } from '../../../../services/notification.service';
import { ReservationService } from '../../../../services/reservation.service';
import { PaiementService } from '../../../../services/paiement.service';
import { CongeService } from '../../../../services/conge.service';
import { ReclamationService } from '../../../../services/reclamation.service';
import { AvisService } from '../../../../services/avis.service';
import { variables } from '../../../../core/environement/variables';
import { StatutDemandeConge } from '../../../../core/models/conge.model';
import { StatutAvis } from '../../../../core/models/avis.model';
import {PaiementResponseDto} from '../../../../core/models/paiement.model';
import {ReservationResponseDto} from '../../../../core/models/reservation.model';
import {ReclamationResponse} from '../../../../core/models/reclamation.model';

interface QuickActionItem {
  label: string;
  description: string;
  count: number;
  icon: string;
  route: string;
  severity: 'warning' | 'info' | 'danger' | 'gold';
}

interface QuickModuleLink {
  label: string;
  icon: string;
  route: string;
}

interface ModuleGroup {
  title: string;
  icon: string;
  links: QuickModuleLink[];
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss'
})
export class DashboardComponent implements OnInit {
  private storage = inject(StorageService);
  private authService = inject(AuthService);
  private router = inject(Router);
  private confirmationService = inject(ConfirmationService);
  private realtimeSync = inject(RealtimeSyncService);
  private notificationService = inject(NotificationService);

  private reservationService = inject(ReservationService);
  private paiementService = inject(PaiementService);
  private congeService = inject(CongeService);
  private reclamationService = inject(ReclamationService);
  private avisService = inject(AvisService);
  private destroyRef = inject(DestroyRef);

  // Informations utilisateur connecté
  userName = signal<string>('Administrateur');
  userEmail = signal<string>('');
  userCode = signal<string>('');
  userRoles = signal<string[]>([]);
  userImage = signal<string>('');
  userPhone = signal<string>('');

  // États UI
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  isLoggingOut = signal<boolean>(false);
  lastUpdated = signal<Date>(new Date());

  // Compteurs KPIs
  totalReservations = signal<number>(0);
  reservationsConfirmees = signal<number>(0);
  devisEnAttente = signal<number>(0);
  paiementsEnAttente = signal<number>(0);
  chiffreAffairesEncaisse = signal<number>(0);
  congesEnAttente = signal<number>(0);
  reclamationsActives = signal<number>(0);
  avisEnAttente = signal<number>(0);

  // Initiales pour avatar par défaut
  userInitials = computed(() => {
    const parts = this.userName().trim().split(' ');
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return this.userName().slice(0, 2).toUpperCase() || 'AD';
  });

  // Total des tâches en attente de traitement
  totalActionsRequises = computed(() =>
    this.devisEnAttente() +
    this.paiementsEnAttente() +
    this.congesEnAttente() +
    this.reclamationsActives() +
    this.avisEnAttente()
  );

  // Liste dynamique des actions prioritaires
  actionsPrioritaires = computed<QuickActionItem[]>(() => [
    {
      label: 'Devis clients à valider',
      description: 'Demandes de réservation en attente de réponse ou remise',
      count: this.devisEnAttente(),
      icon: 'request_quote',
      route: '/admin/devis-validation',
      severity: 'gold'
    },
    {
      label: 'Paiements en attente',
      description: 'Transactions à vérifier et confirmer',
      count: this.paiementsEnAttente(),
      icon: 'payments',
      route: '/admin/paiements',
      severity: 'warning'
    },
    {
      label: 'Demandes de congés',
      description: 'Demandes employés en attente d’approbation',
      count: this.congesEnAttente(),
      icon: 'beach_access',
      route: '/admin/conges',
      severity: 'info'
    },
    {
      label: 'Réclamations ouvertes',
      description: 'Dossiers clients nécessitant un suivi',
      count: this.reclamationsActives(),
      icon: 'report_problem',
      route: '/admin/reclamations',
      severity: 'danger'
    },
    {
      label: 'Avis clients à modérer',
      description: 'Évaluations en attente de publication',
      count: this.avisEnAttente(),
      icon: 'rate_review',
      route: '/admin/avis/moderation',
      severity: 'info'
    }
  ]);

  // Raccourcis organisés par pôles métiers
  readonly moduleGroups: ModuleGroup[] = [
    {
      title: 'Réservations & Finances',
      icon: 'event_note',
      links: [
        { label: 'Toutes les réservations', icon: 'event_available', route: '/admin/reservations' },
        { label: 'Validation des devis', icon: 'check_circle', route: '/admin/devis-validation' },
        { label: 'Gestion des paiements', icon: 'payment', route: '/admin/paiements' },
        { label: 'Toutes les factures', icon: 'receipt_long', route: '/admin/factures' }
      ]
    },
    {
      title: 'Catalogue & Logistique',
      icon: 'local_shipping',
      links: [
        { label: 'Catalogue produits', icon: 'package_2', route: '/admin/produits' },
        { label: 'Instances & Stock', icon: 'shoppingmode', route: '/admin/instances' },
        { label: 'Gestion des livraisons', icon: 'local_shipping', route: '/admin/livraisons' },
        { label: 'Calendrier global', icon: 'calendar_month', route: '/admin/calendrier' }
      ]
    },
    {
      title: 'Équipe & Ressources Humaines',
      icon: 'groups',
      links: [
        { label: 'Utilisateurs', icon: 'people', route: '/admin/users' },
        { label: 'Rôles & Permissions', icon: 'badge', route: '/admin/roles' },
        { label: 'Pointages du jour', icon: 'location_on', route: '/admin/pointages' },
        { label: 'Congés & Soldes', icon: 'beach_access', route: '/admin/conges' }
      ]
    },
    {
      title: 'Qualité & Pilotage',
      icon: 'insights',
      links: [
        { label: 'Dashboard Analytique', icon: 'bar_chart', route: '/admin/statistiques' },
        { label: 'Réclamations clients', icon: 'breaking_news', route: '/admin/reclamations' },
        { label: 'Modération des avis', icon: 'gavel', route: '/admin/avis/moderation' },
        { label: 'Mon profil', icon: 'account_circle', route: '/profile' }
      ]
    }
  ];

  ngOnInit(): void {
    this.loadUserData();
    this.chargerIndicateurs(false);

    // Synchronisation temps réel silencieuse
    this.realtimeSync
      .onModuleUpdate(['RESERVATION', 'DEVIS', 'PAIEMENT', 'RECLAMATION', 'AVIS'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.chargerIndicateurs(true);
      });
  }

  private loadUserData(): void {
    const user = this.storage.getUser();
    if (!user) return;

    this.userName.set(`${user.prenom || ''} ${user.nom || ''}`.trim() || 'Administrateur');
    this.userEmail.set(user.email || '');
    this.userCode.set(user.codeUtilisateur || '');
    this.userRoles.set(user.roles || []);
    this.userPhone.set((user as any).telephone || '');

    if (user.image) {
      const img = user.image.startsWith('http')
        ? user.image
        : `${variables.apiImg}${user.image.startsWith('/') ? '' : '/'}${user.image}`;
      this.userImage.set(img);
    }
  }

  chargerIndicateurs(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    } else {
      this.isRefreshing.set(true);
    }

    forkJoin({
      reservations: this.reservationService.getAllReservations().pipe(catchError(() => of([]))),
      devis: this.reservationService.getAllDevisEnAttente().pipe(catchError(() => of([]))),
      paiements: this.paiementService.getAllPaiements().pipe(catchError(() => of([]))),
      conges: this.congeService.getToutesLesDemandes().pipe(catchError(() => of([]))),
      reclamations: this.reclamationService.getAllReclamations().pipe(catchError(() => of([]))),
      avis: this.avisService.getAllAvis().pipe(catchError(() => of([])))
    }).subscribe({
      next: ({ reservations, devis, paiements, conges, reclamations, avis }) => {
        // Réservations
        this.totalReservations.set(reservations.length);
        this.reservationsConfirmees.set(
          reservations.filter((r: ReservationResponseDto) => r.statutReservation === 'CONFIRME').length
        );

        // Devis en attente
        this.devisEnAttente.set(devis.length);

        // Paiements
        const enAttentePaiement = paiements.filter(
          (p: PaiementResponseDto) => p.statutPaiement  === 'EN_ATTENTE'
        );
        const validesPaiement = paiements.filter(
          (p: PaiementResponseDto) => p.statutPaiement  === 'VALIDE'
        );
        this.paiementsEnAttente.set(enAttentePaiement.length);
        this.chiffreAffairesEncaisse.set(
          validesPaiement.reduce((acc: number, p: PaiementResponseDto) => acc + (Number(p.montantPaiement) || 0), 0)
        );

        // Congés en attente
        this.congesEnAttente.set(
          conges.filter(c => c.statut === StatutDemandeConge.EN_ATTENTE).length
        );

        // Réclamations actives
        this.reclamationsActives.set(
          reclamations.filter((r: ReclamationResponse) => {
            const st = r.statutReclamation;
            return st !== 'RESOLU' && st !== 'REJETE' && st !== 'FERME';
          }).length
        );

        // Avis en attente
        this.avisEnAttente.set(
          avis.filter(a => a.statut === StatutAvis.EN_ATTENTE).length
        );

        this.lastUpdated.set(new Date());
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      },
      error: () => {
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  async logout(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Déconnexion',
      message: 'Voulez-vous vraiment vous déconnecter de votre session administrateur ?',
      confirmText: 'Se déconnecter',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.isLoggingOut.set(true);
    this.authService.logout().subscribe({
      next: () => {
        this.isLoggingOut.set(false);
        this.notificationService.success('Déconnexion réussie.');
        this.router.navigate(['/auth/login']);
      },
      error: () => {
        this.isLoggingOut.set(false);
        this.storage.clear();
        this.router.navigate(['/auth/login']);
      }
    });
  }
}
