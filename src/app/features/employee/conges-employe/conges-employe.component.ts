// src/app/features/employee/conges-employe/conges-employe.component.ts

import {
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormBuilder,
  FormGroup,
  FormsModule,
  ReactiveFormsModule,
  Validators
} from '@angular/forms';
import { RouterModule } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { ToastrService } from 'ngx-toastr';

import { CongeService } from '../../../services/conge.service';
import { NotificationService } from '../../../services/notification.service';
import { AuthService } from '../../../core/services/auth.service';
import { StorageService } from '../../../core/services/storage.service';
import { ConfirmationService } from '../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../core/services/realtime-sync.service';
import {
  DemandeCongeRequest,
  DemandeCongeResponse,
  StatutDemandeConge,
  StatutDemandeCongeLabels
} from '../../../core/models/conge.model';

type ModeAffichage = 'tableau' | 'cartes';
type ColonneTri = 'date' | 'jours' | 'statut';
type RaccourciDuree = '1j' | 'demain' | '3j' | '5j';

interface DetailPeriode {
  ouvrables: number;
  calendaires: number;
  weekends: number;
  invalide: boolean;
}

@Component({
  selector: 'app-conges-employe',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, FormsModule, RouterModule],
  templateUrl: './conges-employe.component.html',
  styleUrl: './conges-employe.component.scss'
})
export class CongesEmployeComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly congeService = inject(CongeService);
  private readonly notificationService = inject(NotificationService);
  private readonly authService = inject(AuthService);
  private readonly storageService = inject(StorageService);
  private readonly confirmationService = inject(ConfirmationService);
  private readonly realtimeSync = inject(RealtimeSyncService);
  private readonly toastr = inject(ToastrService);
  private readonly destroyRef = inject(DestroyRef);

  // Thème dynamique & identité (priorité ADMIN / MANAGER > EMPLOYE)
  userRoles = signal<string[]>([]);
  userDisplayName = signal<string>('');

  readonly isAdmin = computed(() => this.userRoles().includes('ADMIN'));
  readonly isManager = computed(() => this.userRoles().includes('MANAGER'));
  readonly isAdminOuManager = computed(() => this.isAdmin() || this.isManager());
  readonly themeClass = computed(() =>
    this.isAdminOuManager() ? 'theme-admin' : 'theme-employe'
  );

  readonly roleBadgeLabel = computed(() => {
    if (this.isAdmin()) return 'Administration';
    if (this.isManager()) return 'Espace Manager';
    return 'Espace Employé';
  });

  readonly roleBadgeIcon = computed(() => {
    if (this.isAdmin()) return 'shield_person';
    if (this.isManager()) return 'manage_accounts';
    return 'badge';
  });

  readonly realtimeConnecte = computed(() => this.realtimeSync.isConnected());

  // Formulaire & données
  congeForm!: FormGroup;
  mesDemandes = signal<DemandeCongeResponse[]>([]);
  soldeConges = signal<number>(30);

  // Valeurs suivies en Signals pour les calculs dérivés
  dateDebutSelectionnee = signal<string>('');
  dateFinSelectionnee = signal<string>('');
  motifLength = signal<number>(0);

  // États UI
  isLoading = signal<boolean>(true);
  isRefreshing = signal<boolean>(false);
  isSubmitting = signal<boolean>(false);
  erreurChargement = signal<string>('');

  // Filtres, tri, vue et pagination
  statutFiltre = signal<StatutDemandeConge | 'TOUS'>('TOUS');
  rechercheTexte = signal<string>('');
  modeAffichage = signal<ModeAffichage>('tableau');
  triColonne = signal<ColonneTri>('date');
  triOrdre = signal<'asc' | 'desc'>('desc');
  currentPage = signal<number>(1);
  readonly itemsPerPage = 8;

  // Helpers enums
  readonly statutLabels = StatutDemandeCongeLabels;
  readonly StatutDemandeConge = StatutDemandeConge;

  readonly raccourcis: { key: RaccourciDuree; label: string }[] = [
    { key: '1j', label: '1 jour' },
    { key: 'demain', label: 'Demain' },
    { key: '3j', label: '3 j. ouvr.' },
    { key: '5j', label: '5 j. ouvr.' }
  ];

  // Calculs de la période sélectionnée
  readonly detailPeriode = computed<DetailPeriode>(() =>
    this.calculerDetailPeriode(
      this.dateDebutSelectionnee(),
      this.dateFinSelectionnee()
    )
  );

  readonly joursEstimes = computed(() => this.detailPeriode().ouvrables);

  readonly soldeApresDemande = computed(
    () => this.soldeConges() - this.joursEstimes()
  );

  // Détection d'un chevauchement éventuel avec une demande existante non refusée
  readonly chevauchementDemande = computed<DemandeCongeResponse | null>(() => {
    const debut = this.dateDebutSelectionnee();
    const fin = this.dateFinSelectionnee();
    if (!debut || !fin || this.detailPeriode().invalide) return null;

    return (
      this.mesDemandes().find(
        (d) =>
          d.statut !== StatutDemandeConge.REFUSEE &&
          debut <= d.dateFin &&
          fin >= d.dateDebut
      ) || null
    );
  });

  // Compteurs & cumuls KPI
  readonly compteurs = computed(() => {
    const list = this.mesDemandes();
    const enAttenteList = list.filter(
      (d) => d.statut === StatutDemandeConge.EN_ATTENTE
    );
    const accepteesList = list.filter(
      (d) => d.statut === StatutDemandeConge.ACCEPTEE
    );
    const refuseesList = list.filter(
      (d) => d.statut === StatutDemandeConge.REFUSEE
    );

    const sumJours = (items: DemandeCongeResponse[]) =>
      items.reduce((acc, item) => acc + (item.nombreJoursOuvrables || 0), 0);

    return {
      total: list.length,
      enAttente: enAttenteList.length,
      joursEnAttente: sumJours(enAttenteList),
      acceptees: accepteesList.length,
      joursAcceptes: sumJours(accepteesList),
      refusees: refuseesList.length,
      joursRefuses: sumJours(refuseesList)
    };
  });

  readonly soldeProjete = computed(() =>
    Math.max(0, this.soldeConges() - this.compteurs().joursEnAttente)
  );

  readonly quotaReference = computed(() =>
    Math.max(30, this.soldeConges() + this.compteurs().joursAcceptes)
  );

  readonly soldePourcentage = computed(() => {
    const ref = this.quotaReference();
    if (ref <= 0) return 0;
    return Math.min(100, Math.round((this.soldeConges() / ref) * 100));
  });

  readonly filtresActifs = computed(
    () =>
      this.statutFiltre() !== 'TOUS' ||
      this.rechercheTexte().trim().length > 0
  );

  // Historique filtré, trié et paginé
  readonly demandesFiltrees = computed(() => {
    let list = [...this.mesDemandes()];

    const statut = this.statutFiltre();
    if (statut !== 'TOUS') {
      list = list.filter((d) => d.statut === statut);
    }

    const query = this.normalizeSearch(this.rechercheTexte());
    if (query) {
      list = list.filter((d) => {
        const motif = this.normalizeSearch(d.motif || '');
        const debutFr = this.formatDateFr(d.dateDebut);
        const finFr = this.formatDateFr(d.dateFin);
        const label = this.normalizeSearch(this.statutLabels[d.statut] || '');
        return (
          motif.includes(query) ||
          debutFr.includes(query) ||
          finFr.includes(query) ||
          d.dateDebut.includes(query) ||
          d.dateFin.includes(query) ||
          label.includes(query)
        );
      });
    }

    const col = this.triColonne();
    const dir = this.triOrdre() === 'asc' ? 1 : -1;

    list.sort((a, b) => {
      if (col === 'date') {
        return a.dateDebut.localeCompare(b.dateDebut) * dir;
      }
      if (col === 'jours') {
        return (a.nombreJoursOuvrables - b.nombreJoursOuvrables) * dir;
      }
      return (a.statut || '').localeCompare(b.statut || '') * dir;
    });

    return list;
  });

  readonly totalPages = computed(() =>
    Math.max(1, Math.ceil(this.demandesFiltrees().length / this.itemsPerPage))
  );

  readonly demandesPaginees = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    const start = (page - 1) * this.itemsPerPage;
    return this.demandesFiltrees().slice(start, start + this.itemsPerPage);
  });

  readonly debutAffichage = computed(() => {
    if (this.demandesFiltrees().length === 0) return 0;
    const page = Math.min(this.currentPage(), this.totalPages());
    return (page - 1) * this.itemsPerPage + 1;
  });

  readonly finAffichage = computed(() => {
    const page = Math.min(this.currentPage(), this.totalPages());
    return Math.min(page * this.itemsPerPage, this.demandesFiltrees().length);
  });

  constructor() {
    this.syncCurrentUser(this.authService.getCurrentUser());
  }

  ngOnInit(): void {
    this.authService.currentUser$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((user) => this.syncCurrentUser(user));

    this.initForm();
    this.chargerDonnees(false);

    // Rafraîchissement silencieux lors d'une mise à jour temps réel du module POINTAGE
    this.realtimeSync
      .onModuleUpdate('POINTAGE')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (!this.isSubmitting()) {
          this.chargerDonnees(true);
          if (event.message) {
            this.toastr.info(event.message, 'Mise à jour en direct');
          }
        }
      });
  }

  private syncCurrentUser(user: any): void {
    if (!user) {
      this.userRoles.set([]);
      this.userDisplayName.set('');
      return;
    }

    const rawRoles = Array.isArray(user.roles) ? user.roles : [];
    const normalized = rawRoles
      .filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0)
      .map((r: string) => r.trim().toUpperCase().replace(/^ROLE_/, ''));

    this.userRoles.set(normalized);

    const fullName = [user.prenom, user.nom].filter(Boolean).join(' ').trim();
    this.userDisplayName.set(fullName || user.pseudo || '');

    if (typeof user.soldeConges === 'number') {
      this.soldeConges.set(user.soldeConges);
    }
  }

  private initForm(): void {
    const defaultDate = this.formatLocalDate(
      this.prochainJourOuvrable(new Date())
    );

    this.congeForm = this.fb.group({
      dateDebut: [defaultDate, Validators.required],
      dateFin: [defaultDate, Validators.required],
      motif: ['', [Validators.required, Validators.minLength(5), Validators.maxLength(500)]]
    });

    this.dateDebutSelectionnee.set(defaultDate);
    this.dateFinSelectionnee.set(defaultDate);
    this.motifLength.set(0);

    this.congeForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((val) => {
        this.dateDebutSelectionnee.set(val.dateDebut || '');
        this.dateFinSelectionnee.set(val.dateFin || '');
        this.motifLength.set((val.motif || '').length);
      });
  }

  // ==========================================
  // CHARGEMENT DES DONNÉES
  // ==========================================
  chargerDonnees(silent: boolean = false): void {
    if (!silent) {
      this.isLoading.set(true);
    }

    const storedUser = this.storageService.getUser();
    if (
      this.mesDemandes().length === 0 &&
      storedUser &&
      typeof (storedUser as any).soldeConges === 'number'
    ) {
      this.soldeConges.set((storedUser as any).soldeConges);
    }

    this.congeService
      .getMesDemandes()
      .pipe(
        finalize(() => {
          if (!silent) this.isLoading.set(false);
        })
      )
      .subscribe({
        next: (demandes) => {
          const list = demandes || [];
          this.mesDemandes.set(list);
          this.erreurChargement.set('');
          if (list.length > 0 && typeof list[0].soldeCongesRestant === 'number') {
            this.soldeConges.set(list[0].soldeCongesRestant);
          }
        },
        error: (err) => {
          console.error('Erreur chargement demandes de congé:', err);
          if (!silent) {
            this.erreurChargement.set(
              'Impossible de charger vos demandes de congés pour le moment.'
            );
            this.notificationService.error(
              'Erreur lors du chargement de vos demandes',
              3000
            );
          }
        }
      });
  }

  rafraichirTout(): void {
    if (this.isRefreshing()) return;
    this.isRefreshing.set(true);
    this.erreurChargement.set('');
    this.chargerDonnees(true);
    setTimeout(() => this.isRefreshing.set(false), 600);
  }

  // ==========================================
  // ACTIONS FORMULAIRE
  // ==========================================
  appliquerRaccourci(preset: RaccourciDuree): void {
    const today = new Date();
    let debut: Date;
    let fin: Date;

    if (preset === '1j') {
      debut = this.prochainJourOuvrable(today);
      fin = debut;
    } else if (preset === 'demain') {
      const tomorrow = new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() + 1
      );
      debut = this.prochainJourOuvrable(tomorrow);
      fin = debut;
    } else {
      const currentStart = this.parseLocalDate(this.dateDebutSelectionnee());
      const startBase =
        currentStart && currentStart >= this.startOfDay(today)
          ? this.prochainJourOuvrable(currentStart)
          : this.prochainJourOuvrable(today);
      debut = startBase;
      fin = this.ajouterJoursOuvrables(debut, preset === '3j' ? 3 : 5);
    }

    this.congeForm.patchValue({
      dateDebut: this.formatLocalDate(debut),
      dateFin: this.formatLocalDate(fin)
    });
  }

  async soumettreDemande(): Promise<void> {
    if (this.isSubmitting()) return;

    this.congeForm.markAllAsTouched();

    const detail = this.detailPeriode();
    if (this.congeForm.invalid || detail.invalide || detail.ouvrables <= 0) {
      this.notificationService.warning(
        'Veuillez vérifier la période sélectionnée et le motif (min. 5 caractères).',
        3500
      );
      return;
    }

    if (detail.ouvrables > this.soldeConges()) {
      this.notificationService.warning(
        `Solde insuffisant : vous demandez ${detail.ouvrables} jour(s) pour ${this.soldeConges()} disponible(s).`,
        3500
      );
      return;
    }

    const debutVal = this.congeForm.get('dateDebut')?.value as string;
    const finVal = this.congeForm.get('dateFin')?.value as string;
    const motifVal = (this.congeForm.get('motif')?.value as string).trim();

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la demande de congé',
      message: `Souhaitez-vous envoyer une demande du <strong>${this.formatDateFr(debutVal)}</strong> au <strong>${this.formatDateFr(finVal)}</strong> (${detail.ouvrables} jour(s) ouvrable(s)) ?`,
      confirmText: 'Oui, envoyer',
      cancelText: 'Annuler',
      type: 'info'
    });

    if (!confirmed) return;

    const payload: DemandeCongeRequest = {
      dateDebut: debutVal,
      dateFin: finVal,
      motif: motifVal
    };

    this.isSubmitting.set(true);
    this.congeService
      .demanderConge(payload)
      .pipe(finalize(() => this.isSubmitting.set(false)))
      .subscribe({
        next: () => {
          this.notificationService.success(
            'Demande de congé envoyée avec succès !',
            3000
          );
          const nextDefault = this.formatLocalDate(
            this.prochainJourOuvrable(new Date())
          );
          this.congeForm.reset({
            dateDebut: nextDefault,
            dateFin: nextDefault,
            motif: ''
          });
          this.chargerDonnees(true);
          this.currentPage.set(1);
        },
        error: (err) => {
          this.notificationService.error(
            err.error?.message || "Erreur lors de l'envoi de la demande",
            3500
          );
        }
      });
  }

  isFieldInvalid(controlName: string): boolean {
    const control = this.congeForm?.get(controlName);
    return Boolean(control && control.invalid && (control.dirty || control.touched));
  }

  // ==========================================
  // FILTRES, TRI & PAGINATION
  // ==========================================
  filtrerParKpi(statut: StatutDemandeConge | 'TOUS'): void {
    const next = this.statutFiltre() === statut ? 'TOUS' : statut;
    this.statutFiltre.set(next);
    this.currentPage.set(1);

    const section = document.getElementById('historique-conges');
    if (section && next !== 'TOUS') {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  filtrerParStatut(statut: StatutDemandeConge | 'TOUS'): void {
    this.statutFiltre.set(statut);
    this.currentPage.set(1);
  }

  onSearchChange(value: string): void {
    this.rechercheTexte.set(value);
    this.currentPage.set(1);
  }

  reinitialiserFiltres(): void {
    this.statutFiltre.set('TOUS');
    this.rechercheTexte.set('');
    this.currentPage.set(1);
  }

  trierTableau(colonne: ColonneTri): void {
    if (this.triColonne() === colonne) {
      this.triOrdre.set(this.triOrdre() === 'asc' ? 'desc' : 'asc');
    } else {
      this.triColonne.set(colonne);
      this.triOrdre.set(colonne === 'date' ? 'desc' : 'asc');
    }
    this.currentPage.set(1);
  }

  getSortIcon(colonne: ColonneTri): string {
    if (this.triColonne() !== colonne) return 'unfold_more';
    return this.triOrdre() === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }

  changerPage(page: number): void {
    if (page < 1 || page > this.totalPages()) return;
    this.currentPage.set(page);
  }

  // ==========================================
  // HELPERS DATES & AFFICHAGE
  // ==========================================
  getStatutBadgeClass(statut: StatutDemandeConge): string {
    switch (statut) {
      case StatutDemandeConge.ACCEPTEE:
        return 'badge-acceptee';
      case StatutDemandeConge.REFUSEE:
        return 'badge-refusee';
      default:
        return 'badge-attente';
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

  private calculerDetailPeriode(debutStr: string, finStr: string): DetailPeriode {
    const debut = this.parseLocalDate(debutStr);
    const fin = this.parseLocalDate(finStr);
    if (!debut || !fin) {
      return { ouvrables: 0, calendaires: 0, weekends: 0, invalide: false };
    }
    if (fin < debut) {
      return { ouvrables: 0, calendaires: 0, weekends: 0, invalide: true };
    }

    let ouvrables = 0;
    let weekends = 0;
    const cur = new Date(debut.getFullYear(), debut.getMonth(), debut.getDate());
    while (cur <= fin) {
      const day = cur.getDay();
      if (day === 0 || day === 6) {
        weekends++;
      } else {
        ouvrables++;
      }
      cur.setDate(cur.getDate() + 1);
    }

    return {
      ouvrables,
      calendaires: ouvrables + weekends,
      weekends,
      invalide: false
    };
  }

  private parseLocalDate(dateStr: string): Date | null {
    if (!dateStr) return null;
    const parts = dateStr.split('-').map((val) => Number(val));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
      return null;
    }
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  private startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  private prochainJourOuvrable(from: Date): Date {
    const d = this.startOfDay(from);
    while (d.getDay() === 0 || d.getDay() === 6) {
      d.setDate(d.getDate() + 1);
    }
    return d;
  }

  private ajouterJoursOuvrables(start: Date, joursOuvrables: number): Date {
    const d = this.startOfDay(start);
    let restants = Math.max(0, joursOuvrables - 1);
    while (restants > 0) {
      d.setDate(d.getDate() + 1);
      if (d.getDay() !== 0 && d.getDay() !== 6) {
        restants--;
      }
    }
    return d;
  }

  private formatLocalDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private normalizeSearch(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  }
}
