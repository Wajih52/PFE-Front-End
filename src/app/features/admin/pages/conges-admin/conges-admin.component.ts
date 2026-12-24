import {
  Component,
  HostListener,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { CongeService } from '../../../../services/conge.service';
import { UtilisateurService } from '../../../../services/utilisateur.service';
import { NotificationService } from '../../../../services/notification.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import {
  DemandeCongeResponse,
  StatutDemandeConge,
  StatutDemandeCongeLabels
} from '../../../../core/models/conge.model';
import { UserResponse } from '../../../../core/models';

@Component({
  selector: 'app-conges-admin',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  templateUrl: './conges-admin.component.html',
  styleUrl: './conges-admin.component.scss'
})
export class CongesAdminComponent implements OnInit {
  private congeService = inject(CongeService);
  private utilisateurService = inject(UtilisateurService);
  private notificationService = inject(NotificationService);
  private confirmationService = inject(ConfirmationService);

  // Données principales
  demandes = signal<DemandeCongeResponse[]>([]);
  employes = signal<UserResponse[]>([]);

  // États UI
  isLoading = signal<boolean>(false);
  isRefreshing = signal<boolean>(false);
  isSavingSolde = signal<boolean>(false);

  // Navigation et Filtres
  activeTab = signal<'demandes' | 'soldes'>('demandes');
  filtreStatut = signal<StatutDemandeConge | 'TOUTES'>('TOUTES');
  rechercheTexte = signal<string>('');
  rechercheEmploye = signal<string>('');
  filtreEtatEmploye = signal<'TOUS' | 'EnTravail' | 'EnConge'>('TOUS');

  // Pagination des demandes
  currentPage = signal<number>(1);
  readonly itemsPerPage = 10;

  // Modale de modification du solde
  showSoldeModal = signal<boolean>(false);
  selectedEmploye = signal<UserResponse | null>(null);
  nouveauSolde = signal<number>(30);

  readonly StatutDemandeConge = StatutDemandeConge;
  readonly statutLabels = StatutDemandeCongeLabels;

  // ==========================================
  // KPI
  // ==========================================
  stats = computed(() => {
    const all = this.demandes();
    return {
      total: all.length,
      enAttente: all.filter((d) => d.statut === StatutDemandeConge.EN_ATTENTE).length,
      acceptees: all.filter((d) => d.statut === StatutDemandeConge.ACCEPTEE).length,
      refusees: all.filter((d) => d.statut === StatutDemandeConge.REFUSEE).length
    };
  });

  // ==========================================
  // DEMANDES FILTRÉES & PAGINÉES
  // ==========================================
  demandesFiltrees = computed(() => {
    let list = [...this.demandes()];

    if (this.filtreStatut() !== 'TOUTES') {
      list = list.filter((d) => d.statut === this.filtreStatut());
    }

    const search = this.rechercheTexte().toLowerCase().trim();
    if (search) {
      list = list.filter(
        (d) =>
          d.nomCompletEmploye.toLowerCase().includes(search) ||
          (d.posteEmploye || '').toLowerCase().includes(search) ||
          d.motif.toLowerCase().includes(search)
      );
    }

    // Priorité d'affichage aux demandes EN_ATTENTE puis tri par date décroissante
    list.sort((a, b) => {
      if (a.statut === StatutDemandeConge.EN_ATTENTE && b.statut !== StatutDemandeConge.EN_ATTENTE) {
        return -1;
      }
      if (a.statut !== StatutDemandeConge.EN_ATTENTE && b.statut === StatutDemandeConge.EN_ATTENTE) {
        return 1;
      }
      return b.dateDebut.localeCompare(a.dateDebut);
    });

    return list;
  });

  totalPages = computed(() =>
    Math.max(1, Math.ceil(this.demandesFiltrees().length / this.itemsPerPage))
  );

  demandesPaginees = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    const start = (page - 1) * this.itemsPerPage;
    return this.demandesFiltrees().slice(start, start + this.itemsPerPage);
  });

  // ==========================================
  // EMPLOYÉS FILTRÉS
  // ==========================================
  employesFiltres = computed(() => {
    let list = [...this.employes()];

    const etat = this.filtreEtatEmploye();
    if (etat !== 'TOUS') {
      list = list.filter((e) => (e.statutEmploye || 'EnTravail') === etat);
    }

    const query = this.rechercheEmploye().toLowerCase().trim();
    if (query) {
      list = list.filter(
        (e) =>
          `${e.prenom} ${e.nom}`.toLowerCase().includes(query) ||
          `${e.nom} ${e.prenom}`.toLowerCase().includes(query) ||
          (e.pseudo || '').toLowerCase().includes(query) ||
          (e.poste || '').toLowerCase().includes(query)
      );
    }

    return list;
  });

  ngOnInit(): void {
    this.chargerDemandes();
    this.chargerEmployes();
  }

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (this.showSoldeModal()) {
      this.fermerModalSolde();
    }
  }

  // ==========================================
  // CHARGEMENT DES DONNÉES
  // ==========================================
  chargerDemandes(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.congeService.getToutesLesDemandes().subscribe({
      next: (data) => {
        this.demandes.set(data || []);
        this.currentPage.set(1);
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      },
      error: () => {
        this.notificationService.error('Erreur lors du chargement des demandes de congés');
        this.isLoading.set(false);
        this.isRefreshing.set(false);
      }
    });
  }

  chargerEmployes(): void {
    this.utilisateurService.getAllUtilisateurs().subscribe({
      next: (users) => {
        this.employes.set(
          (users || []).filter(
            (u) =>
              u.etatCompte === 'ACTIVE' &&
              u.roles.some((r) => r === 'EMPLOYE' || r === 'MANAGER' || r === 'ADMIN')
          )
        );
      },
      error: (err) => console.error('Erreur chargement employés:', err)
    });
  }

  rafraichirTout(): void {
    this.isRefreshing.set(true);
    this.chargerDemandes(true);
    this.chargerEmployes();
  }

  // ==========================================
  // FILTRES & NAVIGATION
  // ==========================================
  filtrerParKpi(statut: StatutDemandeConge | 'TOUTES'): void {
    this.activeTab.set('demandes');
    this.filtreStatut.set(this.filtreStatut() === statut ? 'TOUTES' : statut);
    this.currentPage.set(1);
  }

  reinitialiserFiltresDemandes(): void {
    this.filtreStatut.set('TOUTES');
    this.rechercheTexte.set('');
    this.currentPage.set(1);
  }

  // ==========================================
  // TRAITEMENT DES DEMANDES (ACCEPTER / REFUSER)
  // ==========================================
  async traiterDemande(demande: DemandeCongeResponse, accepter: boolean): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: accepter ? 'Accepter la demande de congé' : 'Refuser la demande de congé',
      message: accepter
        ? `Confirmez-vous l'acceptation du congé de <strong>${demande.nomCompletEmploye}</strong> du <strong>${this.formatDateFr(demande.dateDebut)}</strong> au <strong>${this.formatDateFr(demande.dateFin)}</strong> (${demande.nombreJoursOuvrables} jour(s) ouvrable(s)) ?<br><small>Son solde sera automatiquement déduit et ses pointages pré-remplis.</small>`
        : `Voulez-vous vraiment refuser la demande de congé de <strong>${demande.nomCompletEmploye}</strong> (${this.formatDateFr(demande.dateDebut)} au ${this.formatDateFr(demande.dateFin)}) ?`,
      confirmText: accepter ? 'Oui, accepter' : 'Oui, refuser',
      cancelText: 'Annuler',
      type: accepter ? 'info' : 'danger'
    });

    if (!confirmed) return;

    this.isLoading.set(true);
    this.congeService.traiterDemande(demande.idDemande, accepter).subscribe({
      next: () => {
        this.notificationService.success(
          accepter
            ? 'Demande acceptée, solde mis à jour et pointages générés !'
            : 'Demande de congé refusée.'
        );
        this.chargerDemandes();
        this.chargerEmployes();
      },
      error: (err) => {
        this.notificationService.error(
          err.error?.message || 'Erreur lors du traitement de la demande'
        );
        this.isLoading.set(false);
      }
    });
  }

  // ==========================================
  // GESTION DU SOLDE ANNUEL (MODALE)
  // ==========================================
  ouvrirModalSolde(employe: UserResponse): void {
    this.selectedEmploye.set(employe);
    this.nouveauSolde.set(this.getSoldeEmploye(employe));
    this.showSoldeModal.set(true);
  }

  fermerModalSolde(): void {
    this.showSoldeModal.set(false);
    this.selectedEmploye.set(null);
  }

  ajusterValeurSolde(delta: number): void {
    const next = Math.max(0, (Number(this.nouveauSolde()) || 0) + delta);
    this.nouveauSolde.set(next);
  }

  enregistrerSolde(): void {
    const emp = this.selectedEmploye();
    const valeur = Number(this.nouveauSolde());

    if (!emp || isNaN(valeur) || valeur < 0) {
      this.notificationService.warning('Veuillez saisir un nombre de jours valide (0 ou plus).');
      return;
    }

    this.isSavingSolde.set(true);
    this.congeService.modifierSoldeEmploye(emp.idUtilisateur, valeur).subscribe({
      next: () => {
        this.notificationService.success(
          `Quota mis à jour (${valeur} jours) pour ${emp.prenom} ${emp.nom}`
        );
        this.isSavingSolde.set(false);
        this.fermerModalSolde();
        this.chargerEmployes();
        this.chargerDemandes(true);
      },
      error: (err) => {
        this.isSavingSolde.set(false);
        this.notificationService.error(
          err.error?.message || 'Erreur lors de la modification du solde'
        );
      }
    });
  }

  // ==========================================
  // UTILITAIRES
  // ==========================================
  getSoldeEmploye(employe: UserResponse): number {
    return employe.soldeConges ?? 30;
  }

  getSoldePourcentage(solde: number): number {
    return Math.min(100, Math.max(0, Math.round((solde / 30) * 100)));
  }

  getBadgeClass(statut: StatutDemandeConge): string {
    switch (statut) {
      case StatutDemandeConge.ACCEPTEE:
        return 'badge-success';
      case StatutDemandeConge.REFUSEE:
        return 'badge-danger';
      default:
        return 'badge-warning';
    }
  }

  getStatutIcon(statut: StatutDemandeConge): string {
    switch (statut) {
      case StatutDemandeConge.ACCEPTEE:
        return 'check_circle';
      case StatutDemandeConge.REFUSEE:
        return 'cancel';
      default:
        return 'hourglass_top';
    }
  }

  formatDateFr(dateStr: string): string {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return dateStr;
  }

  getInitialsFromFullName(fullName: string): string {
    const parts = (fullName || '').trim().split(/\s+/);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
  }

  getInitials(prenom?: string, nom?: string): string {
    return `${(prenom || '').charAt(0)}${(nom || '').charAt(0)}`.toUpperCase() || '?';
  }
}
