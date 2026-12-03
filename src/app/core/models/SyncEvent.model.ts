export type SyncModule =
  | 'RESERVATION'
  | 'DEVIS'
  | 'PAIEMENT'
  | 'POINTAGE'
  | 'LIVRAISON'
  | 'RECLAMATION'
  | 'AVIS'
  | 'NOTIFICATION'
  | 'FACTURE';

export interface SyncEvent {
  module: SyncModule;
  action: string;
  entityId?: number;
  message?: string;
  timestamp: string;
}
