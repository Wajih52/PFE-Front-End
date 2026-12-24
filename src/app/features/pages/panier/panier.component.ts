import {
  Component,
  OnInit,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { FooterComponent } from '../../../shared/footer/footer.component';
import { PanierService } from '../../../services/panier.service';
import { ReservationService } from '../../../services/reservation.service';
import { ProduitService } from '../../../services/produit.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { NotificationPersistantService } from '../../../services/notification-persistant.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { LignePanier } from '../../../core/models/panier.model';
import { DevisRequestDto } from '../../../core/models/reservation.model';
import { variables } from '../../../core/environement/variables';

interface DispoLigneState {
  disponible: boolean;
  quantiteMax: number;
  enErreur?: boolean;
}

@Component({
  selector: 'app-panier',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, FooterComponent],
  templateUrl: './panier.component.html',
  styleUrls: ['./panier.component.scss']
})
export class PanierComponent implements OnInit {
  private panierService = inject(PanierService);
  private reservationService = inject(ReservationService);
  private produitService = inject(ProduitService);
  private router = inject(Router);
  private toastr = inject(ToastrService);
  private confirmationService = inject(ConfirmationService);
  private notificationPersist = inject(NotificationPersistantService);
  private onboardingTour = inject(OnboardingTourService);
  private platformId = inject(PLATFORM_ID);

  // État réactif issu de PanierService
  lignes = this.panierService.lignes;
  totalArticles = this.panierService.totalArticles;
  nombreProduits = this.panierService.nombreProduits;
  montantTotal = this.panierService.montantTotal;
  estVide = this.panierService.estVide;

  // États UI locaux
  isCreatingDevis = signal<boolean>(false);
  isCreatingCommande = signal<boolean>(false);
  observations = signal<string>('');
  afficherPulseGuide = signal<boolean>(false);

  // Disponibilité & suivi de vérification PAR LIGNE
  disponibilitesParLigne = signal(new Map<string, DispoLigneState>());
  verificationsEnCours = signal(new Set<string>());

  // Ouverture des champs d'observation par ligne
  observationsOuvertes = signal(new Set<string>());

  // État dérivés pour les alertes et le blocage propre des CTA
  isCheckingDispo = computed<boolean>(() => this.verificationsEnCours().size > 0);

  nombreLignesIndisponibles = computed<number>(() => {
    const dispos = this.disponibilitesParLigne();
    return this.lignes().filter(ligne => {
      const etat = dispos.get(this.getCleUnique(ligne));
      return etat !== undefined && !etat.disponible;
    }).length;
  });

  hasLignesIndisponibles = computed<boolean>(() => this.nombreLignesIndisponibles() > 0);

  isActionEnCours = computed<boolean>(
    () => this.isCreatingDevis() || this.isCreatingCommande()
  );

  peutValider = computed<boolean>(
    () =>
      !this.estVide() &&
      !this.isCheckingDispo() &&
      !this.hasLignesIndisponibles() &&
      !this.isActionEnCours()
  );

  resumePeriode = computed<string>(() => {
    const lignes = this.lignes();
    if (lignes.length === 0) return '—';
    const premiere = lignes[0];
    const memePeriode = lignes.every(
      l => l.dateDebut === premiere.dateDebut && l.dateFin === premiere.dateFin
    );
    if (!memePeriode) return 'Périodes multiples';
    return `${this.formatDateFr(premiere.dateDebut)} → ${this.formatDateFr(premiere.dateFin)}`;
  });

  constructor() {
    if (isPlatformBrowser(this.platformId)) {
      afterNextRender(() => {
        this.initialiserApresHydratation();
      });
    }
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuidePanier());
    }
  }

  private initialiserApresHydratation(): void {
    const savedObservations = this.panierService.getObservations();
    if (savedObservations) {
      this.observations.set(savedObservations);
    }

    // Déplier automatiquement les remarques déjà renseignées
    const ouvertes = new Set<string>();
    for (const ligne of this.lignes()) {
      if (ligne.observations && ligne.observations.trim().length > 0) {
        ouvertes.add(this.getCleUnique(ligne));
      }
    }
    this.observationsOuvertes.set(ouvertes);

    this.verifierDisponibilitesAutomatique();

    setTimeout(() => {
      if (!this.estVide()) {
        this.onboardingTour.lancerGuidePanier(false);
        this.afficherPulseGuide.set(false);
      }
    }, 550);
  }

  verifierDisponibilitesAutomatique(): void {
    const lignes = this.lignes();
    if (lignes.length === 0) {
      this.disponibilitesParLigne.set(new Map());
      this.verificationsEnCours.set(new Set());
      return;
    }

    lignes.forEach(ligne => this.verifierDisponibiliteLigne(ligne));
  }

  private verifierDisponibiliteLigne(ligne: LignePanier): void {
    const cle = this.getCleUnique(ligne);
    const enCours = new Set(this.verificationsEnCours());
    enCours.add(cle);
    this.verificationsEnCours.set(enCours);

    this.produitService
      .verifierDisponibiliteSurPeriode(
        ligne.idProduit,
        ligne.quantite,
        ligne.dateDebut,
        ligne.dateFin
      )
      .subscribe({
        next: disponibilite => {
          const dispos = new Map(this.disponibilitesParLigne());
          dispos.set(cle, {
            disponible: disponibilite.disponible,
            quantiteMax: disponibilite.quantiteDisponible ?? 0,
            enErreur: false
          });
          this.disponibilitesParLigne.set(dispos);
          this.retirerVerificationEnCours(cle);
        },
        error: error => {
          console.error('Erreur vérification disponibilité ligne:', error);
          const dispos = new Map(this.disponibilitesParLigne());
          dispos.set(cle, {
            disponible: false,
            quantiteMax: 0,
            enErreur: true
          });
          this.disponibilitesParLigne.set(dispos);
          this.retirerVerificationEnCours(cle);
        }
      });
  }

  private retirerVerificationEnCours(cle: string): void {
    const enCours = new Set(this.verificationsEnCours());
    enCours.delete(cle);
    this.verificationsEnCours.set(enCours);
  }

  protected getCleUnique(ligne: LignePanier): string {
    return `${ligne.idProduit}-${ligne.dateDebut}-${ligne.dateFin}`;
  }

  getDisponibiliteLigne(ligne: LignePanier): DispoLigneState | undefined {
    return this.disponibilitesParLigne().get(this.getCleUnique(ligne));
  }

  isLigneEnVerification(ligne: LignePanier): boolean {
    return this.verificationsEnCours().has(this.getCleUnique(ligne));
  }

  isLigneDisponible(ligne: LignePanier): boolean {
    const dispo = this.getDisponibiliteLigne(ligne);
    return dispo ? dispo.disponible : true;
  }

  isLigneConfirmeeIndisponible(ligne: LignePanier): boolean {
    const dispo = this.getDisponibiliteLigne(ligne);
    return dispo !== undefined && !dispo.disponible;
  }

  incrementerQuantite(ligne: LignePanier): void {
    const dispo = this.getDisponibiliteLigne(ligne);
    if (!dispo || this.isLigneEnVerification(ligne)) {
      return;
    }

    if (ligne.quantite >= dispo.quantiteMax) {
      this.toastr.warning(
        `Maximum ${dispo.quantiteMax} disponible(s) pour cette période`,
        'Stock limité'
      );
      return;
    }

    this.panierService.modifierQuantite(
      ligne.idProduit,
      ligne.dateDebut,
      ligne.dateFin,
      ligne.quantite + 1
    );
  }

  decrementerQuantite(ligne: LignePanier): void {
    if (ligne.quantite <= 1) {
      this.toastr.warning('La quantité minimale est 1', 'Quantité minimale');
      return;
    }

    this.panierService.modifierQuantite(
      ligne.idProduit,
      ligne.dateDebut,
      ligne.dateFin,
      ligne.quantite - 1
    );
  }

  getQuantiteMax(ligne: LignePanier): number {
    const dispo = this.getDisponibiliteLigne(ligne);
    return dispo && dispo.quantiteMax > 0 ? dispo.quantiteMax : 1;
  }

  onQuantiteInputChange(ligne: LignePanier, event: Event): void {
    const input = event.target as HTMLInputElement;
    const raw = parseInt(input.value, 10);
    if (isNaN(raw)) return;

    let nouvelleQuantite = Math.max(1, raw);
    const quantiteMax = this.getQuantiteMax(ligne);
    if (this.getDisponibiliteLigne(ligne) && nouvelleQuantite > quantiteMax) {
      nouvelleQuantite = quantiteMax;
      input.value = quantiteMax.toString();
      this.toastr.info(
        `Quantité ajustée au maximum disponible (${quantiteMax})`,
        'Stock limité'
      );
    }

    this.panierService.modifierQuantite(
      ligne.idProduit,
      ligne.dateDebut,
      ligne.dateFin,
      nouvelleQuantite
    );
  }

  validerQuantite(ligne: LignePanier, event: Event): void {
    const input = event.target as HTMLInputElement;
    let nouvelleQuantite = parseInt(input.value, 10);

    if (isNaN(nouvelleQuantite) || nouvelleQuantite < 1) {
      nouvelleQuantite = 1;
    }

    const quantiteMax = this.getQuantiteMax(ligne);
    if (this.getDisponibiliteLigne(ligne) && nouvelleQuantite > quantiteMax) {
      nouvelleQuantite = quantiteMax;
      this.toastr.warning(
        `Maximum ${quantiteMax} disponible(s) pour cette période`,
        'Stock limité'
      );
    }

    input.value = nouvelleQuantite.toString();

    if (nouvelleQuantite !== ligne.quantite) {
      this.panierService.modifierQuantite(
        ligne.idProduit,
        ligne.dateDebut,
        ligne.dateFin,
        nouvelleQuantite
      );
    }
  }

  estQuantiteMaximale(ligne: LignePanier): boolean {
    const dispo = this.getDisponibiliteLigne(ligne);
    if (!dispo || !dispo.disponible) {
      return true;
    }
    return ligne.quantite >= dispo.quantiteMax;
  }

  async retirerLigne(ligne: LignePanier): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: `Retirer "${ligne.nomProduit}" ?`,
      message: `Cette ligne (${this.formatDateFr(ligne.dateDebut)} → ${this.formatDateFr(ligne.dateFin)}) sera supprimée de votre panier.`,
      confirmText: 'Retirer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    const cle = this.getCleUnique(ligne);
    this.panierService.supprimerLigne(
      ligne.idProduit,
      ligne.dateDebut,
      ligne.dateFin
    );

    const dispos = new Map(this.disponibilitesParLigne());
    dispos.delete(cle);
    this.disponibilitesParLigne.set(dispos);

    const ouvertes = new Set(this.observationsOuvertes());
    ouvertes.delete(cle);
    this.observationsOuvertes.set(ouvertes);
  }

  async viderPanier(): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: 'Vider tout le panier ?',
      message: 'Tous les articles sélectionnés ainsi que vos observations seront supprimés.',
      confirmText: 'Vider le panier',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.panierService.viderPanier();
    this.panierService.setObservations('');
    this.observations.set('');
    this.disponibilitesParLigne.set(new Map());
    this.verificationsEnCours.set(new Set());
    this.observationsOuvertes.set(new Set());
  }

  isObservationOuverte(ligne: LignePanier): boolean {
    return this.observationsOuvertes().has(this.getCleUnique(ligne));
  }

  toggleObservationLigne(ligne: LignePanier): void {
    const cle = this.getCleUnique(ligne);
    const ouvertes = new Set(this.observationsOuvertes());
    if (ouvertes.has(cle)) {
      ouvertes.delete(cle);
    } else {
      ouvertes.add(cle);
    }
    this.observationsOuvertes.set(ouvertes);
  }

  modifierObservationsLigne(ligne: LignePanier, observations: string): void {
    this.panierService.modifierObservationsLigne(
      ligne.idProduit,
      ligne.dateDebut,
      ligne.dateFin,
      observations
    );
  }

  onObservationsChange(value: string): void {
    this.observations.set(value);
    this.panierService.setObservations(value);
  }

  private construireRequete(validationAutomatique: boolean): DevisRequestDto {
    return {
      lignesReservation: this.lignes().map(ligne => ({
        idProduit: ligne.idProduit,
        quantite: ligne.quantite,
        prixUnitaire: ligne.prixUnitaire,
        dateDebut: ligne.dateDebut,
        dateFin: ligne.dateFin,
        observationsClient: ligne.observations
      })),
      observationsClient: this.observations().trim(),
      validationAutomatique
    };
  }

  private verifierAvantSoumission(): boolean {
    if (this.estVide()) {
      this.toastr.warning('Votre panier est vide', 'Panier vide');
      return false;
    }

    if (this.isCheckingDispo()) {
      this.toastr.info(
        'Vérification des disponibilités en cours, veuillez patienter un instant.',
        'Vérification'
      );
      return false;
    }

    if (this.hasLignesIndisponibles()) {
      this.toastr.error(
        'Certains produits ne sont plus disponibles. Veuillez retirer les lignes indisponibles.',
        'Produits indisponibles'
      );
      return false;
    }

    return true;
  }

  demanderDevis(): void {
    if (!this.verifierAvantSoumission()) return;

    this.isCreatingDevis.set(true);
    const devisRequest = this.construireRequete(false);

    this.reservationService.creerDevis(devisRequest).subscribe({
      next: () => {
        this.toastr.success(
          'Votre demande de devis a bien été envoyée à notre équipe.',
          'Devis créé'
        );
        this.reinitialiserApresSucces();
        this.router.navigate(['/client/mes-devis']);
      },
      error: error => {
        console.error('Erreur création devis:', error);
        this.toastr.error(
          error.error?.message || 'Impossible de créer le devis',
          'Erreur'
        );
        this.isCreatingDevis.set(false);
        this.verifierDisponibilitesAutomatique();
      }
    });
  }

  commanderDirectement(): void {
    if (!this.verifierAvantSoumission()) return;

    this.isCreatingCommande.set(true);
    const devisRequest = this.construireRequete(true);

    this.reservationService.creerDevis(devisRequest).subscribe({
      next: () => {
        this.toastr.success(
          'Votre commande a été confirmée avec succès.',
          'Commande créée'
        );
        this.reinitialiserApresSucces();
        this.router.navigate(['/client/mes-commandes']);
      },
      error: error => {
        console.error('Erreur création Commande:', error);
        this.toastr.error(
          error.error?.message || 'Impossible de créer la commande',
          'Erreur'
        );
        this.isCreatingCommande.set(false);
        this.verifierDisponibilitesAutomatique();
      }
    });
  }

  private reinitialiserApresSucces(): void {
    this.panierService.viderPanier();
    this.panierService.setObservations('');
    this.observations.set('');
    this.disponibilitesParLigne.set(new Map());
    this.observationsOuvertes.set(new Set());
    this.notificationPersist.refreshCount();
    this.isCreatingDevis.set(false);
    this.isCreatingCommande.set(false);
  }

  continuerAchats(): void {
    this.router.navigate(['/client/catalogue']);
  }

  formatDateFr(dateStr: string): string {
    if (!dateStr) return '—';
    const [year, month, day] = dateStr.split('T')[0].split('-').map(Number);
    if (!year || !month || !day) return dateStr;
    const date = new Date(year, month - 1, day);
    return date.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  getImageUrl(ligne: LignePanier): string {
    if (ligne.imageProduit) {
      if (
        ligne.imageProduit.startsWith('http://') ||
        ligne.imageProduit.startsWith('https://')
      ) {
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
    return `https://placehold.co/600x400/f5ede0/8C6D46?text=${encodeURIComponent(
      ligne.nomProduit
    )}`;
  }

  onImageError(event: Event): void {
    const target = event.target as HTMLImageElement;
    if (target.dataset['fallbackApplied']) return;
    target.dataset['fallbackApplied'] = 'true';
    target.src = 'https://placehold.co/600x400/f5ede0/8C6D46?text=Elegant+Hive';
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuidePanier(true);
  }
}
