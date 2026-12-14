// src/app/features/client/reservation-details/reservation-details.component.ts

import {Component, OnInit, inject, signal, DestroyRef, computed} from '@angular/core';
import { CommonModule } from '@angular/common';
import {ActivatedRoute, Router, RouterLink} from '@angular/router';
import { FormsModule } from '@angular/forms';
import { ReservationService } from '../../../services/reservation.service';
import { AuthService } from '../../../core/services/auth.service';
import {
  ReservationResponseDto,
  LigneReservationResponseDto,
  ModifierUneLigneRequestDto,
  DecalerToutesLignesRequestDto,
  ModificationDatesResponseDto,
  StatutReservationLabels, LigneReservationRequestDto, StatutLivraisonLabels, StatutLivraison
} from '../../../core/models/reservation.model';
import {ProduitResponse} from '../../../core/models';
import {LigneReservationService} from '../../../services/ligne-reservation.service';
import {ProduitService} from '../../../services/produit.service';
import {StorageService} from '../../../core/services/storage.service';
import { FactureService } from '../../../services/facture.service';
import {
  FactureResponse,
  isFactureInactive,
  StatutFactureBadgeClasses,
  StatutFactureLabels, trierFacturesActivesEnPremier
} from '../../../core/models/facture.model';
import {AvisService} from '../../../services/avis.service';
import {ScrollService} from '../../../services/scroll.service';
import {OnboardingTourService} from '../../../services/onboarding-tour.service';
import {RealtimeSyncService} from '../../../core/services/realtime-sync.service';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {ToastrService} from 'ngx-toastr';


@Component({
  selector: 'app-reservation-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './reservation-details.component.html',
  styleUrls: ['./reservation-details.component.scss']
})
export class ReservationDetailsComponent implements OnInit {
  private reservationService = inject(ReservationService);
  private ligneReservationService = inject(LigneReservationService);
  private produitService = inject(ProduitService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private storage= inject(StorageService);
  private factureService = inject(FactureService);
  private authService = inject(AuthService);
  private avisService = inject(AvisService);
  private scrollService =inject(ScrollService);
  private onboardingTour = inject(OnboardingTourService);
  private realtimeSync = inject(RealtimeSyncService);
  private destroyRef = inject(DestroyRef);
  private toastr = inject(ToastrService);

  // Signals
  reservation = signal<ReservationResponseDto | null>(null);
  produitsAvecAvis = signal<Set<number>>(new Set());
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');

  // Modals
  showDecalageModal = signal<boolean>(false);
  showModifierLigneModal = signal<boolean>(false);
  showAnnulerModal = signal<boolean>(false);

  //  pour gestion des lignes
  showAjouterLigneModal = signal<boolean>(false);
  showEditerLigneModal = signal<boolean>(false);
  showSupprimerLigneModal = signal<boolean>(false);


  // Formulaires
  nombreJoursDecalage = signal<number>(0);
  motifDecalage = signal<string>('');
  motifAnnulation = signal<string>('');

  ligneSelectionnee = signal<LigneReservationResponseDto | null>(null);
  nouvelleDateDebut = signal<string>('');
  nouvelleDateFin = signal<string>('');
  motifModifLigne = signal<string>('');

  // FORMULAIRES pour ajouter/éditer une ligne
  produitsDisponibles = signal<ProduitResponse[]>([]);
  formulaireLigne = signal<LigneReservationRequestDto>({
    idProduit: 0,
    quantite: 1,
    dateDebut: '',
    dateFin: '',
    observations: ''
  });

  // Labels
  readonly statutLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;

  factures = signal<FactureResponse[]>([]);
  loadingFactures = signal<boolean>(false);
  readonly factureStatutLabels = StatutFactureLabels;
  readonly factureBadgeClasses = StatutFactureBadgeClasses;
  readonly isFactureInactive = isFactureInactive;

  idReservation?: number;

  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;

  modalErrorMessage = signal<string>('');

  // Recherche parmi les produits réservés
  rechercheProduitReserve = signal<string>('');

  ngOnInit(): void {


    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.errorMessage.set('ID de réservation invalide');
      this.isLoading.set(false);
      return;
    }

    // Conversion  en number
    this.idReservation = Number(id);

    if (this.idReservation) {
      this.chargerReservation(this.idReservation);
      this.chargerProduitsDisponibles();
      this.chargerFactures();
    }


    if (this.isClient()) {
      this.verifierAvisExistants();
      this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideReservationDetails());
    }

    this.realtimeSync
      .onModuleUpdate(['FACTURE', 'RESERVATION'])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.idReservation) return;
        if (event.entityId && event.entityId !== this.idReservation) return;

        if (event.module === 'FACTURE') {
          this.chargerFactures(true);
        } else if (event.module === 'RESERVATION') {
          if (!this.showAjouterLigneModal() && !this.showEditerLigneModal()) {
            this.chargerReservation(this.idReservation);
          }
        }
      });
  }

  /**
   * Charger les détails de la réservation
   */
  chargerReservation(id: number): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.reservationService.getReservationById(id).subscribe({
      next: (data) => {
        this.reservation.set(data);
        this.isLoading.set(false);
        this.declencherGuideSiPremierUsage();

        // Si c'est un client, vérifier quels produits ont déjà un avis
        if (this.isClient()) {
          this.verifierAvisExistants();
        }

      },
      error: (error) => {
        console.error('Erreur lors du chargement de la réservation:', error);
        this.errorMessage.set('Impossible de charger les détails. Veuillez réessayer.');
        this.isLoading.set(false);
      }
    });
  }

  chargerFactures(silent : boolean = false): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) return;

    if (!silent) {
      this.loadingFactures.set(true);
    }

    this.factureService.getFacturesByReservation(+id).subscribe({
      next: (factures) => {
        this.factures.set(trierFacturesActivesEnPremier(factures));
        this.loadingFactures.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement factures:', error);
        this.loadingFactures.set(false);
      }
    });
  }
  telechargerFacture(facture: FactureResponse): void {
    this.factureService.downloadFacturePdf(
      facture.idFacture,
      facture.numeroFacture
    );
  }

  voirDetailFacture(facture: FactureResponse): void {
    // Navigation selon le rôle
    const role = this.storage.getUserRoles();
    if (role.includes('CLIENT')) {
      this.router.navigate(['/client/mes-factures', facture.idFacture]);
    } else {
      this.router.navigate(['/admin/factures', facture.idFacture]);
    }
  }



  /**
   * Charger la liste des produits pour ajouter une ligne
   */
  chargerProduitsDisponibles(): void {
    this.produitService.getProduitsDisponibles().subscribe({
      next: (produits) => {
        this.produitsDisponibles.set(produits);
      },
      error: (error) => {
        console.error('Erreur lors du chargement des produits:', error);
      }
    });
  }

  onDatesChange(): void {
    const formulaire = this.formulaireLigne();

    if (formulaire.dateDebut && formulaire.dateFin && formulaire.dateDebut > formulaire.dateFin) {
      this.modalErrorMessage.set('La date de début est supérieure à la date de fin.');
    } else {
      this.modalErrorMessage.set('');
    }
  }
  // ============================================
  //  GESTION DES LIGNES : AJOUTER
  // ============================================

  /**
   * Ouvrir le modal pour ajouter une ligne
   */
  ouvrirModalAjouterLigne(): void {
    const res = this.reservation();
    if (!res) return;

    this.formulaireLigne.set({
      idProduit: 0,
      quantite: 1,
      dateDebut: res.dateDebut,
      dateFin: res.dateFin,
      observations: ''
    });
    this.modalErrorMessage.set('');
    this.showAjouterLigneModal.set(true);
  }

  /**
   * Ajouter une nouvelle ligne à la réservation
   */
  ajouterNouvelleLigne(): void {
    const res = this.reservation();
    const formulaire = this.formulaireLigne();
    this.modalErrorMessage.set('');

    if (!res || !formulaire.idProduit) {
      this.modalErrorMessage.set('Veuillez sélectionner un produit.');
      return;
    }

    if (!formulaire.dateDebut || !formulaire.dateFin) {
      this.modalErrorMessage.set('Les dates sont obligatoires.');
      return;
    }

    if (formulaire.dateDebut > formulaire.dateFin) {
      this.modalErrorMessage.set('La date de début est supérieure à la date de fin.');
      return;
    }

    if (formulaire.quantite < 1) {
      this.modalErrorMessage.set('La quantité doit être au moins 1.');
      return;
    }

    // Appeler le service
    this.ligneReservationService.ajouterLigneReservation(
      res.idReservation,
      formulaire
    ).subscribe({
      next: (ligneCree) => {
        this.modalErrorMessage.set('');
        this.successMessage.set(` Ligne "${ligneCree.nomProduit}" ajoutée avec succès !`);
        this.showAjouterLigneModal.set(false);
        setTimeout(() => this.successMessage.set(''), 3000);
        // Recharger la réservation pour voir les changements
        this.chargerReservation(res.idReservation);
        this.chargerFactures(true);
      },
      error: (error) => {
        console.error('Erreur lors de l\'ajout:', error);
        this.modalErrorMessage.set(error.error?.message || 'Impossible d\'ajouter la ligne. Vérifiez la disponibilité.');
      }
    });
  }

  // ============================================
  // GESTION DES LIGNES : ÉDITER
  // ============================================

  /**
   * Ouvrir le modal pour éditer une ligne (quantité/dates/observations)
   */
  ouvrirModalEditerLigne(ligne: LigneReservationResponseDto): void {
    this.ligneSelectionnee.set(ligne);
    this.formulaireLigne.set({
      idProduit: ligne.idProduit,
      quantite: ligne.quantite,
      dateDebut: ligne.dateDebut,
      dateFin: ligne.dateFin,
      observations: ligne.observations || ''
    });
    this.modalErrorMessage.set('');
    this.showEditerLigneModal.set(true);
  }

  /**
   * Enregistrer les modifications d'une ligne
   */
  enregistrerModificationLigne(): void {
    const ligne = this.ligneSelectionnee();
    const formulaire = this.formulaireLigne();

    if (!ligne) return;

    this.modalErrorMessage.set('');

    if (!formulaire.dateDebut || !formulaire.dateFin) {
      this.modalErrorMessage.set('Les dates sont obligatoires.');
      return;
    }

    if (formulaire.quantite < 1) {
      this.modalErrorMessage.set('La quantité doit être au moins 1.');
      return;
    }

    // Appeler le service
    this.ligneReservationService.modifierLigne(
      ligne.idLigneReservation,
      formulaire
    ).subscribe({
      next: (ligneModifiee) => {
        this.successMessage.set(` Ligne "${ligneModifiee.nomProduit}" modifiée avec succès !`);
        this.showEditerLigneModal.set(false);
        this.modalErrorMessage.set('');
        // Recharger la réservation
        const res = this.reservation();
        if (res) this.chargerReservation(res.idReservation);
        this.chargerFactures(true);
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur lors de la modification:', error);
        this.modalErrorMessage.set(
          error.error?.message || 'Impossible de modifier la ligne. Vérifiez la disponibilité.');
      }
    });
  }

  // ============================================
  //  GESTION DES LIGNES : SUPPRIMER
  // ============================================

  /**
   * Ouvrir le modal de confirmation de suppression
   */
  ouvrirModalSupprimerLigne(ligne: LigneReservationResponseDto): void {
    this.ligneSelectionnee.set(ligne);
    this.errorMessage.set('');
    this.modalErrorMessage.set('');
    this.showSupprimerLigneModal.set(true);
  }

  /**
   * Supprimer une ligne de la réservation
   */
  confirmerSuppressionLigne(): void {
    const ligne = this.ligneSelectionnee();
    if (!ligne) return;
    this.modalErrorMessage.set('');

    this.ligneReservationService.supprimerLigne(ligne.idLigneReservation).subscribe({
      next: (response) => {
        const avaitRemise = this.aUneRemiseActive();
        this.successMessage.set(
          avaitRemise
            ? `Ligne "${ligne.nomProduit}" supprimée. La remise commerciale a été annulée suite à la baisse du montant.`
            : `Ligne "${ligne.nomProduit}" supprimée avec succès !`
        );
        this.showSupprimerLigneModal.set(false);
        const res = this.reservation();
        if (res) {
          this.chargerReservation(res.idReservation);
          this.chargerFactures(true);
        }
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur lors de la suppression:', error);
        this.modalErrorMessage.set(
          error.error?.message || 'Impossible de supprimer la ligne.'
        );
      }
    });
  }


  // ============================================
  // DÉCALAGE GLOBAL
  // ============================================

  /**
   * Ouvrir le modal de décalage global
   */
  ouvrirModalDecalage(): void {
    this.nombreJoursDecalage.set(0);
    this.motifDecalage.set('');
    this.showDecalageModal.set(true);
  }

  /**
   * Décaler toutes les lignes
   */
  decalerToutesLesLignes(): void {
    const reservation = this.reservation();
    if (!reservation) return;

    if (this.nombreJoursDecalage() === 0) {
      this.errorMessage.set('Veuillez indiquer un nombre de jours.');
      setTimeout(() => this.errorMessage.set(''), 3000);
      return;
    }

    if (!this.motifDecalage().trim()) {
      this.errorMessage.set('Veuillez indiquer un motif.');
      setTimeout(() => this.errorMessage.set(''), 3000);
      return;
    }

    const request: DecalerToutesLignesRequestDto = {
      nombreJours: this.nombreJoursDecalage(),
      motif: this.motifDecalage()
    };

    this.reservationService.decalerToutesLesLignes(reservation.idReservation, request).subscribe({
      next: (response) => {
        this.successMessage.set(` Dates décalées de ${request.nombreJours} jour(s) avec succès !`);
        this.showDecalageModal.set(false);
        // Recharger les données
        this.chargerReservation(reservation.idReservation);
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur lors du décalage:', error);
        this.errorMessage.set(error.error?.message || 'Impossible de décaler les dates. Vérifiez la disponibilité.');
        this.showDecalageModal.set(false);
        setTimeout(() => this.errorMessage.set(''), 3000);
      }
    });
  }

  // ============================================
  // MODIFICATION D'UNE LIGNE
  // ============================================

  /**
   * Ouvrir le modal de modification d'une ligne
   */
  ouvrirModalModifierLigne(ligne: LigneReservationResponseDto): void {
    this.ligneSelectionnee.set(ligne);
    this.nouvelleDateDebut.set(ligne.dateDebut);
    this.nouvelleDateFin.set(ligne.dateFin);
    this.motifModifLigne.set('');
    this.showModifierLigneModal.set(true);
  }

  /**
   * Modifier une ligne spécifique
   */
  modifierUneLigne(): void {
    const reservation = this.reservation();
    const ligne = this.ligneSelectionnee();
    if (!reservation || !ligne) return;

    if (!this.nouvelleDateDebut() || !this.nouvelleDateFin()) {
      this.errorMessage.set('Veuillez renseigner les deux dates.');
      setTimeout(() => this.errorMessage.set(''), 3000);
      return;
    }

    const request: ModifierUneLigneRequestDto = {
      nouvelleDateDebut: this.nouvelleDateDebut(),
      nouvelleDateFin: this.nouvelleDateFin(),
      motif: this.motifModifLigne()
    };

    this.reservationService.modifierUneLigne(
      reservation.idReservation,
      ligne.idLigneReservation,
      request
    ).subscribe({
      next: (response) => {
        this.successMessage.set(` Ligne "${ligne.nomProduit}" modifiée avec succès !`);
        this.showModifierLigneModal.set(false);
        // Recharger les données
        this.chargerReservation(reservation.idReservation);
        this.chargerFactures(true);
        this.scrollService.scrollToTop();
        setTimeout(() => this.successMessage.set(''), 3000);
      },
      error: (error) => {
        console.error('Erreur lors de la modification:', error);
        this.errorMessage.set(error.error?.message || 'Impossible de modifier cette ligne. Vérifiez la disponibilité.');
        this.showModifierLigneModal.set(false);
        this.scrollService.scrollToFirstError();
        setTimeout(() => this.errorMessage.set(''), 3000);
      }
    });
  }

  // ============================================
  // ANNULATION
  // ============================================

  /**
   * Ouvrir le modal d'annulation
   */
  ouvrirModalAnnuler(): void {
    this.motifAnnulation.set('');
    this.showAnnulerModal.set(true);
  }

  /**
   * Annuler la réservation
   */
  annulerReservation(): void {
    const reservation = this.reservation();
    if (!reservation) return;

    const motif = this.motifAnnulation().trim();

    const requete$ = this.isAdminOuManager()
      ? this.reservationService.annulerDevisParAdmin(reservation.idReservation, motif)
      : this.reservationService.annulerReservationParClient(reservation.idReservation, motif);

    requete$.subscribe({
      next: () => {
        this.successMessage.set('Réservation annulée avec succès.');
        this.showAnnulerModal.set(false);

        // Redirige vers /admin/reservations pour l'admin ou /client/mes-commandes pour le client
        setTimeout(() => {
          this.retourListeCommandes();
        }, 1500);
      },
      error: (error) => {
        console.error('Erreur lors de l\'annulation:', error);
        this.errorMessage.set(error.error?.message || 'Impossible d\'annuler la réservation.');
        this.showAnnulerModal.set(false);
        setTimeout(() => this.errorMessage.set(''), 3000);
      }
    });
  }

  // partie Avis Produits

  verifierAvisExistants(): void {
    if (!this.idReservation) return;

    this.avisService.getMesAvis().subscribe({
      next: (avis) => {
        const avisCetteReservation = avis.filter(a =>
          a.idReservation === this.idReservation
        );

        const produitsAvecAvisSet = new Set(
          avisCetteReservation.map(a => a.idProduit)
        );

        this.produitsAvecAvis.set(produitsAvecAvisSet);
      }
    });
  }
  isClient(): boolean|undefined {
    // Vérifier si l'utilisateur connecté est un CLIENT
    const user = this.authService.getCurrentUser();
    return user?.roles.includes('CLIENT');
  }

  laisserAvis(idProduit: number): void {
    this.router.navigate(['/client/avis/creer', this.idReservation, idProduit]);
  }

  lignesReserveesFiltrees = computed<LigneReservationResponseDto[]>(() => {
    const res = this.reservation();
    const lignes = res?.lignesReservation || [];
    const terme = this.normaliserTexte(this.rechercheProduitReserve());

    if (!terme) {
      return lignes;
    }

    return lignes.filter(ligne => {
      const nom = this.normaliserTexte(ligne.nomProduit);
      const code = this.normaliserTexte(ligne.codeProduit);
      const matchSerie = (ligne.numerosSeries || []).some(sn =>
        this.normaliserTexte(sn).includes(terme)
      );

      return nom.includes(terme) || code.includes(terme) || matchSerie;
    });
  });

  private normaliserTexte(valeur?: string): string {
    return (valeur || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  reinitialiserRechercheProduit(): void {
    this.rechercheProduitReserve.set('');
  }
  // ============================================
  // HELPERS
  // ============================================

  fermerModals(): void {
    this.showDecalageModal.set(false);
    this.showModifierLigneModal.set(false);
    this.showAnnulerModal.set(false);
    this.showAjouterLigneModal.set(false);
    this.showEditerLigneModal.set(false);
    this.showSupprimerLigneModal.set(false);
    this.modalErrorMessage.set('')

  }

  peutModifier(): boolean {
    const res = this.reservation();
    if (!res) return false;

    if (res.statutReservation === 'ANNULE' || res.statutReservation === 'TERMINE') {
      return false;
    }

    // Admin / Manager : autorisé même aujourd'hui tant que non livrée
    if (this.isAdminOuManager()) {
      return !this.estDejaLivreeOuRetournee(res);
    }

    // Client : autorisé uniquement avant le jour J
    return (res.statutReservation === 'CONFIRME' || res.statutReservation === 'EN_ATTENTE')
      && this.estAvantJourJ(res.dateDebut);
  }

  peutAnnuler(): boolean {
    const res = this.reservation();
    if (!res) return false;

    if (res.statutReservation === 'ANNULE' || res.statutReservation === 'TERMINE') {
      return false;
    }

    // Admin / Manager : autorisé même aujourd'hui tant que non livrée
    if (this.isAdminOuManager()) {
      return !this.estDejaLivreeOuRetournee(res);
    }

    // Client : autorisé uniquement avant le jour J
    return (res.statutReservation === 'CONFIRME' || res.statutReservation === 'EN_ATTENTE')
      && this.estAvantJourJ(res.dateDebut);
  }

  /**
   * Autorise uniquement le personnel (Admin, Manager, Employé) à ouvrir la livraison liée
   */
  peutConsulterLivraison(): boolean {
    return (
      this.storage.isAdmin() ||
      this.storage.hasRole('MANAGER') ||
      this.storage.hasRole('EMPLOYE')
    );
  }

  /**
   * Redirige vers la livraison liée à la réservation ou affiche un toast si aucune n'existe
   */
  ouvrirLivraisonLiee(): void {
    if (!this.peutConsulterLivraison()) {
      return;
    }

    const res = this.reservation();
    if (!res) {
      return;
    }

    const lignes = res.lignesReservation || [];
    const idsLivraison = Array.from(
      new Set(
        lignes
          .map(ligne => ligne.idLivraison)
          .filter((id): id is number => id !== null && id !== undefined)
      )
    );

    // Cas 1 : Aucune livraison n'a encore été créée pour cette réservation
    if (idsLivraison.length === 0) {
      this.toastr.warning(
        "Aucune livraison n'a encore été créée pour cette réservation.",
        'Livraison non planifiée'
      );
      return;
    }

    // Cas 2 : Une seule livraison liée -> redirection directe
    if (idsLivraison.length === 1) {
      this.router.navigate(['/admin/livraisons', idsLivraison[0]]);
      return;
    }

    // Cas 3 : Plusieurs livraisons (livraison fractionnée) -> ouvre la livraison active en priorité
    const ligneActive = lignes.find(
      l =>
        l.idLivraison !== null &&
        l.idLivraison !== undefined &&
        l.statutLivraisonLigne !== 'RETOURNEE' &&
        l.statutLivraisonLigne !== 'ANNULEE'
    );
    const idLivraisonCible = ligneActive?.idLivraison ?? idsLivraison[0];

    this.toastr.info(
      `Cette réservation possède ${idsLivraison.length} livraisons. Ouverture de la livraison #${idLivraisonCible}.`,
      'Livraisons multiples'
    );
    this.router.navigate(['/admin/livraisons', idLivraisonCible]);
  }


  formatDate(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
  calculerJours(dateDebut: string, dateFin: string): number {
    return this.reservationService.calculateDaysBetween(dateDebut, dateFin);
  }

  getStatutBadgeClass(statut: string): string {
    return this.reservationService.getStatutBadgeClass(statut as any);
  }

  getNumerosSeriesTries(numeros?: string[]): string[] {
    if (!numeros) return [];
    return [...numeros].sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
  }

  retourListeCommandes(): void {
    const res = this.reservation()
    if (this.storage.isClient()) {
      if (res?.estDevis) {
        this.router.navigate(['/client/mes-devis']);
      } else {
        this.router.navigate(['/client/mes-commandes']);
      }
    }else if (this.storage.isAdmin() || this.storage.hasRole('MANAGER') || this.storage.hasRole('EMPLOYE')) {
      this.router.navigate(['/admin/reservations']);
    }else {
      this.router.navigate(['/home']);
    }
  }

  /**
   * Obtenir l'URL de l'image du produit
   */
  getImageUrl(ligne: LigneReservationResponseDto): string {
    if (ligne.imageProduit) {
      // Si l'image est un chemin relatif, ajouter le base URL du serveur
      if (ligne.imageProduit.startsWith('/') || ligne.imageProduit.startsWith('uploads/')) {
        return `http://localhost:8080${ligne.imageProduit.startsWith('/') ? '' : '/'}${ligne.imageProduit}`;
      }
      // Si c'est déjà une URL complète, la retourner telle quelle
      return ligne.imageProduit;
    }
    // Image placeholder si pas d'image
    return 'https://via.placeholder.com/300x250/C8A882/FFFFFF?text=' + encodeURIComponent(ligne.nomProduit);
  }



  /**
   * Obtenir la classe CSS du badge de statut de livraison
   */
  getStatutLivraisonBadgeClass(statut: StatutLivraison | undefined): string {
    if (!statut) return 'badge-secondary';

    const badges: Record<StatutLivraison, string> = {
      'NOT_TODAY': 'badge-secondary',
      'EN_ATTENTE': 'badge-warning',
      'EN_COURS': 'badge-info',
      'LIVREE': 'badge-success',
      'RETOUR': 'badge-primary',
      'RETOUR_PARTIEL': 'badge-warning',
      'RETOURNEE': 'badge-success',
      'ANNULEE': 'badge-danger'
    };

    return badges[statut] || 'badge-secondary';
  }

  private declencherGuideSiPremierUsage(): void {
    if (!this.guideDejaTente && this.isClient()) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideReservationDetails(false);
        this.afficherPulseGuide.set(false);
      }, 450);
    }
  }

  peutModifierLigne(ligne: LigneReservationResponseDto): boolean {
    if (!this.peutModifier()) return false;
    const statutsLigneBloques = ['EN_COURS', 'LIVREE', 'RETOUR', 'RETOUR_PARTIEL', 'RETOURNEE'];
    return !ligne.statutLivraisonLigne || !statutsLigneBloques.includes(ligne.statutLivraisonLigne);
  }

  private isAdminOuManager(): boolean {
    return this.storage.isAdmin() || this.storage.hasRole('MANAGER');
  }

  private estDejaLivreeOuRetournee(res: ReservationResponseDto): boolean {
    const statutsBloques = ['LIVREE', 'RETOUR', 'RETOUR_PARTIEL', 'RETOURNEE', 'ANNULEE'];
    return !!res.statutLivraisonRes && statutsBloques.includes(res.statutLivraisonRes);
  }

  /**
   * Indique si la réservation bénéficie actuellement d'une remise globale
   */
  aUneRemiseActive(): boolean {
    const res = this.reservation();
    if (!res) return false;
    return (res.remiseMontant != null && res.remiseMontant > 0)
      || (res.remisePourcentage != null && res.remisePourcentage > 0);
  }

  /**
   * Retourne le libellé lisible de la remise active (ex: "25.00 DT" ou "10%")
   */
  getLibelleRemise(): string {
    const res = this.reservation();
    if (!res) return '';
    if (res.remiseMontant != null && res.remiseMontant > 0) {
      return `${res.remiseMontant.toFixed(2)} DT`;
    }
    if (res.remisePourcentage != null && res.remisePourcentage > 0) {
      return `${res.remisePourcentage}%`;
    }
    return '';
  }

  /**
   * Détecte en direct dans la modale d'édition si la nouvelle quantité ou durée
   * fait baisser le montant brut (ce qui déclenchera l'annulation de la remise)
   */
  editionVaAnnulerRemise(): boolean {
    if (!this.aUneRemiseActive()) return false;
    const ligne = this.ligneSelectionnee();
    const form = this.formulaireLigne();
    if (!ligne || !form.dateDebut || !form.dateFin || form.dateDebut > form.dateFin) {
      return false;
    }

    const anciensJours = this.calculerJours(ligne.dateDebut, ligne.dateFin);
    const nouveauxJours = this.calculerJours(form.dateDebut, form.dateFin);

    const ancienSousTotal = ligne.quantite * ligne.prixUnitaire * anciensJours;
    const nouveauSousTotal = (form.quantite || 0) * ligne.prixUnitaire * nouveauxJours;

    return nouveauSousTotal < (ancienSousTotal - 0.01);
  }

  /**
   * Détecte en direct dans la modale de modification de dates si la durée diminue
   */
  modifDatesVaAnnulerRemise(): boolean {
    if (!this.aUneRemiseActive()) return false;
    const ligne = this.ligneSelectionnee();
    const debut = this.nouvelleDateDebut();
    const fin = this.nouvelleDateFin();
    if (!ligne || !debut || !fin || debut > fin) {
      return false;
    }

    const anciensJours = this.calculerJours(ligne.dateDebut, ligne.dateFin);
    const nouveauxJours = this.calculerJours(debut, fin);
    return nouveauxJours < anciensJours;
  }

  private estAvantJourJ(dateDebutStr: string): boolean {
    const aujourdhui = new Date();
    aujourdhui.setHours(0, 0, 0, 0);

    const dateDebut = new Date(dateDebutStr);
    dateDebut.setHours(0, 0, 0, 0);

    return dateDebut > aujourdhui;
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideReservationDetails(true);
  }
}
