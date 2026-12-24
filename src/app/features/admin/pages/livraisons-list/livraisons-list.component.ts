import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { LivraisonService } from '../../../../services/livraison.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import {
  LivraisonResponseDto,
  StatutLivraisonLabels,
  canModifierLivraison,
  canSupprimerLivraison,
  canMarquerEnCours,
  canMarquerLivree,
  canMarquerEnRetour
} from '../../../../core/models/livraison.model';
import { StatutLivraison } from '../../../../core/models/reservation.model';

export type FiltreStatutLivraison = StatutLivraison | 'TOUS' | 'RETOURS_GROUPES';
export type TriLivraisonOption =
  | 'date-asc'
  | 'date-desc'
  | 'creation-desc'
  | 'statut'
  | 'client-asc';

@Component({
  selector: 'app-livraisons-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './livraisons-list.component.html',
  styleUrls: ['./livraisons-list.component.scss']
})
export class LivraisonsListComponent implements OnInit {
  private livraisonService = inject(LivraisonService);
  private realtimeSync = inject(RealtimeSyncService);
  private confirmationService = inject(ConfirmationService);
  private toastr = inject(ToastrService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  // Données principales
  livraisons = signal<LivraisonResponseDto[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');
  actionEnCours = signal<number | null>(null);

  // Filtres & Tri
  filtreStatut = signal<FiltreStatutLivraison>('TOUS');
  rechercheTexte = signal<string>('');
  filtreDate = signal<string>('');
  uniquementAujourdhui = signal<boolean>(false);
  uniquementSansEmploye = signal<boolean>(false);
  triSelectionne = signal<TriLivraisonOption>('date-asc');

  // Pagination
  page = signal<number>(1);
  pageSize = signal<number>(10);

  // Référentiels
  readonly statutLabels = StatutLivraisonLabels;
  readonly statutsOnglets: StatutLivraison[] = [
    'NOT_TODAY',
    'EN_ATTENTE',
    'EN_COURS',
    'LIVREE',
    'RETOUR',
    'RETOUR_PARTIEL',
    'RETOURNEE',
    'ANNULEE'
  ];

  // Helpers métier importés
  readonly canModifier = canModifierLivraison;
  readonly canSupprimer = canSupprimerLivraison;
  readonly canMarquerEnCoursFunc = canMarquerEnCours;
  readonly canMarquerLivreeFunc = canMarquerLivree;
  readonly canMarquerEnRetourFunc = canMarquerEnRetour;

  // Date du jour au format YYYY-MM-DD (heure locale)
  get todayIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  // ==================== INDICATEURS KPI ====================
  totalArticlesEngages = computed(() =>
    this.livraisons()
      .filter(l => l.statutLivraison !== 'ANNULEE')
      .reduce((sum, l) => sum + (l.nombreTotalArticles || 0), 0)
  );

  nombreAujourdhui = computed(() => {
    const today = this.todayIso;
    return this.livraisons().filter(
      l => l.dateLivraison === today && l.statutLivraison !== 'ANNULEE'
    ).length;
  });

  nombrePlanifiees = computed(() =>
    this.livraisons().filter(
      l => l.statutLivraison === 'NOT_TODAY' || l.statutLivraison === 'EN_ATTENTE'
    ).length
  );

  nombreEnCours = computed(() =>
    this.livraisons().filter(l => l.statutLivraison === 'EN_COURS').length
  );

  nombreLivrees = computed(() =>
    this.livraisons().filter(l => l.statutLivraison === 'LIVREE').length
  );

  nombreRetours = computed(() =>
    this.livraisons().filter(
      l =>
        l.statutLivraison === 'RETOUR' ||
        l.statutLivraison === 'RETOUR_PARTIEL' ||
        l.statutLivraison === 'RETOURNEE'
    ).length
  );

  nombreSansEmployeActif = computed(() =>
    this.livraisons().filter(
      l =>
        (l.statutLivraison === 'NOT_TODAY' ||
          l.statutLivraison === 'EN_ATTENTE' ||
          l.statutLivraison === 'EN_COURS') &&
        (!l.affectations || l.affectations.length === 0)
    ).length
  );

  // ==================== FILTRAGE & TRI ====================
  livraisonsFiltrees = computed<LivraisonResponseDto[]>(() => {
    const statut = this.filtreStatut();
    const recherche = this.rechercheTexte().toLowerCase().trim();
    const dateFiltre = this.filtreDate();
    const onlyToday = this.uniquementAujourdhui();
    const onlySansEmploye = this.uniquementSansEmploye();
    const tri = this.triSelectionne();
    const today = this.todayIso;

    const filtered = this.livraisons().filter(liv => {
      // Filtre statut
      if (statut === 'RETOURS_GROUPES') {
        if (
          liv.statutLivraison !== 'RETOUR' &&
          liv.statutLivraison !== 'RETOUR_PARTIEL' &&
          liv.statutLivraison !== 'RETOURNEE'
        ) {
          return false;
        }
      } else if (statut !== 'TOUS' && liv.statutLivraison !== statut) {
        return false;
      }

      // Filtre Aujourd'hui
      if (onlyToday && liv.dateLivraison !== today) {
        return false;
      }

      // Filtre Date précise
      if (dateFiltre && liv.dateLivraison !== dateFiltre) {
        return false;
      }

      // Filtre Sans employé affecté
      if (onlySansEmploye && liv.affectations && liv.affectations.length > 0) {
        return false;
      }

      // Recherche multi-critères
      if (recherche) {
        const idStr = `#${liv.idLivraison}`;
        const clientFull = `${liv.prenomClient} ${liv.nomClient}`.toLowerCase();
        const clientRev = `${liv.nomClient} ${liv.prenomClient}`.toLowerCase();
        const tel = String(liv.telephoneClient || '').toLowerCase();
        const employes = (liv.affectations || [])
          .map(a => `${a.prenomEmploye} ${a.nomEmploye}`.toLowerCase())
          .join(' ');
        const produits = (liv.lignesReservation || [])
          .map(p => p.nomProduit.toLowerCase())
          .join(' ');

        const match =
          idStr.includes(recherche) ||
          String(liv.idLivraison).includes(recherche) ||
          liv.titreLivraison.toLowerCase().includes(recherche) ||
          liv.referenceReservation.toLowerCase().includes(recherche) ||
          liv.adresseLivraison.toLowerCase().includes(recherche) ||
          clientFull.includes(recherche) ||
          clientRev.includes(recherche) ||
          tel.includes(recherche) ||
          employes.includes(recherche) ||
          produits.includes(recherche);

        if (!match) return false;
      }

      return true;
    });

    // Tri
    return [...filtered].sort((a, b) => {
      switch (tri) {
        case 'date-asc': {
          const cmp = a.dateLivraison.localeCompare(b.dateLivraison);
          return cmp !== 0 ? cmp : (a.heureLivraison || '').localeCompare(b.heureLivraison || '');
        }
        case 'date-desc': {
          const cmp = b.dateLivraison.localeCompare(a.dateLivraison);
          return cmp !== 0 ? cmp : (b.heureLivraison || '').localeCompare(a.heureLivraison || '');
        }
        case 'creation-desc':
          return b.idLivraison - a.idLivraison;
        case 'statut':
          return a.statutLivraison.localeCompare(b.statutLivraison);
        case 'client-asc': {
          const nomA = `${a.prenomClient} ${a.nomClient}`.toLowerCase();
          const nomB = `${b.prenomClient} ${b.nomClient}`.toLowerCase();
          return nomA.localeCompare(nomB);
        }
        default:
          return 0;
      }
    });
  });

  // ==================== PAGINATION ====================
  nombrePages = computed(() =>
    Math.max(1, Math.ceil(this.livraisonsFiltrees().length / this.pageSize()))
  );

  livraisonsPaginees = computed(() => {
    const currentPage = Math.min(this.page(), this.nombrePages());
    const start = (currentPage - 1) * this.pageSize();
    return this.livraisonsFiltrees().slice(start, start + this.pageSize());
  });

  indexDebut = computed(() => {
    if (this.livraisonsFiltrees().length === 0) return 0;
    return (this.page() - 1) * this.pageSize() + 1;
  });

  indexFin = computed(() =>
    Math.min(this.page() * this.pageSize(), this.livraisonsFiltrees().length)
  );

  pagesVisibles = computed<number[]>(() => {
    const total = this.nombrePages();
    const current = this.page();
    const pages: number[] = [];
    const start = Math.max(1, current - 2);
    const end = Math.min(total, current + 2);
    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    return pages;
  });

  hasFiltresActifs = computed(() =>
    this.filtreStatut() !== 'TOUS' ||
    this.rechercheTexte().trim() !== '' ||
    this.filtreDate() !== '' ||
    this.uniquementAujourdhui() ||
    this.uniquementSansEmploye()
  );

  // ==================== CYCLE DE VIE ====================
  ngOnInit(): void {
    this.chargerLivraisons();

    this.realtimeSync
      .onModuleUpdate(['LIVRAISON', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        this.chargerLivraisons(true);
        if (event.message) {
          this.toastr.info(event.message, 'Livraisons en direct');
        }
      });
  }

  chargerLivraisons(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }
    this.errorMessage.set('');

    this.livraisonService.getAllLivraisons().subscribe({
      next: (data) => {
        this.livraisons.set(data);
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des livraisons:', error);
        if (!silent) {
          this.errorMessage.set('Impossible de charger les livraisons. Veuillez réessayer.');
          this.isLoading.set(false);
        }
      }
    });
  }

  // ==================== INTERACTIONS FILTRES ====================
  filtrerParStatut(statut: FiltreStatutLivraison): void {
    this.filtreStatut.set(statut);
    this.uniquementAujourdhui.set(false);
    this.page.set(1);
  }

  activerFiltreAujourdhui(): void {
    const nouvelEtat = !this.uniquementAujourdhui();
    this.uniquementAujourdhui.set(nouvelEtat);
    if (nouvelEtat) {
      this.filtreDate.set('');
      this.filtreStatut.set('TOUS');
    }
    this.page.set(1);
  }

  basculerSansEmploye(): void {
    this.uniquementSansEmploye.set(!this.uniquementSansEmploye());
    this.page.set(1);
  }

  onRechercheChange(valeur: string): void {
    this.rechercheTexte.set(valeur);
    this.page.set(1);
  }

  onDateChange(valeur: string): void {
    this.filtreDate.set(valeur);
    if (valeur) {
      this.uniquementAujourdhui.set(false);
    }
    this.page.set(1);
  }

  onTriChange(valeur: TriLivraisonOption): void {
    this.triSelectionne.set(valeur);
    this.page.set(1);
  }

  reinitialiserFiltres(): void {
    this.filtreStatut.set('TOUS');
    this.rechercheTexte.set('');
    this.filtreDate.set('');
    this.uniquementAujourdhui.set(false);
    this.uniquementSansEmploye.set(false);
    this.triSelectionne.set('date-asc');
    this.page.set(1);
  }

  changerPage(nouvellePage: number): void {
    if (nouvellePage >= 1 && nouvellePage <= this.nombrePages()) {
      this.page.set(nouvellePage);
    }
  }

  // ==================== NAVIGATION & ACTIONS ====================
  voirDetails(id: number): void {
    this.router.navigate(['/admin/livraisons', id]);
  }

  creerLivraison(): void {
    this.router.navigate(['/admin/livraisons/create']);
  }

  async marquerEnCours(livraison: LivraisonResponseDto): Promise<void> {
    if (!canMarquerEnCours(livraison)) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer la livraison',
      message: `Passer la livraison <strong>« ${livraison.titreLivraison} »</strong> (${livraison.referenceReservation}) au statut <strong>En cours</strong> ?`,
      confirmText: 'Oui, démarrer',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set(livraison.idLivraison);
    this.livraisonService.marquerEnCours(livraison.idLivraison).subscribe({
      next: () => {
        this.toastr.success('Livraison marquée en cours avec succès.', 'Statut mis à jour');
        this.chargerLivraisons(true);
        this.actionEnCours.set(null);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du passage en cours.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  async marquerLivree(livraison: LivraisonResponseDto): Promise<void> {
    if (!canMarquerLivree(livraison)) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison complète',
      message: `Confirmer que l'ensemble du matériel de <strong>« ${livraison.titreLivraison} »</strong> a bien été remis au client <strong>${livraison.prenomClient} ${livraison.nomClient}</strong> ?`,
      confirmText: 'Oui, marquer livrée',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set(livraison.idLivraison);
    this.livraisonService.marquerLivree(livraison.idLivraison).subscribe({
      next: () => {
        this.toastr.success('Livraison marquée comme livrée.', 'Livraison effectuée');
        this.chargerLivraisons(true);
        this.actionEnCours.set(null);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la validation de livraison.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  async marquerEnRetour(livraison: LivraisonResponseDto): Promise<void> {
    if (!canMarquerEnRetour(livraison)) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer le retour matériel',
      message: `Lancer la procédure de récupération du matériel pour <strong>« ${livraison.titreLivraison} »</strong> ?`,
      confirmText: 'Commencer le retour',
      cancelText: 'Annuler',
      type: 'warning'
    });
    if (!confirmed) return;

    this.actionEnCours.set(livraison.idLivraison);
    this.livraisonService.marquerEnRetour(livraison.idLivraison).subscribe({
      next: () => {
        this.toastr.info('Procédure de retour démarrée.', 'Retour matériel');
        this.chargerLivraisons(true);
        this.actionEnCours.set(null);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Impossible de démarrer le retour.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  telechargerBonLivraison(livraison: LivraisonResponseDto): void {
    this.livraisonService.downloadBonLivraison(
      livraison.idLivraison,
      livraison.titreLivraison
    );
  }

  async supprimerLivraison(livraison: LivraisonResponseDto): Promise<void> {
    if (!canSupprimerLivraison(livraison)) {
      this.toastr.warning('Cette livraison ne peut plus être supprimée.', 'Action impossible');
      return;
    }

    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer la livraison',
      message: `Voulez-vous vraiment supprimer <strong>« ${livraison.titreLivraison} »</strong> prévue le ${this.formatDate(livraison.dateLivraison)} ?<br><small>Les lignes de réservation associées seront dissociées et redeviendront disponibles pour une autre livraison.</small>`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });
    if (!confirmed) return;

    this.actionEnCours.set(livraison.idLivraison);
    this.livraisonService.supprimerLivraison(livraison.idLivraison).subscribe({
      next: () => {
        this.toastr.success('Livraison supprimée avec succès.', 'Suppression effectuée');
        this.chargerLivraisons(true);
        this.actionEnCours.set(null);
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la suppression.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  exporterCSV(): void {
    const liste = this.livraisonsFiltrees();
    if (liste.length === 0) return;

    const headers = [
      'ID',
      'Titre',
      'Référence Réservation',
      'Date Livraison',
      'Heure',
      'Adresse',
      'Client',
      'Téléphone',
      'Articles',
      'Employés Affectés',
      'Statut'
    ];

    const rows = liste.map(l => [
      `#${l.idLivraison}`,
      l.titreLivraison,
      l.referenceReservation,
      this.formatDate(l.dateLivraison),
      this.formatHeure(l.heureLivraison),
      l.adresseLivraison,
      `${l.prenomClient} ${l.nomClient}`,
      String(l.telephoneClient || ''),
      String(l.nombreTotalArticles || 0),
      (l.affectations || []).map(a => `${a.prenomEmploye} ${a.nomEmploye}`).join(', ') || 'Aucun',
      this.statutLabels[l.statutLivraison] || l.statutLivraison
    ]);

    const csvContent = [
      headers.join(';'),
      ...rows.map(row => row.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';'))
    ].join('\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `livraisons_elegant_hive_${this.todayIso}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  }

  // ==================== HELPERS D'AFFICHAGE ====================
  isActionEnCours(idLivraison: number): boolean {
    return this.actionEnCours() === idLivraison;
  }

  compterParStatut(statut: StatutLivraison): number {
    return this.livraisons().filter(l => l.statutLivraison === statut).length;
  }

  getInitialesClient(livraison: LivraisonResponseDto): string {
    const p = (livraison.prenomClient || '').trim().charAt(0);
    const n = (livraison.nomClient || '').trim().charAt(0);
    return (p + n).toUpperCase() || 'CL';
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '—';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const dateObj = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return dateObj.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatHeure(heureStr: string): string {
    if (!heureStr) return '--:--';
    return heureStr.substring(0, 5);
  }

  getIndicateurTemporel(livraison: LivraisonResponseDto): { label: string; cssClass: string } | null {
    if (
      livraison.statutLivraison === 'LIVREE' ||
      livraison.statutLivraison === 'RETOURNEE' ||
      livraison.statutLivraison === 'ANNULEE'
    ) {
      return null;
    }

    const parts = (livraison.dateLivraison || '').split('-');
    if (parts.length !== 3) return null;

    const target = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diffDays = Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return { label: `Retard (${Math.abs(diffDays)} j)`, cssClass: 'time-danger' };
    }
    if (diffDays === 0) {
      return { label: "Aujourd'hui", cssClass: 'time-today' };
    }
    if (diffDays === 1) {
      return { label: 'Demain', cssClass: 'time-soon' };
    }
    if (diffDays <= 7) {
      return { label: `Dans ${diffDays} j`, cssClass: 'time-upcoming' };
    }
    return null;
  }

  getApercuProduits(livraison: LivraisonResponseDto): string {
    const lignes = livraison.lignesReservation || [];
    if (lignes.length === 0) return 'Aucun article';
    const noms = lignes.slice(0, 2).map(l => `${l.quantite}× ${l.nomProduit}`);
    return lignes.length > 2 ? `${noms.join(', ')} +${lignes.length - 2}` : noms.join(', ');
  }

  getStatutBadgeClass(statut: StatutLivraison): string {
    const map: Record<StatutLivraison, string> = {
      NOT_TODAY: 'status-not-today',
      EN_ATTENTE: 'status-attente',
      EN_COURS: 'status-en-cours',
      LIVREE: 'status-livree',
      RETOUR: 'status-retour',
      RETOUR_PARTIEL: 'status-retour-partiel',
      RETOURNEE: 'status-retournee',
      ANNULEE: 'status-annulee'
    };
    return map[statut] || 'status-not-today';
  }

  getStatutIcon(statut: StatutLivraison): string {
    const icons: Record<StatutLivraison, string> = {
      NOT_TODAY: 'event_upcoming',
      EN_ATTENTE: 'schedule',
      EN_COURS: 'local_shipping',
      LIVREE: 'check_circle',
      RETOUR: 'assignment_return',
      RETOUR_PARTIEL: 'pie_chart',
      RETOURNEE: 'inventory',
      ANNULEE: 'cancel'
    };
    return icons[statut] || 'local_shipping';
  }
}
