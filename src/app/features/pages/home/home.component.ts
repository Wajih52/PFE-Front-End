import {
  Component,
  OnInit,
  OnDestroy,
  ElementRef,
  HostListener,
  PLATFORM_ID,
  afterNextRender,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { StorageService } from '../../../core/services/storage.service';
import { ImageService } from '../../../core/services/image.service';
import { PanierService } from '../../../services/panier.service';
import { FooterComponent } from '../../../shared/footer/footer.component';
import {
  StatutReclamation,
  TypeReclamation,
  PrioriteReclamation,
  StatutReclamationLabels,
  TypeReclamationLabels,
  PrioriteReclamationLabels
} from '../../../core/models/reclamation.enums';
import { ReclamationService } from '../../../services/reclamation.service';
import {
  ReclamationRequest,
  ReclamationSuiviPublic
} from '../../../core/models/reclamation.model';
import { variables } from '../../../core/environement/variables';

interface Service {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  image: string;
  icon: string;
  badge?: string;
}

interface FeaturedProduct {
  id: number;
  name: string;
  category: string;
  image: string;
  price: string;
  tag?: string;
}

interface ProcessStep {
  number: string;
  icon: string;
  title: string;
  description: string;
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, FooterComponent],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss']
})
export class HomeComponent implements OnInit, OnDestroy {
  private router = inject(Router);
  private storage = inject(StorageService);
  private imageService = inject(ImageService);
  private panierService = inject(PanierService);
  private platformId = inject(PLATFORM_ID);
  private reclamationService = inject(ReclamationService);
  private elementRef = inject(ElementRef);

  totalPanier = this.panierService.totalArticles;
  isAuthenticated = false;
  userName: string | null = null;

  // Enums & libellés exposés au template
  readonly StatutReclamation = StatutReclamation;
  readonly statutLabels = StatutReclamationLabels;
  readonly typeLabels = TypeReclamationLabels;
  readonly prioriteLabels = PrioriteReclamationLabels;

  // Barre de progression de lecture & compteurs animés
  scrollProgress = signal<number>(0);
  animatedStats = signal({
    annees: 15,
    evenements: 500,
    satisfaction: 100
  });

  // Services interactifs (4 univers -> /services/:id)
  services: Service[] = [
    {
      id: 'mariages',
      title: 'Mariages',
      subtitle: 'Scénographie & Prestige',
      description:
        'Des célébrations inoubliables avec une décoration élégante, mobilier raffiné et mise en lumière sur mesure.',
      image: 'assets/images/image-mariage.jpg',
      icon: 'favorite',
      badge: 'Signature'
    },
    {
      id: 'anniversaires',
      title: 'Anniversaires',
      subtitle: 'Ambiance & Créativité',
      description:
        'Fêtez vos moments spéciaux avec style grâce à nos compositions lounge, arches et accessoires festifs.',
      image: 'assets/images/image-anniversaire.jpg',
      icon: 'cake'
    },
    {
      id: 'fiancailles',
      title: 'Fiançailles',
      subtitle: 'Romantisme & Raffinement',
      description:
        'Marquez le début de votre histoire avec une soirée intime, florale et chaleureuse.',
      image: 'assets/images/image-fiancaille.jpg',
      icon: 'diamond',
      badge: 'Populaire'
    },
    {
      id: 'evenements-pros',
      title: 'Événements Professionnels',
      subtitle: 'Galas, Séminaires & Lancements',
      description:
        'Des solutions logistiques complètes et modulables pour vos conférences, réceptions et soirées d’entreprise.',
      image: 'assets/images/image-seminaire.jpg',
      icon: 'business_center'
    }
  ];

  // Parcours client en 4 étapes
  processSteps: ProcessStep[] = [
    {
      number: '01',
      icon: 'event_available',
      title: 'Explorez & Vérifiez vos dates',
      description:
        'Parcourez notre catalogue en temps réel et sélectionnez le matériel disponible à la date de votre événement.'
    },
    {
      number: '02',
      icon: 'request_quote',
      title: 'Devis personnalisé instantané',
      description:
        'Composez votre sélection en ligne et recevez une estimation claire adaptée à vos besoins et quantités.'
    },
    {
      number: '03',
      icon: 'verified_user',
      title: 'Validation & Suivi transparent',
      description:
        'Suivez chaque étape de votre dossier, vos factures et vos règlements directement depuis votre espace.'
    },
    {
      number: '04',
      icon: 'local_shipping',
      title: 'Livraison, Installation & Reprise',
      description:
        'Notre équipe assure l’acheminement ponctuel, la mise en place soignée et la reprise après votre réception.'
    }
  ];

  // Pièces maîtresses + filtrage dynamique
  featuredProducts: FeaturedProduct[] = [
    {
      id: 1,
      name: 'Chaise Napoléon Transparente',
      category: 'Mobilier',
      image: 'assets/images/products/chair-napoleon.jpg',
      price: '3.5 TND',
      tag: 'Best-seller'
    },
    {
      id: 2,
      name: 'Table Ronde Élégante',
      category: 'Mobilier',
      image: 'assets/images/table-basse-ronde-plexiglass-transparent.jpg',
      price: '2 TND'
    },
    {
      id: 3,
      name: 'Décoration Florale Premium',
      category: 'Décoration',
      image: 'assets/images/products/decoration.jpg',
      price: '50 TND',
      tag: 'Exclusif'
    },
    {
      id: 4,
      name: 'Éclairage Ambiance',
      category: 'Éclairage',
      image: 'assets/images/products/lighting.jpg',
      price: '25 TND'
    }
  ];

  productCategories = ['TOUS', 'Mobilier', 'Décoration', 'Éclairage'];
  selectedCategory = signal<string>('TOUS');

  filteredProducts = computed(() => {
    const cat = this.selectedCategory();
    if (cat === 'TOUS') {
      return this.featuredProducts;
    }
    return this.featuredProducts.filter(p => p.category === cat);
  });

  // Carrousel Hero
  heroImages = [
    'assets/images/mariage.jpg',
    'assets/images/mariage-2.jpg',
    'assets/images/mariage-3.jpg',
    'assets/images/hero-wedding.jpg'
  ];
  currentHeroIndex = 0;
  private heroCarouselInterval: ReturnType<typeof setInterval> | null = null;
  private statsInterval: ReturnType<typeof setInterval> | null = null;
  private revealObserver?: IntersectionObserver;
  private revealFallbackTimer?: ReturnType<typeof setTimeout>;
  private copyTimer?: ReturnType<typeof setTimeout>;

  // Onglet actif dans la section #contact (Déposer / Suivre)
  contactMode = signal<'deposer' | 'suivre'>('deposer');

  // Formulaire de dépôt (contact / réclamation visiteur)
  formData = {
    nom: '',
    email: '',
    telephone: '',
    message: '',
    typeReclamation: '' as TypeReclamation | '',
    objet: '',
    pieceJointe: ''
  };

  typesReclamation = [
    { value: TypeReclamation.PRODUIT_ENDOMMAGE, label: 'Produit endommagé' },
    { value: TypeReclamation.QUANTITE_MANQUANTE, label: 'Quantité manquante' },
    { value: TypeReclamation.RETARD_LIVRAISON, label: 'Retard de livraison' },
    { value: TypeReclamation.QUALITE_SERVICE, label: 'Qualité du service' },
    { value: TypeReclamation.PRODUIT_NON_CONFORME, label: 'Produit non conforme' },
    { value: TypeReclamation.PROBLEME_RETOUR, label: 'Problème de retour' },
    { value: TypeReclamation.FACTURATION, label: 'Facturation' },
    { value: TypeReclamation.AUTRE, label: 'Autre' }
  ];

  fieldErrors = {
    nom: signal<string>(''),
    email: signal<string>(''),
    telephone: signal<string>(''),
    message: signal<string>(''),
    objet: signal<string>('')
  };

  isSubmitting = signal(false);
  submitSuccess = signal(false);
  submitError = signal<string | null>(null);
  codeReclamation = signal<string | null>(null);
  lastSubmittedEmail = signal<string>('');
  codeCopied = signal(false);

  // Pièce jointe photo (compressée via ImageService)
  selectedFileName = signal<string | null>(null);
  photoError = signal<string | null>(null);
  isCompressingPhoto = signal(false);

  // Formulaire de suivi public (code + email)
  suiviForm = {
    code: '',
    email: ''
  };
  isSearchingSuivi = signal(false);
  suiviError = signal<string | null>(null);
  suiviResult = signal<ReclamationSuiviPublic | null>(null);

  // Lightbox photo
  lightboxUrl = signal<string | null>(null);

  suiviStep = signal<'credentials' | 'otp'>('credentials');
  suiviOtp = '';
  otpInfoMessage = signal<string | null>(null);
  otpCooldown = signal<number>(0);
  otpExpiry = signal<number>(0);

  private otpCooldownTimer?: ReturnType<typeof setInterval>;
  private otpExpiryTimer?: ReturnType<typeof setInterval>;

  constructor() {
    afterNextRender(() => {
      this.checkAuthentication();
      this.animateHeroCounters();
      this.setupScrollReveal();
    });
  }

  ngOnInit(): void {
    if (isPlatformBrowser(this.platformId)) {
      this.checkAuthentication();
      this.startHeroCarousel();
    }
  }

  ngOnDestroy(): void {
    if (isPlatformBrowser(this.platformId)) {
      this.stopHeroCarousel();
      if (this.statsInterval) {
        clearInterval(this.statsInterval);
      }
      if (this.revealFallbackTimer) {
        clearTimeout(this.revealFallbackTimer);
      }
      if (this.copyTimer) {
        clearTimeout(this.copyTimer);
      }
      this.revealObserver?.disconnect();
      this.stopOtpTimers();
    }
  }

  @HostListener('window:scroll')
  onWindowScroll(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const docHeight =
      document.documentElement.scrollHeight - document.documentElement.clientHeight;
    const progress =
      docHeight > 0 ? Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)) : 0;
    this.scrollProgress.set(progress);
    this.revealInViewport();
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.lightboxUrl()) {
      this.closeLightbox();
    }
  }

  // ==================== AUTHENTIFICATION & NAVIGATION ====================

  private checkAuthentication(): void {
    const token = this.storage.getToken();
    this.isAuthenticated = !!token;
    if (this.isAuthenticated) {
      this.userName = this.storage.getUserName();
    }
  }

  selectCategory(category: string): void {
    this.selectedCategory.set(category);
  }

  ouvrirService(id: string): void {
    this.router.navigate(['/services', id]);
  }

  goToCatalogue(): void {
    this.router.navigate(['/client/catalogue']);
  }

  scrollToSection(sectionId: string): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const element = document.getElementById(sectionId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  onImageError(event: Event): void {
    (event.target as HTMLImageElement).src = 'assets/images/placeholder-product.jpg';
  }

  // ==================== ANIMATIONS DYNAMIQUES ====================

  private animateHeroCounters(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.statsInterval) {
      clearInterval(this.statsInterval);
    }

    const duration = 1200;
    const steps = 30;
    const stepTime = duration / steps;
    let currentStep = 0;

    this.animatedStats.set({ annees: 0, evenements: 0, satisfaction: 0 });

    this.statsInterval = setInterval(() => {
      currentStep++;
      const ratio = Math.min(1, currentStep / steps);
      const easeOut = 1 - Math.pow(1 - ratio, 3);

      this.animatedStats.set({
        annees: Math.round(15 * easeOut),
        evenements: Math.round(500 * easeOut),
        satisfaction: Math.round(100 * easeOut)
      });

      if (currentStep >= steps && this.statsInterval) {
        clearInterval(this.statsInterval);
        this.statsInterval = null;
      }
    }, stepTime);
  }

  private setupScrollReveal(): void {
    if (!isPlatformBrowser(this.platformId) || typeof IntersectionObserver === 'undefined') {
      return;
    }
    this.revealObserver?.disconnect();

    const elements = this.elementRef.nativeElement.querySelectorAll('.reveal-on-scroll');
    const triggerBottom = window.innerHeight * 0.98;

    this.revealObserver = new IntersectionObserver(
      entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            entry.target.classList.remove('reveal-pending');
            entry.target.classList.add('is-visible');
            this.revealObserver?.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.01, rootMargin: '0px 0px 60px 0px' }
    );

    elements.forEach((el: Element) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < triggerBottom) {
        el.classList.remove('reveal-pending');
        el.classList.add('is-visible');
      } else {
        el.classList.add('reveal-pending');
        this.revealObserver?.observe(el);
      }
    });

    this.revealFallbackTimer = setTimeout(() => this.revealInViewport(), 300);
  }

  private revealInViewport(): void {
    if (!isPlatformBrowser(this.platformId)) return;
    const pending = this.elementRef.nativeElement.querySelectorAll(
      '.reveal-on-scroll.reveal-pending'
    );
    if (!pending.length) return;

    const triggerBottom = window.innerHeight + 60;
    pending.forEach((el: Element) => {
      const rect = el.getBoundingClientRect();
      if (rect.top < triggerBottom) {
        el.classList.remove('reveal-pending');
        el.classList.add('is-visible');
        this.revealObserver?.unobserve(el);
      }
    });
  }

  // ==================== ONGLETS CONTACT / RÉCLAMATION ====================

  switchContactMode(mode: 'deposer' | 'suivre'): void {
    this.contactMode.set(mode);
    if (mode === 'suivre') {
      this.suiviError.set(null);
    }
  }

  get showObjetField(): boolean {
    return this.formData.typeReclamation === TypeReclamation.AUTRE;
  }

  validateField(fieldName: 'nom' | 'email' | 'telephone' | 'message' | 'objet'): void {
    const value = (this.formData[fieldName] || '').toString().trim();
    switch (fieldName) {
      case 'nom':
        if (!value) {
          this.fieldErrors.nom.set('Le nom est obligatoire');
        } else if (value.length < 2) {
          this.fieldErrors.nom.set('Le nom doit contenir au moins 2 caractères');
        } else {
          this.fieldErrors.nom.set('');
        }
        break;
      case 'email':
        if (!value) {
          this.fieldErrors.email.set("L'email est obligatoire");
        } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
          this.fieldErrors.email.set('Adresse email invalide');
        } else {
          this.fieldErrors.email.set('');
        }
        break;
      case 'telephone':
        if (value && !/^[0-9]{8}$/.test(value)) {
          this.fieldErrors.telephone.set('Le numéro doit contenir 8 chiffres');
        } else {
          this.fieldErrors.telephone.set('');
        }
        break;
      case 'message':
        if (!value) {
          this.fieldErrors.message.set('Le message est obligatoire');
        } else if (value.length < 10) {
          this.fieldErrors.message.set('Le message doit contenir au moins 10 caractères');
        } else {
          this.fieldErrors.message.set('');
        }
        break;
      case 'objet':
        if (this.formData.typeReclamation === TypeReclamation.AUTRE && !value) {
          this.fieldErrors.objet.set('L\'objet est obligatoire pour le type "Autre"');
        } else {
          this.fieldErrors.objet.set('');
        }
        break;
    }
  }

  validateAllFields(): boolean {
    this.validateField('nom');
    this.validateField('email');
    this.validateField('telephone');
    this.validateField('message');
    if (this.formData.typeReclamation === TypeReclamation.AUTRE) {
      this.validateField('objet');
    }
    return (
      !this.fieldErrors.nom() &&
      !this.fieldErrors.email() &&
      !this.fieldErrors.telephone() &&
      !this.fieldErrors.message() &&
      (this.formData.typeReclamation !== TypeReclamation.AUTRE || !this.fieldErrors.objet())
    );
  }

  async onPhotoSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    this.photoError.set(null);

    if (!file.type.startsWith('image/')) {
      this.photoError.set('Veuillez sélectionner un fichier image (JPG, PNG, WebP).');
      input.value = '';
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.photoError.set("L'image ne doit pas dépasser 5 Mo.");
      input.value = '';
      return;
    }

    this.isCompressingPhoto.set(true);
    try {
      const base64 = await this.imageService.compressImage(file);
      this.formData.pieceJointe = base64;
      this.selectedFileName.set(file.name);
    } catch {
      this.photoError.set("Impossible de traiter l'image sélectionnée.");
      this.formData.pieceJointe = '';
      this.selectedFileName.set(null);
    } finally {
      this.isCompressingPhoto.set(false);
    }
  }

  removePhoto(): void {
    this.formData.pieceJointe = '';
    this.selectedFileName.set(null);
    this.photoError.set(null);
  }

  onSubmit(): void {
    if (!this.validateAllFields()) {
      return;
    }
    if (this.isCompressingPhoto()) {
      return;
    }
    this.submitError.set(null);
    this.submitReclamation();
  }

  private submitReclamation(): void {
    this.isSubmitting.set(true);
    this.submitError.set(null);

    const nomTrim = this.formData.nom.trim();
    const emailTrim = this.formData.email.trim();
    const telTrim = this.formData.telephone.trim();
    const msgTrim = this.formData.message.trim();
    const objetLabel =
      this.formData.objet.trim() ||
      this.typesReclamation.find(t => t.value === this.formData.typeReclamation)?.label ||
      'Demande de contact / Réclamation';

    const descriptionAvecNom = nomTrim
      ? `Nom : ${nomTrim}\n\n${msgTrim}`
      : msgTrim;

    const request: ReclamationRequest = {
      objet: objetLabel,
      descriptionReclamation: descriptionAvecNom,
      contactEmail: emailTrim,
      contactTelephone: telTrim || undefined,
      typeReclamation: (this.formData.typeReclamation as TypeReclamation) || TypeReclamation.AUTRE,
      pieceJointe: this.formData.pieceJointe || undefined
    };

    this.reclamationService.creerReclamation(request).subscribe({
      next: response => {
        this.isSubmitting.set(false);
        this.submitSuccess.set(true);
        this.codeReclamation.set(response.codeReclamation);
        this.lastSubmittedEmail.set(emailTrim);
        this.codeCopied.set(false);
        this.resetForm();
      },
      error: error => {
        this.isSubmitting.set(false);
        this.submitError.set(
          error.error?.message || "Une erreur est survenue lors de l'envoi."
        );
        console.error('Erreur réclamation:', error);
      }
    });
  }

  private resetForm(): void {
    this.formData = {
      nom: '',
      email: '',
      telephone: '',
      message: '',
      typeReclamation: '',
      objet: '',
      pieceJointe: ''
    };
    this.selectedFileName.set(null);
    this.photoError.set(null);
    this.fieldErrors.nom.set('');
    this.fieldErrors.email.set('');
    this.fieldErrors.telephone.set('');
    this.fieldErrors.message.set('');
    this.fieldErrors.objet.set('');
  }

  copyCode(code: string): void {
    if (!isPlatformBrowser(this.platformId) || !navigator?.clipboard) return;
    navigator.clipboard.writeText(code).then(() => {
      this.codeCopied.set(true);
      if (this.copyTimer) clearTimeout(this.copyTimer);
      this.copyTimer = setTimeout(() => this.codeCopied.set(false), 2500);
    });
  }

  allerAuSuiviDepuisSucces(): void {
    const code = this.codeReclamation();
    const email = this.lastSubmittedEmail();
    if (code) this.suiviForm.code = code;
    if (email) this.suiviForm.email = email;

    this.suiviStep.set('credentials');
    this.suiviOtp = '';
    this.suiviError.set(null);
    this.otpInfoMessage.set(null);
    this.suiviResult.set(null);
    this.contactMode.set('suivre');
  }
  closeSuccess(): void {
    this.submitSuccess.set(false);
    this.codeReclamation.set(null);
    this.codeCopied.set(false);
  }

  closeError(): void {
    this.submitError.set(null);
  }

  // ==================== SUIVI PUBLIC RÉCLAMATION ====================

  demanderOtp(isResend: boolean = false): void {
    if (this.isSearchingSuivi()) return;
    if (isResend && this.otpCooldown() > 0) return;

    const code = this.suiviForm.code.trim().toUpperCase();
    const email = this.suiviForm.email.trim();
    this.suiviError.set(null);

    if (!code || !email) {
      this.suiviError.set('Veuillez renseigner votre code de suivi et votre adresse e-mail.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      this.suiviError.set('Veuillez saisir une adresse e-mail valide.');
      return;
    }

    this.isSearchingSuivi.set(true);
    if (!isResend) {
      this.suiviResult.set(null);
    }

    this.reclamationService.demanderOtpSuivi(code, email).subscribe({
      next: res => {
        this.isSearchingSuivi.set(false);
        this.suiviOtp = '';
        this.suiviStep.set('otp');
        this.otpInfoMessage.set(res.message);
        this.startCooldownTimer(res.cooldownSeconds || 60);
        this.startExpiryTimer(res.expiresInSeconds || 300);
      },
      error: error => {
        this.isSearchingSuivi.set(false);
        if (error.status === 429 && error.error?.retryAfterSeconds) {
          this.startCooldownTimer(error.error.retryAfterSeconds);
        }
        this.suiviError.set(
          error.error?.message || "Impossible d'envoyer le code de vérification pour le moment."
        );
      }
    });
  }

  verifierOtp(): void {
    if (this.isSearchingSuivi()) return;

    const code = this.suiviForm.code.trim().toUpperCase();
    const email = this.suiviForm.email.trim();
    const otp = this.suiviOtp.trim();
    this.suiviError.set(null);

    if (!/^[0-9]{6}$/.test(otp)) {
      this.suiviError.set('Veuillez saisir les 6 chiffres du code reçu par e-mail.');
      return;
    }

    this.isSearchingSuivi.set(true);
    this.reclamationService.verifierOtpSuivi(code, email, otp).subscribe({
      next: data => {
        this.isSearchingSuivi.set(false);
        this.suiviResult.set(data);
        this.otpInfoMessage.set(null);
        this.stopOtpTimers();
      },
      error: error => {
        this.isSearchingSuivi.set(false);
        this.suiviError.set(
          error.error?.message || 'Code de vérification invalide ou expiré.'
        );
      }
    });
  }

  retourEtapeCredentials(): void {
    this.suiviStep.set('credentials');
    this.suiviOtp = '';
    this.suiviError.set(null);
    this.otpInfoMessage.set(null);
    this.stopOtpTimers();
  }

  resetSuivi(): void {
    this.suiviForm = { code: '', email: '' };
    this.suiviOtp = '';
    this.suiviStep.set('credentials');
    this.suiviResult.set(null);
    this.suiviError.set(null);
    this.otpInfoMessage.set(null);
    this.stopOtpTimers();
  }

  formatTimer(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }

  private startCooldownTimer(seconds: number): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.otpCooldownTimer) clearInterval(this.otpCooldownTimer);
    this.otpCooldown.set(Math.max(0, Math.floor(seconds)));
    this.otpCooldownTimer = setInterval(() => {
      const next = this.otpCooldown() - 1;
      if (next <= 0) {
        this.otpCooldown.set(0);
        clearInterval(this.otpCooldownTimer);
      } else {
        this.otpCooldown.set(next);
      }
    }, 1000);
  }

  private startExpiryTimer(seconds: number): void {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.otpExpiryTimer) clearInterval(this.otpExpiryTimer);
    this.otpExpiry.set(Math.max(0, Math.floor(seconds)));
    this.otpExpiryTimer = setInterval(() => {
      const next = this.otpExpiry() - 1;
      if (next <= 0) {
        this.otpExpiry.set(0);
        clearInterval(this.otpExpiryTimer);
      } else {
        this.otpExpiry.set(next);
      }
    }, 1000);
  }

  private stopOtpTimers(): void {
    if (this.otpCooldownTimer) clearInterval(this.otpCooldownTimer);
    if (this.otpExpiryTimer) clearInterval(this.otpExpiryTimer);
    this.otpCooldown.set(0);
    this.otpExpiry.set(0);
  }



  isStepDone(step: 1 | 2 | 3, statut: StatutReclamation): boolean {
    if (step === 1) return true;
    if (step === 2) {
      return (
        statut === StatutReclamation.EN_COURS ||
        statut === StatutReclamation.RESOLU ||
        statut === StatutReclamation.FERME ||
        statut === StatutReclamation.REJETE
      );
    }
    return (
      statut === StatutReclamation.RESOLU ||
      statut === StatutReclamation.FERME
    );
  }

  isStepRejected(statut: StatutReclamation): boolean {
    return statut === StatutReclamation.REJETE;
  }

  getPieceJointeUrl(path?: string): string {
    if (!path) return '';
    if (path.startsWith('http') || path.startsWith('data:')) return path;
    return `${variables.apiImg}${path.startsWith('/') ? '' : '/'}${path}`;
  }

  openLightbox(url: string): void {
    if (!url) return;
    this.lightboxUrl.set(url);
  }

  closeLightbox(): void {
    this.lightboxUrl.set(null);
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  getStatutClass(statut: StatutReclamation): string {
    const classes: Record<StatutReclamation, string> = {
      [StatutReclamation.EN_ATTENTE]: 'badge-warning',
      [StatutReclamation.EN_COURS]: 'badge-info',
      [StatutReclamation.RESOLU]: 'badge-success',
      [StatutReclamation.REJETE]: 'badge-danger',
      [StatutReclamation.FERME]: 'badge-secondary'
    };
    return classes[statut] || 'badge-secondary';
  }

  getStatutIcon(statut: StatutReclamation): string {
    const icons: Record<StatutReclamation, string> = {
      [StatutReclamation.EN_ATTENTE]: 'hourglass_top',
      [StatutReclamation.EN_COURS]: 'autorenew',
      [StatutReclamation.RESOLU]: 'check_circle',
      [StatutReclamation.REJETE]: 'cancel',
      [StatutReclamation.FERME]: 'lock'
    };
    return icons[statut] || 'info';
  }

  getPrioriteClass(priorite: PrioriteReclamation): string {
    const classes: Record<PrioriteReclamation, string> = {
      [PrioriteReclamation.BASSE]: 'prio-basse',
      [PrioriteReclamation.MOYENNE]: 'prio-moyenne',
      [PrioriteReclamation.HAUTE]: 'prio-haute',
      [PrioriteReclamation.URGENTE]: 'prio-urgente'
    };
    return classes[priorite] || 'prio-moyenne';
  }

  getTypeIcon(type: TypeReclamation): string {
    const icons: Record<TypeReclamation, string> = {
      [TypeReclamation.PRODUIT_ENDOMMAGE]: 'broken_image',
      [TypeReclamation.QUANTITE_MANQUANTE]: 'inventory_2',
      [TypeReclamation.RETARD_LIVRAISON]: 'schedule',
      [TypeReclamation.QUALITE_SERVICE]: 'star_half',
      [TypeReclamation.PRODUIT_NON_CONFORME]: 'report_problem',
      [TypeReclamation.PROBLEME_RETOUR]: 'assignment_return',
      [TypeReclamation.FACTURATION]: 'receipt_long',
      [TypeReclamation.AUTRE]: 'help_outline'
    };
    return icons[type] || 'label';
  }

  // ==================== CARROUSEL HERO ====================

  private startHeroCarousel(): void {
    this.stopHeroCarousel();
    this.heroCarouselInterval = setInterval(() => {
      this.nextHeroSlide();
    }, 5500);
  }

  private stopHeroCarousel(): void {
    if (this.heroCarouselInterval) {
      clearInterval(this.heroCarouselInterval);
      this.heroCarouselInterval = null;
    }
  }

  protected nextHeroSlide(): void {
    this.currentHeroIndex = (this.currentHeroIndex + 1) % this.heroImages.length;
  }

  goToHeroSlide(index: number): void {
    this.currentHeroIndex = index;
    this.restartCarousel();
  }

  prevHeroSlide(): void {
    this.currentHeroIndex =
      (this.currentHeroIndex - 1 + this.heroImages.length) % this.heroImages.length;
    this.restartCarousel();
  }

  pauseCarousel(): void {
    this.stopHeroCarousel();
  }

  resumeCarousel(): void {
    this.restartCarousel();
  }

  private restartCarousel(): void {
    this.stopHeroCarousel();
    this.startHeroCarousel();
  }
}
