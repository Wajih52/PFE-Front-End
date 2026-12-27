import {
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ToastrService } from 'ngx-toastr';
import { ProduitAvisPublicComponent } from '../produit-avis-public/produit-avis-public.component';
import { AiRecommendationWidgetComponent } from '../ai-Recommendation/Components/ai-recommendation-widget/ai-recommendation-widget.component';
import { FooterComponent } from '../../../shared/footer/footer.component';
import { ProduitService } from '../../../services/produit.service';
import { PanierService } from '../../../services/panier.service';
import { OnboardingTourService } from '../../../services/onboarding-tour.service';
import { Categorie, ProduitResponse, StatutProduit } from '../../../core/models';
import { variables } from '../../../core/environement/variables';

export type RaccourciPeriode = 'aujourdhui' | 'demain' | 'weekend' | '3jours';

@Component({
  selector: 'app-catalogue-list',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterLink,
    ProduitAvisPublicComponent,
    FooterComponent,
    AiRecommendationWidgetComponent
  ],
  templateUrl: './catalogue-list.component.html',
  styleUrls: ['./catalogue-list.component.scss']
})
export class CatalogueListComponent implements OnInit, OnDestroy {
  private produitService = inject(ProduitService);
  private panierService = inject(PanierService);
  private router = inject(Router);
  private toastr = inject(ToastrService);
  private onboardingTour = inject(OnboardingTourService);
  private platformId = inject(PLATFORM_ID);

  private guideDejaTente = false;
  private requeteCatalogueId = 0;

  // Dates de location (format YYYY-MM-DD)
  dateDebutLocation = '';
  dateFinLocation = '';
  minDate: string;

  // État du catalogue
  produits = signal<ProduitResponse[]>([]);
  private tousProduitsPeriode = signal<ProduitResponse[]>([]);
  isLoading = signal<boolean>(true);
  errorMessage = signal<string>('');

  // Disponibilités temps réel par produit
  disponibilites = signal(new Map<number,number>());
  disponibilitesEnErreur = signal<Set<number>>(new Set());

  // Filtres & tri
  categorieSelectionnee = signal<Categorie | null>(null);
  rechercheNom = signal<string>('');
  prixMin = signal<number | null>(null);
  prixMax = signal<number | null>(null);
  uniquementDisponibles = signal<boolean>(false);
  triSelectionne = signal<string>('');

  // Interface & modale
  filtresMobilesOuverts = signal<boolean>(false);
  showProduitModal = signal<boolean>(false);
  produitSelectionne = signal<ProduitResponse | null>(null);
  quantiteModal = signal<number>(1);
  ajoutEnCoursId = signal<number | null>(null);
  afficherPulseGuide = signal<boolean>(false);

  // Skeletons pendant le chargement
  readonly skeletons = [1, 2, 3, 4, 5, 6];

  // Catégories disponibles
  readonly categories: Categorie[] = [
    Categorie.LUMIERE,
    Categorie.MOBILIER,
    Categorie.DECORATION,
    Categorie.ACCESSOIRES,
    Categorie.STRUCTURE,
    Categorie.SONORISATION,
    Categorie.MATERIEL_RESTAURATION
  ];

  // État panier (réactif)
  totalPanier = this.panierService.totalArticles;
  nombreProduits = this.panierService.nombreProduits;
  montantPanier = this.panierService.montantTotal;

  // Date minimale pour les sélecteurs
  dateMin = computed(() => this.formatDateForInput(new Date()));

  // Comptage des produits par catégorie (basé sur la dernière liste complète de la période)
  compteursCategories = computed(() => {
    const map = new Map<Categorie, number>();
    for (const p of this.tousProduitsPeriode()) {
      map.set(p.categorieProduit, (map.get(p.categorieProduit) ?? 0) + 1);
    }
    return map;
  });

  // Indicateur de filtres actifs
  nombreFiltresActifs = computed<number>(() => {
    let count = 0;
    if (this.rechercheNom().trim()) count++;
    if (this.categorieSelectionnee() !== null) count++;
    if (this.prixMin() !== null) count++;
    if (this.prixMax() !== null) count++;
    if (this.uniquementDisponibles()) count++;
    if (this.triSelectionne() !== '') count++;
    return count;
  });

  hasFiltresActifs = computed<boolean>(() => this.nombreFiltresActifs() > 0);

  // Liste filtrée & triée
  produitsFiltres = computed<ProduitResponse[]>(() => {
    // 1. Sécurité : ne garder que les produits ACTIFS
    let liste = this.produits().filter(p => p.statutProduit === StatutProduit.ACTIF);

    // 2. Filtre par nom ou description
    const recherche = this.rechercheNom().trim().toLowerCase();
    if (recherche) {
      liste = liste.filter(
        p =>
          p.nomProduit.toLowerCase().includes(recherche) ||
          (p.descriptionProduit && p.descriptionProduit.toLowerCase().includes(recherche))
      );
    }

    // 3. Filtre par catégorie
    if (this.categorieSelectionnee()) {
      liste = liste.filter(p => p.categorieProduit === this.categorieSelectionnee());
    }

    // 4. Filtre par tranche de prix
    if (this.prixMin() !== null) {
      liste = liste.filter(p => p.prixUnitaire >= this.prixMin()!);
    }
    if (this.prixMax() !== null) {
      liste = liste.filter(p => p.prixUnitaire <= this.prixMax()!);
    }

    // 5. Filtre « Disponibles uniquement »
    if (this.uniquementDisponibles()) {
      const dispos = this.disponibilites();
      liste = liste.filter(p => {
        const qte = dispos.get(p.idProduit);
        return qte === undefined || qte > 0;
      });
    }

    // 6. Tri
    return this.trierListe(liste);
  });

  constructor() {
    this.minDate = this.formatDateForInput(new Date());
  }

  ngOnInit(): void {
    this.initialiserDatesParDefaut();
    this.chargerCatalogue();
    this.afficherPulseGuide.set(!this.onboardingTour.aDejaVuGuideCatalogue());
  }

  ngOnDestroy(): void {
    this.definirScrollBody(false);
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showProduitModal()) {
      this.fermerModal();
    }
  }

  // ==================== GESTION DES DATES ====================

  private initialiserDatesParDefaut(): void {
    const aujourdhui = this.formatDateForInput(new Date());
    this.dateDebutLocation = aujourdhui;
    this.dateFinLocation = aujourdhui;
  }

  protected formatDateForInput(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  formatToLocalDate(dateString: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      return dateString;
    }
    const date = new Date(dateString);
    return this.formatDateForInput(date);
  }

  formatDateAffichage(dateString: string): string {
    if (!dateString || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
      return dateString;
    }
    const [year, month, day] = dateString.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  getNombreJours(): number {
    if (!this.dateDebutLocation || !this.dateFinLocation || this.isDateDebutSuperieureDateFin()) {
      return 0;
    }
    const [y1, m1, d1] = this.dateDebutLocation.split('-').map(Number);
    const [y2, m2, d2] = this.dateFinLocation.split('-').map(Number);
    const debut = new Date(y1, m1 - 1, d1);
    const fin = new Date(y2, m2 - 1, d2);
    const diffMs = fin.getTime() - debut.getTime();
    return Math.round(diffMs / (1000 * 60 * 60 * 24)) + 1;
  }

  appliquerRaccourciPeriode(type: RaccourciPeriode): void {
    const debut = new Date();
    debut.setHours(0, 0, 0, 0);
    const fin = new Date(debut);

    switch (type) {
      case 'demain':
        debut.setDate(debut.getDate() + 1);
        fin.setDate(fin.getDate() + 1);
        break;
      case 'weekend': {
        const jourSemaine = debut.getDay(); // 0 = dim, 6 = sam
        if (jourSemaine === 6) {
          fin.setDate(debut.getDate() + 1);
        } else if (jourSemaine !== 0) {
          const joursJusquaSamedi = 6 - jourSemaine;
          debut.setDate(debut.getDate() + joursJusquaSamedi);
          fin.setDate(debut.getDate() + 1);
        }
        break;
      }
      case '3jours':
        fin.setDate(debut.getDate() + 2);
        break;
      case 'aujourdhui':
      default:
        break;
    }

    this.dateDebutLocation = this.formatDateForInput(debut);
    this.dateFinLocation = this.formatDateForInput(fin);
    this.tousProduitsPeriode.set([]);
    this.chargerCatalogue();
  }

  isRaccourciActif(type: RaccourciPeriode): boolean {
    const debut = new Date();
    debut.setHours(0, 0, 0, 0);
    const fin = new Date(debut);

    switch (type) {
      case 'demain':
        debut.setDate(debut.getDate() + 1);
        fin.setDate(fin.getDate() + 1);
        break;
      case 'weekend': {
        const jourSemaine = debut.getDay();
        if (jourSemaine === 6) {
          fin.setDate(debut.getDate() + 1);
        } else if (jourSemaine !== 0) {
          debut.setDate(debut.getDate() + (6 - jourSemaine));
          fin.setDate(debut.getDate() + 1);
        }
        break;
      }
      case '3jours':
        fin.setDate(debut.getDate() + 2);
        break;
      case 'aujourdhui':
      default:
        break;
    }

    return (
      this.dateDebutLocation === this.formatDateForInput(debut) &&
      this.dateFinLocation === this.formatDateForInput(fin)
    );
  }

  onDatesChange(): void {
    if (this.dateDebutLocation && this.dateFinLocation) {
      this.tousProduitsPeriode.set([]);
      this.chargerCatalogue();
    }
  }

  isDateDebutSuperieureDateFin(): boolean {
    if (!this.dateDebutLocation || !this.dateFinLocation) {
      return false;
    }
    return this.dateDebutLocation > this.dateFinLocation;
  }

  // ==================== CHARGEMENT & DISPONIBILITÉS ====================

  chargerCatalogue(): void {
    if (!this.dateDebutLocation || !this.dateFinLocation) {
      this.errorMessage.set('Veuillez sélectionner des dates de location valides.');
      this.produits.set([]);
      this.disponibilites.set(new Map());
      this.disponibilitesEnErreur.set(new Set());
      this.isLoading.set(false);
      return;
    }

    if (this.isDateDebutSuperieureDateFin()) {
      this.errorMessage.set('La date de début doit être antérieure ou égale à la date de fin.');
      this.produits.set([]);
      this.disponibilites.set(new Map());
      this.disponibilitesEnErreur.set(new Set());
      this.isLoading.set(false);
      return;
    }

    const requestId = ++this.requeteCatalogueId;
    this.isLoading.set(true);
    this.errorMessage.set('');
    this.disponibilites.set(new Map());
    this.disponibilitesEnErreur.set(new Set());

    const dateDebut = this.formatToLocalDate(this.dateDebutLocation);
    const dateFin = this.formatToLocalDate(this.dateFinLocation);

    if (this.categorieSelectionnee()) {
      this.produitService
        .searchProduitsAvecPeriode({
          categorie: this.categorieSelectionnee()!,
          dateDebut,
          dateFin
        })
        .subscribe({
          next: (produits) => {
            if (requestId !== this.requeteCatalogueId) return;
            const produitsActifs = (produits || []).filter(
              p => p.statutProduit === StatutProduit.ACTIF
            );
            this.produits.set(produitsActifs);
            produitsActifs.forEach(produit => this.calculerDisponibilite(produit, requestId));
            this.isLoading.set(false);
            this.declencherGuideSiPremierUsage();
          },
          error: (error) => {
            if (requestId !== this.requeteCatalogueId) return;
            console.error('Erreur chargement catalogue:', error);
            this.errorMessage.set('Impossible de charger le catalogue pour le moment.');
            this.isLoading.set(false);
          }
        });
    } else {
      this.produitService.getCatalogueDisponibleSurPeriode(dateDebut, dateFin).subscribe({
        next: (produits) => {
          if (requestId !== this.requeteCatalogueId) return;
          const produitsActifs = (produits || []).filter(
            p => p.statutProduit === StatutProduit.ACTIF
          );
          this.produits.set(produitsActifs);
          this.tousProduitsPeriode.set(produitsActifs);
          produitsActifs.forEach(produit => this.calculerDisponibilite(produit, requestId));
          this.isLoading.set(false);
          this.declencherGuideSiPremierUsage();
        },
        error: (error) => {
          if (requestId !== this.requeteCatalogueId) return;
          console.error('Erreur chargement catalogue:', error);
          this.errorMessage.set('Impossible de charger le catalogue pour le moment.');
          this.isLoading.set(false);
        }
      });
    }
  }

  calculerDisponibilite(produit: ProduitResponse, requestId: number = this.requeteCatalogueId): void {
    if (!this.dateDebutLocation || !this.dateFinLocation) {
      return;
    }

    this.produitService
      .calculerQuantiteDisponibleSurPeriode(
        produit.idProduit,
        this.dateDebutLocation,
        this.dateFinLocation
      )
      .subscribe({
        next: (quantite) => {
          if (requestId !== this.requeteCatalogueId) return;
          const dispos = new Map(this.disponibilites());
          dispos.set(produit.idProduit, quantite);
          this.disponibilites.set(dispos);
        },
        error: (error) => {
          if (requestId !== this.requeteCatalogueId) return;
          console.error('Erreur calcul disponibilité:', error);
          const erreurs = new Set(this.disponibilitesEnErreur());
          erreurs.add(produit.idProduit);
          this.disponibilitesEnErreur.set(erreurs);
        }
      });
  }

  getQuantiteDisponible(idProduit: number): number | null {
    return this.disponibilites().get(idProduit) ?? null;
  }

  estDisponibiliteEnErreur(idProduit: number): boolean {
    return this.disponibilitesEnErreur().has(idProduit);
  }

  estIndisponiblePourPeriode(idProduit: number): boolean {
    const qte = this.getQuantiteDisponible(idProduit);
    return qte !== null && qte === 0;
  }

  estStockLimite(produit: ProduitResponse): boolean {
    const dispo = this.getQuantiteDisponible(produit.idProduit);
    if (dispo === null || dispo <= 0) return false;
    const seuil = produit.seuilCritique ?? 5;
    return dispo <= seuil;
  }

  getQuantiteDansPanier(idProduit: number): number {
    if (!this.dateDebutLocation || !this.dateFinLocation) {
      return 0;
    }
    return this.panierService.getQuantiteProduitDansPanier(
      idProduit,
      this.dateDebutLocation,
      this.dateFinLocation
    );
  }

  getMaxAjoutable(produit: ProduitResponse): number {
    const dispo = this.getQuantiteDisponible(produit.idProduit);
    if (dispo === null || dispo <= 0) return 0;
    return Math.max(0, dispo - this.getQuantiteDansPanier(produit.idProduit));
  }

  // ==================== FILTRES & TRI ====================

  private trierListe(liste: ProduitResponse[]): ProduitResponse[] {
    const tri = this.triSelectionne();
    if (!tri) return liste;

    const copie = [...liste];
    switch (tri) {
      case 'prix-asc':
        return copie.sort((a, b) => a.prixUnitaire - b.prixUnitaire);
      case 'prix-desc':
        return copie.sort((a, b) => b.prixUnitaire - a.prixUnitaire);
      case 'nom-asc':
        return copie.sort((a, b) => a.nomProduit.localeCompare(b.nomProduit, 'fr'));
      case 'nom-desc':
        return copie.sort((a, b) => b.nomProduit.localeCompare(a.nomProduit, 'fr'));
      case 'dispo-desc': {
        const dispos = this.disponibilites();
        return copie.sort(
          (a, b) => (dispos.get(b.idProduit) ?? -1) - (dispos.get(a.idProduit) ?? -1)
        );
      }
      case 'note-desc':
        return copie.sort((a, b) => (b.moyenneNotes ?? 0) - (a.moyenneNotes ?? 0));
      default:
        return copie;
    }
  }

  selectionnerCategorie(categorie: Categorie | null): void {
    if (this.categorieSelectionnee() === categorie) return;
    this.categorieSelectionnee.set(categorie);
    this.chargerCatalogue();
  }

  onPrixMinChange(value: string | number | null): void {
    if (value === '' || value === null || value === undefined) {
      this.prixMin.set(null);
      return;
    }
    const num = Number(value);
    this.prixMin.set(Number.isNaN(num) || num < 0 ? null : num);
  }

  onPrixMaxChange(value: string | number | null): void {
    if (value === '' || value === null || value === undefined) {
      this.prixMax.set(null);
      return;
    }
    const num = Number(value);
    this.prixMax.set(Number.isNaN(num) || num < 0 ? null : num);
  }

  reinitialiserFiltres(): void {
    const categorieEtaitActive = this.categorieSelectionnee() !== null;
    this.rechercheNom.set('');
    this.categorieSelectionnee.set(null);
    this.prixMin.set(null);
    this.prixMax.set(null);
    this.uniquementDisponibles.set(false);
    this.triSelectionne.set('');
    if (categorieEtaitActive || this.produits().length === 0) {
      this.chargerCatalogue();
    }
  }

  toggleFiltresMobiles(): void {
    this.filtresMobilesOuverts.update(v => !v);
  }

  getNombrePourCategorie(categorie: Categorie): number | null {
    if (this.tousProduitsPeriode().length === 0) return null;
    return this.compteursCategories().get(categorie) ?? 0;
  }

  // ==================== MODALE & PANIER ====================

  voirDetails(idProduit: number): void {
    const produit = this.produits().find(p => p.idProduit === idProduit);
    if (produit) {
      this.produitSelectionne.set(produit);
      this.quantiteModal.set(1);
      this.showProduitModal.set(true);
      this.definirScrollBody(true);
    }
  }

  fermerModal(): void {
    this.showProduitModal.set(false);
    this.produitSelectionne.set(null);
    this.quantiteModal.set(1);
    this.definirScrollBody(false);
  }

  private definirScrollBody(bloquer: boolean): void {
    if (isPlatformBrowser(this.platformId)) {
      document.body.style.overflow = bloquer ? 'hidden' : '';
    }
  }

  decrementerQuantiteModal(): void {
    if (this.quantiteModal() > 1) {
      this.quantiteModal.update(q => q - 1);
    }
  }

  incrementerQuantiteModal(produit: ProduitResponse): void {
    const max = this.getMaxAjoutable(produit);
    if (this.quantiteModal() < max) {
      this.quantiteModal.update(q => q + 1);
    }
  }

  onQuantiteModalInput(produit: ProduitResponse, value: string | number): void {
    const max = Math.max(1, this.getMaxAjoutable(produit));
    let qte = parseInt(String(value), 10);
    if (Number.isNaN(qte) || qte < 1) qte = 1;
    if (qte > max) qte = max;
    this.quantiteModal.set(qte);
  }

  peutAjouterAuPanier(produit: ProduitResponse, quantite: number = 1): boolean {
    if (produit.statutProduit !== StatutProduit.ACTIF) {
      return false;
    }
    if (this.ajoutEnCoursId() === produit.idProduit) {
      return false;
    }
    const quantiteDisponible = this.getQuantiteDisponible(produit.idProduit);
    if (quantiteDisponible === null || quantiteDisponible === 0) {
      return false;
    }
    const quantiteDansPanier = this.getQuantiteDansPanier(produit.idProduit);
    return quantiteDansPanier + quantite <= quantiteDisponible;
  }

  getTooltipAjout(produit: ProduitResponse): string {
    if (this.estDisponibiliteEnErreur(produit.idProduit)) {
      return 'Disponibilité non vérifiée';
    }
    const dispo = this.getQuantiteDisponible(produit.idProduit);
    if (dispo === null) return 'Vérification du stock...';
    if (dispo === 0) return 'Indisponible pour ces dates';
    if (this.getQuantiteDansPanier(produit.idProduit) >= dispo) {
      return 'Stock maximum déjà dans votre panier';
    }
    return 'Ajouter au panier';
  }

  ajouterAuPanier(
    produit: ProduitResponse,
    quantite: number = 1,
    fermerSiSucces: boolean = false
  ): void {
    if (!this.dateDebutLocation || !this.dateFinLocation) {
      this.toastr.warning('Veuillez sélectionner des dates de location');
      return;
    }

    const quantiteDisponible = this.getQuantiteDisponible(produit.idProduit);
    if (quantiteDisponible === null || quantiteDisponible === 0) {
      this.toastr.error(
        'Ce produit n\'est pas disponible pour la période sélectionnée',
        'Indisponible'
      );
      return;
    }

    const quantiteDansPanier = this.getQuantiteDansPanier(produit.idProduit);
    if (quantiteDansPanier + quantite > quantiteDisponible) {
      this.toastr.error(
        `Maximum atteint : ${quantiteDisponible} disponible(s), ${quantiteDansPanier} déjà dans le panier`,
        'Stock insuffisant'
      );
      return;
    }

    this.ajoutEnCoursId.set(produit.idProduit);

    this.produitService
      .verifierDisponibiliteSurPeriode(
        produit.idProduit,
        quantiteDansPanier + quantite,
        this.dateDebutLocation,
        this.dateFinLocation
      )
      .subscribe({
        next: (disponibilite) => {
          this.ajoutEnCoursId.set(null);
          if (disponibilite.disponible) {
            this.panierService.ajouterProduit({
              idProduit: produit.idProduit,
              nomProduit: produit.nomProduit,
              quantite,
              prixUnitaire: produit.prixUnitaire,
              dateDebut: this.dateDebutLocation,
              dateFin: this.dateFinLocation,
              imageProduit: produit.imageProduit || '',
              categorie: this.getCategorieLabel(produit.categorieProduit)
            });

            const libelle = quantite > 1 ? `${quantite} × ${produit.nomProduit}` : produit.nomProduit;
            this.toastr.success(`${libelle} ajouté au panier`, 'Ajouté au panier');
            this.quantiteModal.set(1);

            if (fermerSiSucces) {
              this.fermerModal();
            }
          } else {
            this.toastr.error(
              disponibilite.message || 'Produit indisponible pour cette quantité',
              'Stock insuffisant'
            );
          }
        },
        error: (error) => {
          this.ajoutEnCoursId.set(null);
          console.error('Erreur vérification disponibilité:', error);
          this.toastr.error('Impossible de vérifier la disponibilité du produit');
        }
      });
  }

  allerAuPanier(): void {
    this.router.navigate(['/client/panier']);
  }

  // ==================== MÉDIAS & LIBELLÉS ====================

  getImageUrl(produit: ProduitResponse): string {
    if (produit.imageProduit) {
      if (
        produit.imageProduit.startsWith('http://') ||
        produit.imageProduit.startsWith('https://')
      ) {
        return produit.imageProduit;
      }
      const base = variables.apiImg.endsWith('/')
        ? variables.apiImg.slice(0, -1)
        : variables.apiImg;
      const path = produit.imageProduit.startsWith('/')
        ? produit.imageProduit
        : `/${produit.imageProduit}`;
      return `${base}${path}`;
    }
    return `https://placehold.co/600x450/f5efe6/8c6d46?text=${encodeURIComponent(produit.nomProduit)}`;
  }

  onImageError(event: Event): void {
    const target = event.target as HTMLImageElement;
    if (target.dataset['fallbackApplied']) return;
    target.dataset['fallbackApplied'] = 'true';
    target.src = 'https://placehold.co/600x450/f5efe6/8c6d46?text=Elegant+Hive';
  }

  getCategorieLabel(categorie: Categorie): string {
    const labels: Record<Categorie, string> = {
      [Categorie.LUMIERE]: 'Lumière',
      [Categorie.MOBILIER]: 'Mobilier',
      [Categorie.DECORATION]: 'Décoration',
      [Categorie.ACCESSOIRES]: 'Accessoires',
      [Categorie.STRUCTURE]: 'Structure',
      [Categorie.SONORISATION]: 'Sonorisation',
      [Categorie.MATERIEL_RESTAURATION]: 'Matériel de restauration'
    };
    return labels[categorie] ?? categorie.toLowerCase().replace(/_/g, ' ');
  }

  getCategorieIcon(categorie: Categorie): string {
    const icons: Record<Categorie, string> = {
      [Categorie.LUMIERE]: 'lightbulb',
      [Categorie.MOBILIER]: 'chair',
      [Categorie.DECORATION]: 'local_florist',
      [Categorie.ACCESSOIRES]: 'redeem',
      [Categorie.STRUCTURE]: 'foundation',
      [Categorie.SONORISATION]: 'speaker',
      [Categorie.MATERIEL_RESTAURATION]: 'restaurant'
    };
    return icons[categorie] ?? 'category';
  }

  protected readonly Date = Date;

  // ==================== GUIDE INTERACTIF ====================

  private declencherGuideSiPremierUsage(): void {
    if (!this.guideDejaTente) {
      this.guideDejaTente = true;
      setTimeout(() => {
        this.onboardingTour.lancerGuideCatalogue(false);
      }, 450);
    }
  }

  relancerGuide(): void {
    this.afficherPulseGuide.set(false);
    this.onboardingTour.lancerGuideCatalogue(true);
  }
}
