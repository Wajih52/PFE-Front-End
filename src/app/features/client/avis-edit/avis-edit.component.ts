import {
  Component,
  DestroyRef,
  OnInit,
  PLATFORM_ID,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import {
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { of } from 'rxjs';
import { catchError, finalize } from 'rxjs/operators';

import { AvisService } from '../../../services/avis.service';
import { ProduitService } from '../../../services/produit.service';
import { NotificationService } from '../../../services/notification.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import {
  AvisResponseDto,
  AvisUpdateDto,
  StatutAvis
} from '../../../core/models/avis.model';
import { CategorieLabels, ProduitResponse } from '../../../core/models';
import { variables } from '../../../core/environement/variables';

export type EtatPageAvisEdit =
  | 'loading'
  | 'invalid'
  | 'notFound'
  | 'error'
  | 'locked'
  | 'ready'
  | 'success';

interface NoteMetadata {
  label: string;
  desc: string;
}

@Component({
  selector: 'app-avis-edit',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, RouterLink],
  templateUrl: './avis-edit.component.html',
  styleUrl: './avis-edit.component.scss'
})
export class AvisEditComponent implements OnInit {
  private fb = inject(FormBuilder);
  private avisService = inject(AvisService);
  private produitService = inject(ProduitService);
  private notificationService = inject(NotificationService);
  private confirmationService = inject(ConfirmationService);
  private realtimeSync = inject(RealtimeSyncService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  readonly isBrowser = isPlatformBrowser(this.platformId);
  readonly StatutAvis = StatutAvis;
  readonly CategorieLabels = CategorieLabels;
  readonly etoiles = [1, 2, 3, 4, 5];
  readonly maxCommentaireLength = 1000;

  readonly noteLabels: Record<number, NoteMetadata> = {
    1: {
      label: 'Insatisfaisant',
      desc: 'Le matériel ou la prestation n’était pas à la hauteur de vos attentes.'
    },
    2: {
      label: 'Décevant',
      desc: 'Plusieurs points importants mériteraient d’être améliorés.'
    },
    3: {
      label: 'Correct',
      desc: 'Une expérience satisfaisante dans l’ensemble.'
    },
    4: {
      label: 'Très bien',
      desc: 'Prestation soignée et matériel conforme à la commande.'
    },
    5: {
      label: 'Excellent',
      desc: 'Une expérience irréprochable que vous recommandez vivement.'
    }
  };

  readonly suggestionsRapides: string[] = [
    'Matériel propre et conforme aux photos',
    'Livraison ponctuelle',
    'Équipe professionnelle et réactive',
    'Très bon rapport qualité-prix',
    'Installation rapide et soignée'
  ];

  // Formulaire réactif initialisé immédiatement (compatible SSR)
  avisForm: FormGroup = this.fb.group({
    note: [0, [Validators.required, Validators.min(1), Validators.max(5)]],
    commentaire: ['', [Validators.maxLength(this.maxCommentaireLength)]]
  });

  // État principal
  idAvis = 0;
  etatPage = signal<EtatPageAvisEdit>('loading');
  avisActuel = signal<AvisResponseDto | null>(null);
  avisSauvegarde = signal<AvisResponseDto | null>(null);
  produit = signal<ProduitResponse | null>(null);
  imageLoadError = signal<boolean>(false);

  // État du formulaire & interactions
  selectedNote = signal<number>(0);
  hoverNote = signal<number>(0);
  commentaireText = signal<string>('');
  noteErrorShake = signal<boolean>(false);
  submitting = signal<boolean>(false);
  deleting = signal<boolean>(false);

  // Messages & temps réel
  pageErrorMessage = signal<string>('');
  submitError = signal<string>('');
  modereEnDirect = signal<boolean>(false);
  redirectSeconds = signal<number>(0);

  private redirectIntervalId: ReturnType<typeof setInterval> | null = null;
  private shakeTimeoutId: ReturnType<typeof setTimeout> | null = null;

  // =========================================================================
  // ÉTATS CALCULÉS
  // =========================================================================
  readonly noteActive = computed<number>(() => this.hoverNote() || this.selectedNote());

  readonly noteInfo = computed<NoteMetadata | null>(() => {
    const active = this.noteActive();
    return this.noteLabels[active] ?? null;
  });

  readonly commentaireLength = computed<number>(() => this.commentaireText().length);

  readonly seuilCompteurClass = computed<'normal' | 'warning' | 'danger'>(() => {
    const len = this.commentaireLength();
    if (len >= this.maxCommentaireLength) return 'danger';
    if (len >= 850) return 'warning';
    return 'normal';
  });

  readonly noteModifiee = computed<boolean>(() => {
    const avis = this.avisActuel();
    return !!avis && this.selectedNote() !== avis.note;
  });

  readonly commentaireModifie = computed<boolean>(() => {
    const avis = this.avisActuel();
    if (!avis) return false;
    return this.commentaireText().trim() !== (avis.commentaire ?? '').trim();
  });

  readonly aDesModifications = computed<boolean>(() => {
    return this.noteModifiee() || this.commentaireModifie();
  });

  readonly imageProduitUrl = computed<string | null>(() => {
    const imgPath = this.produit()?.imageProduit;
    if (!imgPath || this.imageLoadError()) return null;
    if (imgPath.startsWith('http://') || imgPath.startsWith('https://') || imgPath.startsWith('data:image')) {
      return imgPath;
    }
    const base = variables.apiImg.endsWith('/')
      ? variables.apiImg.slice(0, -1)
      : variables.apiImg;
    const path = imgPath.startsWith('/') ? imgPath : `/${imgPath}`;
    return `${base}${path}`;
  });

  readonly categorieLabel = computed<string | null>(() => {
    const cat = this.produit()?.categorieProduit;
    return cat ? (this.CategorieLabels[cat] ?? cat) : null;
  });

  readonly peutSupprimer = computed<boolean>(() => {
    const avis = this.avisActuel();
    return !!avis && avis.peutEtreSupprime !== false;
  });

  readonly clientInitiales = computed<string>(() => {
    const avis = this.avisActuel();
    const p = (avis?.prenomClient || '').trim().charAt(0).toUpperCase();
    const n = (avis?.nomClient || '').trim().charAt(0).toUpperCase();
    return `${p}${n}` || 'CL';
  });

  readonly nomAuteurApercu = computed<string>(() => {
    const avis = this.avisActuel();
    if (!avis) return 'Vous';
    const prenom = (avis.prenomClient || '').trim();
    const nomInitiale = (avis.nomClient || '').trim().charAt(0);
    if (prenom && nomInitiale) return `${prenom} ${nomInitiale}.`;
    return prenom || 'Client vérifié';
  });

  // =========================================================================
  // CYCLE DE VIE
  // =========================================================================
  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.nettoyerTimers());

    // Synchronisation du signal avec le champ commentaire
    this.avisForm
      .get('commentaire')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(valeur => {
        this.commentaireText.set(typeof valeur === 'string' ? valeur : '');
        if (this.submitError()) {
          this.submitError.set('');
        }
      });

    // Lecture réactive de l'identifiant dans la route
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.nettoyerTimers();
        this.modereEnDirect.set(false);
        this.submitError.set('');
        this.pageErrorMessage.set('');
        this.avisSauvegarde.set(null);

        const rawId = params.get('idAvis');
        const parsedId = rawId ? Number(rawId) : NaN;

        if (!Number.isInteger(parsedId) || parsedId <= 0) {
          this.idAvis = 0;
          this.avisActuel.set(null);
          this.produit.set(null);
          this.etatPage.set('invalid');
          this.pageErrorMessage.set('L’identifiant de l’avis demandé est invalide.');
          return;
        }

        this.idAvis = parsedId;
        this.chargerAvis(false);
      });

    // Synchronisation temps réel si l'avis est modéré ou supprimé pendant l'édition
    this.realtimeSync
      .onModuleUpdate('AVIS')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => {
        if (this.idAvis <= 0 || this.submitting() || this.deleting()) return;
        if (event.entityId && event.entityId !== this.idAvis) return;

        const etat = this.etatPage();
        if (etat === 'ready' || etat === 'locked') {
          this.verifierEtatTempsReel();
        }
      });
  }

  // =========================================================================
  // CHARGEMENT DES DONNÉES
  // =========================================================================
  chargerAvis(silent = false): void {
    if (this.idAvis <= 0) return;

    if (!silent) {
      this.etatPage.set('loading');
      this.pageErrorMessage.set('');
      this.imageLoadError.set(false);
    }

    this.avisService
      .getMesAvis()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          if (!silent) {
            this.etatPage.set('error');
            this.pageErrorMessage.set(
              'Impossible de charger votre avis pour le moment. Vérifiez votre connexion et réessayez.'
            );
          }
          return of(null);
        })
      )
      .subscribe(avisList => {
        if (avisList === null) return;

        const avis = avisList.find(a => a.idAvis === this.idAvis);
        if (!avis) {
          this.avisActuel.set(null);
          this.produit.set(null);
          this.etatPage.set('notFound');
          this.pageErrorMessage.set(
            'Cet avis est introuvable ou ne fait plus partie de votre espace client.'
          );
          return;
        }

        this.appliquerAvisCharge(avis);
        this.chargerProduitEnrichissement(avis.idProduit);
      });
  }

  private verifierEtatTempsReel(): void {
    this.avisService
      .getMesAvis()
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null))
      )
      .subscribe(avisList => {
        if (avisList === null) return;

        const avis = avisList.find(a => a.idAvis === this.idAvis);
        if (!avis) {
          this.etatPage.set('notFound');
          this.pageErrorMessage.set('Cet avis a été supprimé.');
          this.notificationService.info('Cet avis n’est plus disponible.');
          return;
        }

        const estModifiable = this.estAvisModifiable(avis);
        if (!estModifiable && this.etatPage() === 'ready') {
          this.avisActuel.set(avis);
          this.modereEnDirect.set(true);
          this.etatPage.set('locked');
          this.notificationService.warning(
            'Votre avis vient d’être modéré et ne peut plus être modifié.'
          );
          return;
        }

        if (estModifiable && !this.aDesModifications()) {
          this.appliquerAvisCharge(avis);
        }
      });
  }

  private appliquerAvisCharge(avis: AvisResponseDto): void {
    this.avisActuel.set(avis);

    if (!this.estAvisModifiable(avis)) {
      this.etatPage.set('locked');
      return;
    }

    this.selectedNote.set(avis.note);
    this.hoverNote.set(0);
    const commentaireInitial = avis.commentaire || '';
    this.avisForm.reset(
      {
        note: avis.note,
        commentaire: commentaireInitial
      },
      { emitEvent: false }
    );
    this.commentaireText.set(commentaireInitial);
    this.submitError.set('');
    this.etatPage.set('ready');
  }

  private chargerProduitEnrichissement(idProduit: number): void {
    if (!idProduit || this.produit()?.idProduit === idProduit) return;

    this.produitService
      .getProduitById(idProduit)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null))
      )
      .subscribe(prod => {
        if (prod) {
          this.produit.set(prod);
          this.imageLoadError.set(false);
        }
      });
  }

  private estAvisModifiable(avis: AvisResponseDto): boolean {
    return avis.peutEtreModifie ?? avis.statut === StatutAvis.EN_ATTENTE;
  }

  // =========================================================================
  // INTERACTIONS NOTE & COMMENTAIRE
  // =========================================================================
  setNote(note: number): void {
    if (this.etatPage() !== 'ready' || this.submitting() || this.deleting()) return;
    if (note < 1 || note > 5) return;

    this.selectedNote.set(note);
    const noteCtrl = this.avisForm.get('note');
    noteCtrl?.setValue(note);
    noteCtrl?.markAsTouched();
    noteCtrl?.markAsDirty();
    this.submitError.set('');
  }

  onStarKeydown(event: KeyboardEvent, currentStar: number): void {
    if (this.etatPage() !== 'ready' || this.submitting() || this.deleting()) return;

    const base = this.selectedNote() || currentStar;
    let nextNote: number | null = null;

    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        nextNote = Math.min(5, base + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        nextNote = Math.max(1, base - 1);
        break;
      case 'Home':
        nextNote = 1;
        break;
      case 'End':
        nextNote = 5;
        break;
      case '1':
      case '2':
      case '3':
      case '4':
      case '5':
        nextNote = Number(event.key);
        break;
    }

    if (nextNote !== null) {
      event.preventDefault();
      this.setNote(nextNote);
    }
  }

  ajouterSuggestion(phrase: string): void {
    if (this.etatPage() !== 'ready' || this.submitting() || this.deleting()) return;

    const actuel = this.commentaireText().trim();
    if (actuel.toLowerCase().includes(phrase.toLowerCase())) {
      return;
    }

    let nouveauTexte: string;
    if (!actuel) {
      nouveauTexte = `${phrase}.`;
    } else if (/[.!?]$/.test(actuel)) {
      nouveauTexte = `${actuel} ${phrase}.`;
    } else {
      nouveauTexte = `${actuel}. ${phrase}.`;
    }

    if (nouveauTexte.length > this.maxCommentaireLength) {
      this.notificationService.warning(
        `Limite de ${this.maxCommentaireLength} caractères atteinte.`
      );
      return;
    }

    const ctrl = this.avisForm.get('commentaire');
    ctrl?.setValue(nouveauTexte);
    ctrl?.markAsTouched();
    ctrl?.markAsDirty();
  }

  estSuggestionUtilisee(phrase: string): boolean {
    return this.commentaireText().toLowerCase().includes(phrase.toLowerCase());
  }

  effacerCommentaire(): void {
    if (this.etatPage() !== 'ready' || this.submitting() || this.deleting()) return;
    const ctrl = this.avisForm.get('commentaire');
    ctrl?.setValue('');
    ctrl?.markAsTouched();
    ctrl?.markAsDirty();
  }

  reinitialiserModifications(): void {
    const avis = this.avisActuel();
    if (!avis) return;
    this.appliquerAvisCharge(avis);
    this.notificationService.info('Modifications annulées.');
  }

  // Helpers d'état de champ (évite les faux positifs WebStorm sur .touched / .dirty)
  isFieldInvalid(controlName: string): boolean {
    const control = this.avisForm.get(controlName);
    return !!(control && control.invalid && control.touched);
  }

  // =========================================================================
  // SOUMISSION, SUPPRESSION & NAVIGATION
  // =========================================================================
  onSubmit(): void {
    if (this.etatPage() !== 'ready' || this.submitting() || this.deleting()) return;

    this.avisForm.markAllAsTouched();
    this.submitError.set('');

    if (this.avisForm.get('note')?.invalid) {
      this.triggerNoteShake();
      this.submitError.set('Veuillez attribuer une note comprise entre 1 et 5 étoiles.');
      return;
    }

    if (this.avisForm.invalid) {
      this.submitError.set(
        `Votre commentaire ne doit pas dépasser ${this.maxCommentaireLength} caractères.`
      );
      return;
    }

    if (!this.aDesModifications()) {
      this.notificationService.info('Aucune modification détectée sur votre avis.');
      return;
    }

    const commentaireNettoye = this.commentaireText().trim();
    const dto: AvisUpdateDto = {
      idAvis: this.idAvis,
      note: Number(this.avisForm.value.note),
      commentaire: commentaireNettoye.length > 0 ? commentaireNettoye : undefined
    };

    this.submitting.set(true);

    this.avisService
      .modifierAvis(dto)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.submitting.set(false))
      )
      .subscribe({
        next: avisMisAJour => {
          this.avisActuel.set(avisMisAJour);
          this.avisSauvegarde.set(avisMisAJour);
          this.selectedNote.set(avisMisAJour.note);
          const texteFinal = avisMisAJour.commentaire || '';
          this.avisForm.reset(
            {
              note: avisMisAJour.note,
              commentaire: texteFinal
            },
            { emitEvent: false }
          );
          this.commentaireText.set(texteFinal);
          this.etatPage.set('success');
          this.notificationService.success('Votre avis a été mis à jour avec succès.');
          this.demarrerCompteARebours();
        },
        error: err => {
          const message =
            err?.error?.message ||
            'Une erreur est survenue lors de l’enregistrement. Vos modifications ont été conservées.';
          this.submitError.set(message);
          this.notificationService.error(message);

          if (
            typeof message === 'string' &&
            message.toLowerCase().includes('en attente')
          ) {
            this.verifierEtatTempsReel();
          }
        }
      });
  }

  modifierEncore(): void {
    this.nettoyerTimers();
    const saved = this.avisSauvegarde() ?? this.avisActuel();
    if (!saved) {
      this.chargerAvis(false);
      return;
    }
    this.appliquerAvisCharge(saved);
  }

  async supprimerAvis(): Promise<void> {
    const avis = this.avisActuel();
    if (!avis || !this.peutSupprimer() || this.submitting() || this.deleting()) return;

    const nomProduitSafe = this.escapeHtml(avis.nomProduit || 'ce produit');
    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer mon avis',
      message: `Êtes-vous sûr de vouloir supprimer votre avis sur <strong>${nomProduitSafe}</strong> ? Cette action le masquera de votre historique.`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) return;

    this.deleting.set(true);
    this.avisService
      .supprimerAvis(avis.idAvis)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.deleting.set(false))
      )
      .subscribe({
        next: () => {
          this.nettoyerTimers();
          this.notificationService.success('Votre avis a été supprimé.');
          void this.router.navigate(['/client/mes-avis']);
        },
        error: err => {
          this.notificationService.error(
            err?.error?.message || 'Erreur lors de la suppression de l’avis.'
          );
        }
      });
  }

  async goBack(): Promise<void> {
    if (this.etatPage() === 'ready' && this.aDesModifications() && !this.submitting()) {
      const confirmed = await this.confirmationService.confirm({
        title: 'Abandonner les modifications ?',
        message:
          'Vous avez des changements non enregistrés sur cet avis. Voulez-vous vraiment quitter cette page ?',
        confirmText: 'Quitter sans enregistrer',
        cancelText: 'Continuer la modification',
        type: 'warning'
      });

      if (!confirmed) return;
    }

    this.nettoyerTimers();
    void this.router.navigate(['/client/mes-avis']);
  }

  annulerRedirection(): void {
    this.nettoyerTimers();
  }

  onImageError(): void {
    this.imageLoadError.set(true);
  }

  // =========================================================================
  // HELPERS D'AFFICHAGE & UTILITAIRES
  // =========================================================================
  getStatutLabel(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'En attente de modération';
      case StatutAvis.APPROUVE:
        return 'Approuvé';
      case StatutAvis.REJETE:
        return 'Rejeté';
      case StatutAvis.SIGNALE:
        return 'Signalé';
      default:
        return statut;
    }
  }

  getStatutIcon(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'schedule';
      case StatutAvis.APPROUVE:
        return 'verified';
      case StatutAvis.REJETE:
        return 'cancel';
      case StatutAvis.SIGNALE:
        return 'flag';
      default:
        return 'info';
    }
  }

  getStatutClass(statut: StatutAvis): string {
    switch (statut) {
      case StatutAvis.EN_ATTENTE:
        return 'status-pending';
      case StatutAvis.APPROUVE:
        return 'status-approved';
      case StatutAvis.REJETE:
        return 'status-rejected';
      case StatutAvis.SIGNALE:
        return 'status-flagged';
      default:
        return '';
    }
  }

  private demarrerCompteARebours(): void {
    if (!this.isBrowser) return;

    this.nettoyerTimers();
    this.redirectSeconds.set(4);

    this.redirectIntervalId = setInterval(() => {
      const restant = this.redirectSeconds() - 1;
      this.redirectSeconds.set(Math.max(0, restant));
      if (restant <= 0) {
        this.nettoyerTimers();
        void this.router.navigate(['/client/mes-avis']);
      }
    }, 1000);
  }

  private triggerNoteShake(): void {
    if (!this.isBrowser) return;

    this.noteErrorShake.set(false);
    if (this.shakeTimeoutId) {
      clearTimeout(this.shakeTimeoutId);
    }

    requestAnimationFrame(() => {
      this.noteErrorShake.set(true);
      this.shakeTimeoutId = setTimeout(() => {
        this.noteErrorShake.set(false);
      }, 450);
    });
  }

  private nettoyerTimers(): void {
    if (this.redirectIntervalId) {
      clearInterval(this.redirectIntervalId);
      this.redirectIntervalId = null;
    }
    if (this.shakeTimeoutId) {
      clearTimeout(this.shakeTimeoutId);
      this.shakeTimeoutId = null;
    }
    this.redirectSeconds.set(0);
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
