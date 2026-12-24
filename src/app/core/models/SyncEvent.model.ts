export type SyncModule =
  | 'RESERVATION'
  | 'DEVIS'
  | 'PAIEMENT'
  | 'POINTAGE'
  | 'LIVRAISON'
  | 'RECLAMATION'
  | 'AVIS'
  | 'NOTIFICATION'
  | 'UTILISATEUR'
  |'USER'
  | 'FACTURE'
  |'PRODUIT'
  |'STOCK'
  |'INSTANCE';

export interface SyncEvent {
  module: SyncModule;
  action: string;
  entityId?: number;
  message?: string;
  timestamp: string;
}
