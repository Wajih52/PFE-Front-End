export enum TypeFacture {
  DEVIS = 'DEVIS',
  PRO_FORMA = 'PRO_FORMA',
  FINALE = 'FINALE'
}

export enum StatutFacture {
  EN_ATTENTE_VALIDATION_CLIENT = 'EN_ATTENTE_VALIDATION_CLIENT',
  EN_ATTENTE_LIVRAISON = 'EN_ATTENTE_LIVRAISON',
  LIVREE = 'LIVREE',
  A_REGLER = 'A_REGLER',
  PAYEE = 'PAYEE',
  REMPLACEE = 'REMPLACEE',
  ANNULEE = 'ANNULEE'
}

export interface FactureResponse {
  idFacture: number;
  numeroFacture: string;
  typeFacture: TypeFacture;
  statutFacture: StatutFacture;

  dateCreation: string; // ISO DateTime
  dateEcheance?: string; // ISO Date

  montantHT: number;
  montantTVA: number;
  montantTTC: number;
  montantRemise?: number;

  notes?: string;
  conditionsPaiement?: string;
  cheminPDF?: string;

  // Infos réservation
  idReservation: number;
  referenceReservation: string;

  // Infos client
  nomClient: string;
  prenomClient: string;
  emailClient: string;
  telephoneClient?: string;

  generePar: string;
}

export interface GenererFactureRequest {
  idReservation: number;
  typeFacture: TypeFacture;
  notes?: string;
  conditionsPaiement?: string;
}

// Labels pour l'affichage
export const TypeFactureLabels: Record<TypeFacture, string> = {
  [TypeFacture.DEVIS]: 'Devis',
  [TypeFacture.PRO_FORMA]: 'Pro-forma',
  [TypeFacture.FINALE]: 'Facture Finale'
};

export const StatutFactureLabels: Record<StatutFacture, string> = {
  [StatutFacture.EN_ATTENTE_VALIDATION_CLIENT]: 'En attente de validation',
  [StatutFacture.EN_ATTENTE_LIVRAISON]: 'En attente de livraison',
  [StatutFacture.LIVREE]: 'Livrée (en cours de location)',
  [StatutFacture.A_REGLER]: 'À régler',
  [StatutFacture.PAYEE]: 'Payée',
  [StatutFacture.REMPLACEE]: 'Remplacée',
  [StatutFacture.ANNULEE]: 'Annulée'
};

export const StatutFactureBadgeClasses: Record<StatutFacture, string> = {
  [StatutFacture.EN_ATTENTE_VALIDATION_CLIENT]: 'badge-warning',
  [StatutFacture.EN_ATTENTE_LIVRAISON]: 'badge-info',
  [StatutFacture.LIVREE]: 'badge-primary',
  [StatutFacture.A_REGLER]: 'badge-danger',
  [StatutFacture.PAYEE]: 'badge-success',
  [StatutFacture.REMPLACEE]: 'badge-secondary',
  [StatutFacture.ANNULEE]: 'badge-secondary'
};

// Fonctions utilitaires
export function formatMontantTND(montant: number): string {
  return `${montant.toFixed(2)} TND`;
}

export function formatDateFacture(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString('fr-FR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

export function isFactureInactive(statut: StatutFacture): boolean {
  return statut === StatutFacture.REMPLACEE || statut === StatutFacture.ANNULEE;
}

export function trierFacturesActivesEnPremier(factures: FactureResponse[]): FactureResponse[] {
  return [...factures].sort((a, b) => {
    const inactiveA = isFactureInactive(a.statutFacture) ? 1 : 0;
    const inactiveB = isFactureInactive(b.statutFacture) ? 1 : 0;
    if (inactiveA !== inactiveB) return inactiveA - inactiveB;
    return new Date(b.dateCreation).getTime() - new Date(a.dateCreation).getTime();
  });
}
