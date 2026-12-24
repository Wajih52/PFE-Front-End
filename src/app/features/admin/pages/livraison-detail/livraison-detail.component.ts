import { Component, DestroyRef, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { LivraisonService } from '../../../../services/livraison.service';
import { UtilisateurService } from '../../../../services/utilisateur.service';
import {
  AffectationLivraisonRequestDto,
  canMarquerEnCours,
  canMarquerEnRetour,
  canMarquerLivree,
  canModifierLivraison,
  formatDateHeureLivraison,
  LigneLivraisonDto,
  LivraisonResponseDto,
  StatutLivraisonColors,
  StatutLivraisonLabels
} from '../../../../core/models/livraison.model';
import { StatutLivraison } from '../../../../core/models/reservation.model';
import { StatutCompte, UserResponse } from '../../../../core/models';
import { NotificationPersistantService } from '../../../../services/notification-persistant.service';
import { StorageService } from '../../../../core/services/storage.service';
import { ConfirmationService } from '../../../../core/services/confirmation.service';
import { RealtimeSyncService } from '../../../../core/services/realtime-sync.service';

export interface EtapeWorkflow {
  key: string;
  label: string;
  icon: string;
  state: 'done' | 'active' | 'pending';
}

@Component({
  selector: 'app-livraison-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, RouterLink],
  templateUrl: './livraison-detail.component.html',
  styleUrls: ['./livraison-detail.component.scss']
})
export class LivraisonDetailComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private livraisonService = inject(LivraisonService);
  private utilisateurService = inject(UtilisateurService);
  private fb = inject(FormBuilder);
  private notificationPersist = inject(NotificationPersistantService);
  private storage = inject(StorageService);
  private confirmationService = inject(ConfirmationService);
  private realtimeSync = inject(RealtimeSyncService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  livraison = signal<LivraisonResponseDto | null>(null);
  employes = signal<UserResponse[]>([]);
  isLoading = signal<boolean>(true);
  actionEnCours = signal<string | null>(null);
  errorMessage = signal<string>('');

  // Modal d'affectation
  showAffectationModal = signal<boolean>(false);
  affectationForm!: FormGroup;
  submittedAffectation = signal<boolean>(false);

  // Sélection multiple de lignes
  lignesSelectionnees = signal<Set<number>>(new Set());

  readonly statutLabels = StatutLivraisonLabels;
  readonly statutColors = StatutLivraisonColors;
  readonly canModifier = canModifierLivraison;
  readonly canMarquerEnCoursFunc = canMarquerEnCours;
  readonly canMarquerLivreeFunc = canMarquerLivree;
  readonly canMarquerEnRetourFunc = canMarquerEnRetour;
  readonly formatDateHeure = formatDateHeureLivraison;

  /**
   * Progression visuelle du cycle logistique
   */
  etapesWorkflow = computed<EtapeWorkflow[]>(() => {
    const liv = this.livraison();
    if (!liv || liv.statutLivraison === 'ANNULEE') return [];

    const stepMap: Record<StatutLivraison, number> = {
      NOT_TODAY: 0,
      EN_ATTENTE: 0,
      EN_COURS: 1,
      LIVREE: 2,
      RETOUR: 3,
      RETOUR_PARTIEL: 3,
      RETOURNEE: 4,
      ANNULEE: -1
    };

    const current = stepMap[liv.statutLivraison] ?? 0;
    const definitions = [
      { key: 'planifiee', label: 'Planifiée', icon: 'event_available' },
      { key: 'en_cours', label: 'En cours', icon: 'local_shipping' },
      { key: 'livree', label: 'Livrée', icon: 'check_circle' },
      { key: 'retour', label: 'Retour matériel', icon: 'assignment_return' },
      { key: 'retournee', label: 'Clôturée', icon: 'inventory' }
    ];

    return definitions.map((step, index) => ({
      ...step,
      state: index < current ? 'done' : index === current ? 'active' : 'pending'
    }));
  });

  /**
   * Statistiques rapides des lignes de matériel
   */
  statsLignes = computed(() => {
    const lignes = this.livraison()?.lignesReservation || [];
    const totalLignes = lignes.length;
    const livrees = lignes.filter(l => l.statutLivraisonLigne === 'LIVREE').length;
    const enRetour = lignes.filter(l => l.statutLivraisonLigne === 'RETOUR').length;
    const retournees = lignes.filter(l => l.statutLivraisonLigne === 'RETOURNEE').length;
    const enAttente = lignes.filter(
      l =>
        l.statutLivraisonLigne === 'NOT_TODAY' ||
        l.statutLivraisonLigne === 'EN_ATTENTE' ||
        l.statutLivraisonLigne === 'EN_COURS'
    ).length;

    return { totalLignes, livrees, enRetour, retournees, enAttente };
  });

  /**
   * Liste des employés avec indicateur s'ils sont déjà affectés à cette livraison
   */
  employesAvecDisponibilite = computed(() => {
    const affectesIds = new Set(
      (this.livraison()?.affectations || []).map(a => a.idEmploye)
    );
    return this.employes().map(emp => ({
      ...emp,
      dejaAffecte: affectesIds.has(emp.idUtilisateur)
    }));
  });

  ngOnInit(): void {
    this.initAffectationForm();
    this.chargerLivraison();
    this.chargerEmployes();

    this.realtimeSync
      .onModuleUpdate('LIVRAISON')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.chargerLivraison(true));
  }

  initAffectationForm(): void {
    this.affectationForm = this.fb.group({
      idEmploye: ['', Validators.required],
      notes: ['']
    });
  }

  /**
   * Charger la livraison
   */
  chargerLivraison(silent = false): void {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    if (!id) {
      this.errorMessage.set('Identifiant de livraison invalide.');
      this.isLoading.set(false);
      return;
    }

    if (!silent) {
      this.isLoading.set(true);
      this.errorMessage.set('');
    }

    this.livraisonService.getLivraisonById(id).subscribe({
      next: (data) => {
        this.livraison.set(data);
        this.lignesSelectionnees.set(new Set());
        this.isLoading.set(false);
      },
      error: (error) => {
        console.error('Erreur chargement livraison:', error);
        if (!silent) {
          this.errorMessage.set(
            error.error?.message || 'Impossible de charger les détails de cette livraison.'
          );
          this.isLoading.set(false);
        }
      }
    });
  }

  /**
   * Charger les employés actifs éligibles aux tournées
   */
  chargerEmployes(): void {
    this.utilisateurService.getAllUtilisateurs().subscribe({
      next: (users) => {
        const employesFiltres = users.filter(u => {
          const hasEmployeRole = u.roles.some(
            role => role === 'EMPLOYE' || role === 'MANAGER' || role === 'ADMIN'
          );
          return u.etatCompte === StatutCompte.ACTIVE && hasEmployeRole;
        });
        this.employes.set(employesFiltres);
      },
      error: (error) => {
        console.error('Erreur chargement employés:', error);
      }
    });
  }

  /**
   * Démarrer la livraison (EN_COURS)
   */
  async marquerEnCours(): Promise<void> {
    const livraison = this.livraison();
    if (!livraison || !this.canMarquerEnCoursFunc(livraison)) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer la livraison',
      message: `Confirmer le départ de <strong>« ${livraison.titreLivraison} »</strong> ?<br><small>Le statut passera à <strong>En cours</strong> et le client sera notifié.</small>`,
      confirmText: 'Oui, démarrer',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set('marquer-en-cours');
    this.livraisonService.marquerEnCours(livraison.idLivraison).subscribe({
      next: (updated) => {
        this.livraison.set(updated);
        this.toastr.success('La livraison est désormais en cours.', 'Statut mis à jour');
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du démarrage de la livraison.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Marquer toute la livraison comme livrée (LIVREE)
   */
  async marquerLivree(): Promise<void> {
    const livraison = this.livraison();
    if (!livraison || !this.canMarquerLivreeFunc(livraison)) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison complète',
      message: `Confirmer que tout le matériel de <strong>« ${livraison.titreLivraison} »</strong> a bien été remis au client <strong>${livraison.prenomClient} ${livraison.nomClient}</strong> ?`,
      confirmText: 'Oui, tout livrer',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set('marquer-livree');
    this.livraisonService.marquerLivree(livraison.idLivraison).subscribe({
      next: (updated) => {
        this.livraison.set(updated);
        this.annulerSelection();
        this.toastr.success('Livraison marquée comme livrée avec succès.', 'Livraison effectuée');
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la validation de la livraison.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Démarrer le retour de toute la livraison
   */
  async marquerEnRetour(): Promise<void> {
    const livraison = this.livraison();
    if (!livraison || !this.canMarquerEnRetourFunc(livraison)) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Commencer le retour du matériel',
      message: 'Confirmer le début du retour pour <strong>tous les articles livrés</strong> de cette livraison ?',
      confirmText: 'Oui, commencer le retour',
      cancelText: 'Annuler',
      type: 'warning'
    });
    if (!confirmed) return;

    this.actionEnCours.set('marquer-en-retour');
    this.livraisonService.marquerEnRetour(livraison.idLivraison).subscribe({
      next: (updated) => {
        this.livraison.set(updated);
        this.annulerSelection();
        this.toastr.success('Procédure de retour du matériel démarrée.', 'Retour lancé');
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du démarrage du retour.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Télécharger le bon de livraison PDF
   */
  telechargerBonLivraison(): void {
    const livraison = this.livraison();
    if (!livraison) return;
    this.livraisonService.downloadBonLivraison(
      livraison.idLivraison,
      livraison.titreLivraison
    );
  }

  /**
   * Ouvrir / Fermer le modal d'affectation
   */
  ouvrirModalAffectation(): void {
    this.showAffectationModal.set(true);
    this.affectationForm.reset({
      idEmploye: '',
      notes: ''
    });
    this.submittedAffectation.set(false);
  }

  fermerModalAffectation(): void {
    this.showAffectationModal.set(false);
    this.submittedAffectation.set(false);
  }

  affecterEmploye(): void {
    this.submittedAffectation.set(true);
    if (this.affectationForm.invalid) return;

    const livraison = this.livraison();
    if (!livraison) return;

    this.actionEnCours.set('affecter-employe');
    const formValue = this.affectationForm.value;
    const request: AffectationLivraisonRequestDto = {
      idLivraison: livraison.idLivraison,
      idEmploye: Number(formValue.idEmploye),
      notes: formValue.notes?.trim() || undefined
    };

    this.livraisonService.affecterEmploye(request).subscribe({
      next: () => {
        this.toastr.success('Employé affecté à la livraison avec succès.', 'Équipe mise à jour');
        this.fermerModalAffectation();
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || "Erreur lors de l'affectation de l'employé.",
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Retirer une affectation
   */
  async retirerAffectation(idAffectation: number): Promise<void> {
    const confirmed = await this.confirmationService.confirm({
      title: "Retirer l'affectation",
      message: 'Êtes-vous sûr de vouloir retirer cet employé de cette livraison ?',
      confirmText: 'Oui, retirer',
      cancelText: 'Annuler',
      type: 'danger'
    });
    if (!confirmed) return;

    this.actionEnCours.set(`retirer-${idAffectation}`);
    this.livraisonService.retirerEmploye(idAffectation).subscribe({
      next: () => {
        this.toastr.success('Affectation retirée avec succès.', 'Équipe mise à jour');
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du retrait de l’affectation.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Actions individuelles sur une ligne
   */
  async marquerLigneLivree(idLigne: number): Promise<void> {
    if (!this.livraison()) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison de la ligne',
      message: 'Confirmer que ce matériel a bien été remis au client ?',
      confirmText: 'Oui, livrée',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set(`ligne-${idLigne}`);
    this.livraisonService.marquerLigneLivree(idLigne).subscribe({
      next: () => {
        this.toastr.success('Article marqué comme livré.', 'Ligne mise à jour');
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du marquage de la ligne.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  async marquerLigneEnRetour(idLigne: number): Promise<void> {
    if (!this.livraison()) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Démarrer le retour de la ligne',
      message: 'Passer cet article au statut <strong>En retour</strong> ?',
      confirmText: 'Oui, mettre en retour',
      cancelText: 'Annuler',
      type: 'warning'
    });
    if (!confirmed) return;

    this.actionEnCours.set(`ligne-${idLigne}`);
    this.livraisonService.marquerLigneEnRetour(idLigne).subscribe({
      next: () => {
        this.toastr.success('Article passé en retour.', 'Retour enregistré');
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du passage en retour.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  async marquerLigneRetournee(idLigne: number): Promise<void> {
    if (!this.livraison()) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer le retour au stock',
      message: 'Confirmer la réception complète de cet article au dépôt ?<br><strong>Le stock sera réintégré automatiquement.</strong>',
      confirmText: 'Oui, réintégrer au stock',
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set(`ligne-${idLigne}`);
    this.livraisonService.marquerLigneRetournee(idLigne).subscribe({
      next: () => {
        this.toastr.success('Article retourné et stock réintégré.', 'Retour clôturé');
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la réintégration au stock.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Gestion de la multi-sélection de lignes
   */
  getLignesActionnables(): LigneLivraisonDto[] {
    const livraison = this.livraison();
    if (!livraison) return [];
    const lignes = livraison.lignesReservation || [];

    switch (livraison.statutLivraison) {
      case 'EN_COURS':
        return lignes.filter(l => l.statutLivraisonLigne !== 'LIVREE');
      case 'LIVREE':
        return lignes.filter(l => l.statutLivraisonLigne === 'LIVREE');
      case 'RETOUR':
      case 'RETOUR_PARTIEL':
        return lignes.filter(
          l => l.statutLivraisonLigne === 'RETOUR' || l.statutLivraisonLigne === 'LIVREE'
        );
      default:
        return [];
    }
  }

  isLigneActionnable(ligne: LigneLivraisonDto): boolean {
    return this.getLignesActionnables().some(l => l.idLigne === ligne.idLigne);
  }

  toggleSelectionLigne(idLigne: number): void {
    const copie = new Set(this.lignesSelectionnees());
    if (copie.has(idLigne)) {
      copie.delete(idLigne);
    } else {
      copie.add(idLigne);
    }
    this.lignesSelectionnees.set(copie);
  }

  isLigneSelectionnee(idLigne: number): boolean {
    return this.lignesSelectionnees().has(idLigne);
  }

  toggleToutesLignes(): void {
    const actionnables = this.getLignesActionnables();
    if (actionnables.length > 0 && this.lignesSelectionnees().size === actionnables.length) {
      this.lignesSelectionnees.set(new Set());
    } else {
      this.lignesSelectionnees.set(new Set(actionnables.map(l => l.idLigne)));
    }
  }

  annulerSelection(): void {
    this.lignesSelectionnees.set(new Set<number>());
  }

  async marquerSelectionLivree(): Promise<void> {
    const ids = Array.from(this.lignesSelectionnees());
    if (ids.length === 0) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer la livraison groupée',
      message: `Confirmer que les <strong>${ids.length}</strong> ligne(s) sélectionnée(s) ont bien été livrées au client ?`,
      confirmText: `Oui, livrer (${ids.length})`,
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set('lignes-batch');
    this.livraisonService.marquerPlusieursLignesLivrees(ids).subscribe({
      next: () => {
        this.toastr.success(
          `${ids.length} ligne(s) marquée(s) comme livrée(s).`,
          'Livraison groupée'
        );
        this.annulerSelection();
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la livraison groupée.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  async marquerSelectionEnRetour(): Promise<void> {
    const ids = Array.from(this.lignesSelectionnees());
    if (ids.length === 0) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Début du retour groupé',
      message: `Confirmer le début du retour pour les <strong>${ids.length}</strong> ligne(s) sélectionnée(s) ?`,
      confirmText: `Oui, mettre en retour (${ids.length})`,
      cancelText: 'Annuler',
      type: 'warning'
    });
    if (!confirmed) return;

    this.actionEnCours.set('lignes-retour-batch');
    this.livraisonService.marquerPlusieursLignesEnRetour(ids).subscribe({
      next: () => {
        this.toastr.success(
          `${ids.length} ligne(s) passée(s) en retour.`,
          'Retour groupé'
        );
        this.annulerSelection();
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors du marquage en retour.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  async marquerSelectionRetournee(): Promise<void> {
    const ids = Array.from(this.lignesSelectionnees());
    if (ids.length === 0) return;

    const confirmed = await this.confirmationService.confirm({
      title: 'Confirmer le retour au stock',
      message: `Confirmer le retour complet des <strong>${ids.length}</strong> ligne(s) sélectionnée(s) ?<br><strong>Le stock sera réintégré automatiquement.</strong>`,
      confirmText: `Oui, réintégrer au stock (${ids.length})`,
      cancelText: 'Annuler',
      type: 'info'
    });
    if (!confirmed) return;

    this.actionEnCours.set('lignes-retournees-batch');
    this.livraisonService.marquerPlusieursLignesRetournees(ids).subscribe({
      next: () => {
        this.toastr.success(
          `${ids.length} ligne(s) retournée(s) et stock réintégré.`,
          'Retour clôturé'
        );
        this.annulerSelection();
        this.chargerLivraison(true);
        this.actionEnCours.set(null);
        this.notificationPersist.refreshCount();
      },
      error: (error) => {
        console.error('Erreur:', error);
        this.toastr.error(
          error.error?.message || 'Erreur lors de la réintégration au stock.',
          'Erreur'
        );
        this.actionEnCours.set(null);
      }
    });
  }

  /**
   * Helpers de permissions, navigation et formatage
   */
  isEmploye(): boolean {
    return (
      this.storage.hasRole('EMPLOYE') &&
      !this.storage.isAdmin() &&
      !this.storage.hasRole('MANAGER')
    );
  }

  peutModifier(): boolean {
    return !this.isEmploye();
  }

  retourListe(): void {
    if (this.isEmploye()) {
      this.router.navigate(['/employe/livraisons']);
    } else {
      this.router.navigate(['/admin/livraisons']);
    }
  }

  isActionEnCours(action: string): boolean {
    return this.actionEnCours() === action;
  }

  isLigneActionEnCours(idLigne: number): boolean {
    return this.actionEnCours() === `ligne-${idLigne}`;
  }

  canMarquerLigneLivree(ligne: LigneLivraisonDto): boolean {
    const livraison = this.livraison();
    if (!livraison) return false;
    return (
      livraison.statutLivraison === 'EN_COURS' &&
      ligne.statutLivraisonLigne !== 'LIVREE'
    );
  }

  isLigneActionDisabled(ligne: LigneLivraisonDto): boolean {
    const livraison = this.livraison();
    if (!livraison) return true;
    switch (ligne.statutLivraisonLigne) {
      case 'EN_COURS':
        return livraison.statutLivraison !== 'EN_COURS';
      case 'LIVREE':
        return !(
          livraison.statutLivraison === 'LIVREE' ||
          livraison.statutLivraison === 'RETOUR' ||
          livraison.statutLivraison === 'RETOUR_PARTIEL'
        );
      case 'RETOUR':
        return false;
      default:
        return true;
    }
  }

  get af() {
    return this.affectationForm.controls;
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

  formatDate(dateStr?: string): string {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  }

  formatHeure(heureStr?: string): string {
    if (!heureStr) return '—';
    return heureStr.substring(0, 5);
  }

  getInitiales(nom?: string, prenom?: string): string {
    const p = (prenom || '').trim().charAt(0).toUpperCase();
    const n = (nom || '').trim().charAt(0).toUpperCase();
    return `${p}${n}` || 'CL';
  }

  getInstancesList(instances?: string[] | string): string[] {
    if (!instances) return [];
    if (Array.isArray(instances)) return instances;
    return String(instances)
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
  }
}
