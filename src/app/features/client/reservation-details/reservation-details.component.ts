import {
  Component,
  OnInit,
  HostListener,
  inject,
  signal,
  DestroyRef,
  computed
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';

import { ReservationService } from '../../../services/reservation.service';
import { AuthService } from '../../../core/services/auth.service';
import {
  ReservationResponseDto,
  LigneReservationResponseDto,
  ModifierUneLigneRequestDto,
  DecalerToutesLignesRequestDto,
  StatutReservationLabels,
  LigneReservationRequestDto,
  StatutLivraisonLabels,
  StatutLivraison
} from '../../../core/models/reservation.model';
import { ProduitResponse } from '../../../core/models';
import { LigneReservationService } from '../../../services/ligne-reservation.service';
import { ProduitService } from '../../../services/produit.service';
import { StorageService } from '../../../core/services/storage.service';
import { FactureService } from '../../../services/facture.service';
import {
  FactureResponse,
  isFactureInactive,
  StatutFactureBadgeClasses,
  StatutFactureLabels,
  trierFacturesActivesEnPremier
} from '../../../core/models/facture.model';
import { AvisService } from '../../../services/avis.service';
import { ScrollService } from '../../../services/scroll.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import { variables } from '../../../core/environement/variables';

export interface EtapeCycleVie {
  label: string;
  icon: string;
  state: 'done' | 'active' | 'pending';
}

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
  private factureService = inject(FactureService);
  private avisService = inject(AvisService);
  private authService = inject(AuthService);
  private storage = inject(StorageService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private scrollService = inject(ScrollService);
  private onboardingTour = inject(OnboardingTourService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  // Données principales
  reservation = signal<ReservationResponseDto | null>(null);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');
  successMessage = signal<string>('');
  modalErrorMessage = signal<string>('');

  // Catalogue pour ajout de ligne
  produitsDisponibles = signal<ProduitResponse[]>([]);

  // Avis existants (espace client)
  produitsAvecAvis = signal<Set<number>>(new Set());

  // Factures associées
  factures = signal<FactureResponse[]>([]);
  loadingFactures = signal<boolean>(false);

  // Agrandissement des zones d'observations
  observationAdminEtendue = signal<boolean>(false);
  observationClientEtendue = signal<boolean>(false);
  showObservationAdminModal = signal<boolean>(false);

  // Modales d'action
  showDecalageModal = signal<boolean>(false);
  showModifierLigneModal = signal<boolean>(false);
  showAnnulerModal = signal<boolean>(false);
  showAjouterLigneModal = signal<boolean>(false);
  showEditerLigneModal = signal<boolean>(false);
  showSupprimerLigneModal = signal<boolean>(false);

  // Formulaires modales
  nombreJoursDecalage = signal<number>(0);
  motifDecalage = signal<string>('');

  ligneSelectionnee = signal<LigneReservationResponseDto | null>(null);
  nouvelleDateDebut = signal<string>('');
  nouvelleDateFin = signal<string>('');
  motifModifLigne = signal<string>('');

  motifAnnulation = signal<string>('');

  formulaireLigne = signal<LigneReservationRequestDto>({
    idProduit: 0,
    quantite: 1,
    dateDebut: '',
    dateFin: '',
    observations: ''
  });

  // Recherche parmi les produits réservés
  rechercheProduitReserve = signal<string>('');

  // Référentiels & labels
  readonly statutLabels = StatutReservationLabels;
  readonly statutLivraisonLabels = StatutLivraisonLabels;
  readonly factureStatutLabels = StatutFactureLabels;
  readonly factureBadgeClasses = StatutFactureBadgeClasses;
  readonly isFactureInactive = isFactureInactive;

  idReservation?: number;
  afficherPulseGuide = signal<boolean>(false);
  private guideDejaTente = false;

  // ============================================
  // COMPUTED : POURCENTAGE PAIEMENT & STEPPER
  // ============================================
  readonly pourcentagePaiement = computed<number>(() => {
    const res = this.reservation();
    if (!res) return 0;
    if (res.paiementComplet) return 100;
    const total = res.montantTotal || 0;
    if (total <= 0) return 0;
    const paye = res.montantPaye ?? Math.max(0, total - (res.montantRestant || 0));
    return Math.min(100, Math.max(0, Math.round((paye / total) * 100)));
  });

  readonly etapesCycleVie = computed<EtapeCycleVie[]>(() => {
    const res = this.reservation();
    if (!res || res.statutReservation === 'ANNULE') {
      return [];
    }

    const statutRes = res.statutReservation;
    const statutLiv = res.statutLivraisonRes;

    let currentStep = 0;
    if (statutRes === 'EN_ATTENTE') {
      currentStep = 0;
    } else if (statutRes === 'TERMINE' || statutLiv === 'RETOURNEE') {
      currentStep = 4;
    } else if (
      statutLiv === 'LIVREE' ||
      statutLiv === 'RETOUR' ||
      statutLiv === 'RETOUR_PARTIEL'
    ) {
      currentStep = 3;
    } else if (statutLiv === 'EN_COURS') {
      currentStep = 2;
    } else if (statutRes === 'CONFIRME') {
      currentStep = 1;
    }

    const definitions = [
      { label: res.estDevis ? 'Devis créé' : 'Demande', icon: 'fa-file-alt' },
      { label: 'Confirmée', icon: 'fa-check-circle' },
      { label: 'En livraison', icon: 'fa-truck-moving' },
      { label: 'Livrée', icon: 'fa-box-open' },
      { label: 'Retournée / Clôturée', icon: 'fa-flag-checkered' }
    ];

    return definitions.map((step, index) => ({
      label: step.label,
      icon: step.icon,
      state: index < currentStep ? 'done' : index === currentStep ? 'active' : 'pending'
    }));
  });

  readonly lignesReserveesFiltrees = computed<LigneReservationResponseDto[]>(() => {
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

  readonly aLivraisonLiee = computed<boolean>(() => {
    const res = this.reservation();
    if (!res) return false;
    return (res.lignesReservation || []).some(
      l => l.idLivraison !== null && l.idLivraison !== undefined
    );
  });

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.errorMessage.set('ID de réservation invalide');
      this.isLoading.set(false);
      return;
    }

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

  @HostListener('document:keydown.escape')
  onEscapePress(): void {
    if (
      this.showDecalageModal() ||
      this.showModifierLigneModal() ||
      this.showAnnulerModal() ||
      this.showAjouterLigneModal() ||
      this.showEditerLigneModal() ||
      this.showSupprimerLigneModal() ||
      this.showObservationAdminModal()
    ) {
      this.fermerModals();
    }
  }

  // ============================================
  // CHARGEMENT DES DONNÉES
  // ============================================
  chargerReservation(id: number): void {
    this.isLoading.set(true);
    this.errorMessage.set('');

    this.reservationService.getReservationById(id).subscribe({
      next: (data) => {
        this.reservation.set(data);
        this.isLoading.set(false);
        this.declencherGuideSiPremierUsage();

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

  chargerFactures(silent: boolean = false): void {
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

  // ============================================
  // OBSERVATIONS ADMINISTRATION (AGRANDISSEMENT)
  // ============================================
  toggleObservationAdminEtendue(): void {
    this.observationAdminEtendue.update(val => !val);
  }

  toggleObservationClientEtendue(): void {
    this.observationClientEtendue.update(val => !val);
  }

  ouvrirModalObservationAdmin(): void {
    this.showObservationAdminModal.set(true);
  }

  fermerModalObservationAdmin(): void {
    this.showObservationAdminModal.set(false);
  }

  copierObservationAdmin(): void {
    const texte = this.reservation()?.commentaireAdmin;
    if (!texte) return;
    if (navigator?.clipboard) {
      navigator.clipboard.writeText(texte).then(() => {
        this.toastr.success("Observations de l'administration copiées.");
      });
    }
  }

  // ============================================
  // FACTURES
  // ============================================
  telechargerFacture(facture: FactureResponse): void {
    this.factureService.downloadFacturePdf(facture.idFacture, facture.numeroFacture);
  }

  voirDetailFacture(facture: FactureResponse): void {
    if (this.peutConsulterLivraison()) {
      this.router.navigate(['/admin/factures', facture.idFacture]);
    } else {
      this.router.navigate(['/client/mes-factures', facture.idFacture]);
    }
  }

  getTypeFactureLabel(type: string): string {
    const labels: Record<string, string> = {
      DEVIS: 'Devis',
      PRO_FORMA: 'Pro-forma',
      FINALE: 'Facture Finale'
    };
    return labels[type] || type;
  }

  // ============================================
  // GESTION DES LIGNES : AJOUTER
  // ============================================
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

  updateFormulaireField<K extends keyof LigneReservationRequestDto>(
    field: K,
    value: LigneReservationRequestDto[K]
  ): void {
    this.formulaireLigne.update(current => ({
      ...current,
      [field]: value
    }));
  }

  onDatesChange(): void {
    const formulaire = this.formulaireLigne();
    if (formulaire.dateDebut && formulaire.dateFin && formulaire.dateDebut > formulaire.dateFin) {
      this.modalErrorMessage.set('La date de début est supérieure à la date de fin.');
    } else {
      this.modalErrorMessage.set('');
    }
  }

  ajouterNouvelleLigne(): void {
    const res = this.reservation();
    const formulaire = this.formulaireLigne();
    if (!res) return;

    this.modalErrorMessage.set('');

    if (!formulaire.idProduit || formulaire.idProduit === 0) {
      this.modalErrorMessage.set('Veuillez sélectionner un produit.');
      return;
    }

    if (!formulaire.dateDebut || !formulaire.dateFin) {
      this.modalErrorMessage.set('Les dates de début et de fin sont obligatoires.');
      return;
    }

    if (formulaire.dateDebut > formulaire.dateFin) {
      this.modalErrorMessage.set('La date de début doit être antérieure ou égale à la date de fin.');
      return;
    }

    if (formulaire.quantite < 1) {
      this.modalErrorMessage.set('La quantité doit être au moins 1.');
      return;
    }

    this.ligneReservationService.ajouterLigneReservation(res.idReservation, formulaire).subscribe({
      next: (ligneCree) => {
        this.modalErrorMessage.set('');
        this.successMessage.set(`Ligne "${ligneCree.nomProduit}" ajoutée avec succès !`);
        this.showAjouterLigneModal.set(false);
        setTimeout(() => this.successMessage.set(''), 3500);

        this.chargerReservation(res.idReservation);
        this.chargerFactures(true);
      },
      error: (error) => {
        console.error("Erreur lors de l'ajout:", error);
        this.modalErrorMessage.set(
          error.error?.message || "Impossible d'ajouter la ligne. Vérifiez la disponibilité."
        );
      }
    });
  }

  // ============================================
  // GESTION DES LIGNES : ÉDITER
  // ============================================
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

  enregistrerModificationLigne(): void {
    const ligne = this.ligneSelectionnee();
    const formulaire = this.formulaireLigne();
    if (!ligne) return;

    this.modalErrorMessage.set('');

    if (!formulaire.dateDebut || !formulaire.dateFin) {
      this.modalErrorMessage.set('Les dates sont obligatoires.');
      return;
    }

    if (formulaire.dateDebut > formulaire.dateFin) {
      this.modalErrorMessage.set('La date de début doit être antérieure ou égale à la date de fin.');
      return;
    }

    if (formulaire.quantite < 1) {
      this.modalErrorMessage.set('La quantité doit être au moins 1.');
      return;
    }

    this.ligneReservationService.modifierLigne(ligne.idLigneReservation, formulaire).subscribe({
      next: (ligneModifiee) => {
        this.successMessage.set(`Ligne "${ligneModifiee.nomProduit}" modifiée avec succès !`);
        this.showEditerLigneModal.set(false);
        this.modalErrorMessage.set('');

        const res = this.reservation();
        if (res) this.chargerReservation(res.idReservation);
        this.chargerFactures(true);
        setTimeout(() => this.successMessage.set(''), 3500);
      },
      error: (error) => {
        console.error('Erreur lors de la modification:', error);
        this.modalErrorMessage.set(
          error.error?.message || 'Impossible de modifier la ligne. Vérifiez la disponibilité.'
        );
      }
    });
  }

  // ============================================
  // GESTION DES LIGNES : SUPPRIMER
  // ============================================
  ouvrirModalSupprimerLigne(ligne: LigneReservationResponseDto): void {
    this.ligneSelectionnee.set(ligne);
    this.errorMessage.set('');
    this.modalErrorMessage.set('');
    this.showSupprimerLigneModal.set(true);
  }

  confirmerSuppressionLigne(): void {
    const ligne = this.ligneSelectionnee();
    if (!ligne) return;

    this.modalErrorMessage.set('');

    this.ligneReservationService.supprimerLigne(ligne.idLigneReservation).subscribe({
      next: () => {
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

        setTimeout(() => this.successMessage.set(''), 3500);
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
  ouvrirModalDecalage(): void {
    this.nombreJoursDecalage.set(0);
    this.motifDecalage.set('');
    this.modalErrorMessage.set('');
    this.showDecalageModal.set(true);
  }

  appliquerDecalageRapide(jours: number): void {
    this.nombreJoursDecalage.set(jours);
  }

  decalerToutesLesLignes(): void {
    const reservation = this.reservation();
    if (!reservation) return;

    if (this.nombreJoursDecalage() === 0) {
      this.modalErrorMessage.set('Veuillez indiquer un nombre de jours différent de 0.');
      return;
    }

    if (!this.motifDecalage().trim()) {
      this.modalErrorMessage.set('Veuillez indiquer un motif.');
      return;
    }

    const request: DecalerToutesLignesRequestDto = {
      nombreJours: this.nombreJoursDecalage(),
      motif: this.motifDecalage().trim()
    };

    this.reservationService.decalerToutesLesLignes(reservation.idReservation, request).subscribe({
      next: () => {
        this.successMessage.set(`Dates décalées de ${request.nombreJours} jour(s) avec succès !`);
        this.showDecalageModal.set(false);
        this.chargerReservation(reservation.idReservation);
        this.chargerFactures(true);
        setTimeout(() => this.successMessage.set(''), 3500);
      },
      error: (error) => {
        console.error('Erreur lors du décalage:', error);
        this.modalErrorMessage.set(
          error.error?.message || 'Impossible de décaler les dates. Vérifiez la disponibilité.'
        );
      }
    });
  }

  // ============================================
  // MODIFICATION DES DATES D'UNE LIGNE
  // ============================================
  ouvrirModalModifierLigne(ligne: LigneReservationResponseDto): void {
    this.ligneSelectionnee.set(ligne);
    this.nouvelleDateDebut.set(ligne.dateDebut);
    this.nouvelleDateFin.set(ligne.dateFin);
    this.motifModifLigne.set('');
    this.modalErrorMessage.set('');
    this.showModifierLigneModal.set(true);
  }

  modifierUneLigne(): void {
    const reservation = this.reservation();
    const ligne = this.ligneSelectionnee();
    if (!reservation || !ligne) return;

    if (!this.nouvelleDateDebut() || !this.nouvelleDateFin()) {
      this.modalErrorMessage.set('Veuillez renseigner les deux dates.');
      return;
    }

    if (this.nouvelleDateDebut() > this.nouvelleDateFin()) {
      this.modalErrorMessage.set('La date de début doit être antérieure ou égale à la date de fin.');
      return;
    }

    const request: ModifierUneLigneRequestDto = {
      nouvelleDateDebut: this.nouvelleDateDebut(),
      nouvelleDateFin: this.nouvelleDateFin(),
      motif: this.motifModifLigne()
    };

    this.reservationService
      .modifierUneLigne(reservation.idReservation, ligne.idLigneReservation, request)
      .subscribe({
        next: () => {
          this.successMessage.set(`Dates de "${ligne.nomProduit}" modifiées avec succès !`);
          this.showModifierLigneModal.set(false);
          this.chargerReservation(reservation.idReservation);
          this.chargerFactures(true);
          this.scrollService.scrollToTop();
          setTimeout(() => this.successMessage.set(''), 3500);
        },
        error: (error) => {
          console.error('Erreur lors de la modification:', error);
          this.modalErrorMessage.set(
            error.error?.message || 'Impossible de modifier cette ligne. Vérifiez la disponibilité.'
          );
          this.scrollService.scrollToFirstError();
        }
      });
  }

  // ============================================
  // ANNULATION
  // ============================================
  ouvrirModalAnnuler(): void {
    this.motifAnnulation.set('');
    this.modalErrorMessage.set('');
    this.showAnnulerModal.set(true);
  }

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
        setTimeout(() => {
          this.retourListeCommandes();
        }, 1400);
      },
      error: (error) => {
        console.error("Erreur lors de l'annulation:", error);
        this.modalErrorMessage.set(
          error.error?.message || "Impossible d'annuler la réservation."
        );
      }
    });
  }

  // ============================================
  // AVIS PRODUITS (ESPACE CLIENT)
  // ============================================
  verifierAvisExistants(): void {
    if (!this.idReservation) return;

    this.avisService.getMesAvis().subscribe({
      next: (avis) => {
        const avisCetteReservation = avis.filter(a => a.idReservation === this.idReservation);
        const produitsAvecAvisSet = new Set(avisCetteReservation.map(a => a.idProduit));
        this.produitsAvecAvis.set(produitsAvecAvisSet);
      }
    });
  }

  isClient(): boolean {
    return this.storage.isClient() && !this.peutConsulterLivraison();
  }

  laisserAvis(idProduit: number): void {
    this.router.navigate(['/client/avis/creer', this.idReservation, idProduit]);
  }

  // ============================================
  // RECHERCHE & HELPERS
  // ============================================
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

  fermerModals(): void {
    this.showDecalageModal.set(false);
    this.showModifierLigneModal.set(false);
    this.showAnnulerModal.set(false);
    this.showAjouterLigneModal.set(false);
    this.showEditerLigneModal.set(false);
    this.showSupprimerLigneModal.set(false);
    this.showObservationAdminModal.set(false);
    this.modalErrorMessage.set('');
  }

  peutModifier(): boolean {
    const res = this.reservation();
    if (!res || res.statutReservation === 'ANNULE' || res.statutReservation === 'TERMINE') {
      return false;
    }
    if (this.isAdminOuManager()) {
      return !this.estDejaLivreeOuRetournee(res);
    }
    if (!this.isClient()) {
      return false;
    }
    return (
      (res.statutReservation === 'CONFIRME' || res.statutReservation === 'EN_ATTENTE') &&
      this.estAvantJourJ(res.dateDebut)
    );
  }

  peutAnnuler(): boolean {
    return this.peutModifier();
  }

  peutConsulterLivraison(): boolean {
    return (
      this.storage.isAdmin() ||
      this.storage.hasRole('MANAGER') ||
      this.storage.hasRole('EMPLOYE')
    );
  }

  ouvrirLivraisonLiee(): void {
    if (!this.peutConsulterLivraison()) {
      return;
    }

    const res = this.reservation();
    if (!res) return;

    const lignes = res.lignesReservation || [];
    const idsLivraison = Array.from(
      new Set(
        lignes
          .map(ligne => ligne.idLivraison)
          .filter((id): id is number => id !== null && id !== undefined)
      )
    );

    if (idsLivraison.length === 0) {
      this.toastr.warning(
        "Aucune livraison n'a encore été créée pour cette réservation.",
        'Livraison non planifiée'
      );
      return;
    }

    if (idsLivraison.length === 1) {
      this.router.navigate(['/admin/livraisons', idsLivraison[0]]);
      return;
    }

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
    if (!dateString) return '—';
    const date = new Date(dateString);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'long',
      year: 'numeric'
    });
  }

  formatDateTime(dateString: string): string {
    if (!dateString) return '—';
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
    const res = this.reservation();
    if (this.peutConsulterLivraison()) {
      this.router.navigate(['/admin/reservations']);
    } else if (this.storage.isClient()) {
      this.router.navigate([res?.estDevis ? '/client/mes-devis' : '/client/mes-commandes']);
    } else {
      this.router.navigate(['/home']);
    }
  }

  getImageUrl(ligne: LigneReservationResponseDto): string {
    if (ligne.imageProduit) {
      if (ligne.imageProduit.startsWith('http://') || ligne.imageProduit.startsWith('https://')) {
        return ligne.imageProduit;
      }
      const base = variables.apiImg.endsWith('/')
        ? variables.apiImg.slice(0, -1)
        : variables.apiImg;
      const path = ligne.imageProduit.startsWith('/')
        ? ligne.imageProduit
        : `/${ligne.imageProduit}`;
      return `${base}${path}`;
    }
    return `https://via.placeholder.com/300x250/C8A882/FFFFFF?text=${encodeURIComponent(ligne.nomProduit)}`;
  }

  getStatutLivraisonBadgeClass(statut: StatutLivraison | string | undefined): string {
    if (!statut) return 'badge-secondary';
    const badges: Record<string, string> = {
      NOT_TODAY: 'badge-secondary',
      EN_ATTENTE: 'badge-warning',
      EN_COURS: 'badge-info',
      LIVREE: 'badge-success',
      RETOUR: 'badge-primary',
      RETOUR_PARTIEL: 'badge-warning',
      RETOURNEE: 'badge-success',
      ANNULEE: 'badge-danger'
    };
    return badges[statut] || 'badge-secondary';
  }

  getStatutLivraisonLabel(statut?: string): string {
    if (!statut) return '';
    return this.statutLivraisonLabels[statut as StatutLivraison] || statut;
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

  isAdminOuManager(): boolean {
    return this.storage.isAdmin() || this.storage.hasRole('MANAGER');
  }

  private estDejaLivreeOuRetournee(res: ReservationResponseDto): boolean {
    const statutsBloques = ['LIVREE', 'RETOUR', 'RETOUR_PARTIEL', 'RETOURNEE', 'ANNULEE'];
    return !!res.statutLivraisonRes && statutsBloques.includes(res.statutLivraisonRes);
  }

  aUneRemiseActive(): boolean {
    const res = this.reservation();
    if (!res) return false;
    return (
      (res.remiseMontant != null && res.remiseMontant > 0) ||
      (res.remisePourcentage != null && res.remisePourcentage > 0)
    );
  }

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

    return nouveauSousTotal < ancienSousTotal - 0.01;
  }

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
