export interface NotificationResponse {
  idNotification: number;
  typeNotification: TypeNotification;
  typeLibelle: string;
  typeIcone: string;
  titre: string;
  message: string;
  dateCreation: string;
  lue: boolean;
  dateLecture?: string;
  idReservation?: number;
  idLivraison?: number;
  idPaiement?: number;
  idProduit?: number;
  urlAction?: string;
  idUtilisateur: number;
  nomUtilisateur: string;
  prenomUtilisateur: string;
}

export enum TypeNotification {
  // Notifications clients
  RESERVATION_CONFIRMEE = 'RESERVATION_CONFIRMEE',
  DEVIS_VALIDE = 'DEVIS_VALIDE',
  DEVIS_EXPIRE = 'DEVIS_EXPIRE',
  LIVRAISON_PREVUE = 'LIVRAISON_PREVUE',
  LIVRAISON_EN_COURS = 'LIVRAISON_EN_COURS',
  LIVRAISON_EFFECTUEE = 'LIVRAISON_EFFECTUEE',
  RETOUR_PREVU = 'RETOUR_PREVU',
  PAIEMENT_RECU = 'PAIEMENT_RECU',
  PAIEMENT_EN_ATTENTE = 'PAIEMENT_EN_ATTENTE',
  PAIEMENT_RETARD = 'PAIEMENT_RETARD',
  PAIEMENT_RESUFE='PAIEMENT_REFUSE',

  // Notifications admin/employés
  NOUVELLE_RESERVATION = 'NOUVELLE_RESERVATION',
  NOUVEAU_DEVIS = 'NOUVEAU_DEVIS',
  NOUVEAU_PAIEMENT = 'NOUVEAU_PAIEMENT',
  LIVRAISON_A_EFFECTUER = 'LIVRAISON_A_EFFECTUER',
  RETOUR_EN_RETARD = 'RETOUR_EN_RETARD',
  STOCK_CRITIQUE = 'STOCK_CRITIQUE',
  NOUVELLE_RECLAMATION = 'NOUVELLE_RECLAMATION',

  // Notifications système
  SYSTEME_INFO = 'SYSTEME_INFO',
  SYSTEME_ALERTE = 'SYSTEME_ALERTE',

  //notifications Congé
  NOUVELLE_DEMANDE_CONGE = 'NOUVELLE_DEMANDE_CONGE',
  CONGE_ACCEPTE = 'CONGE_ACCEPTE' ,
  CONGE_REFUSE = 'CONGE_REFUSE'

}

export interface NotificationCount {
  count: number;
}

export const NOTIFICATION_ICON_MAP: Record<string, string> = {
  // Devis & Réservations
  NOUVEAU_DEVIS: 'description',
  DEVIS_VALIDE: 'task_alt',
  DEVIS_REFUSE: 'cancel',
  DEVIS_MODIFIE: 'edit_note',
  NOUVELLE_RESERVATION: 'event_available',
  RESERVATION_CONFIRMEE: 'event_available',
  RESERVATION_ANNULEE: 'event_busy',

  // Paiements & Factures
  PAIEMENT_RECU: 'payments',
  NOUVEAU_PAIEMENT: 'payments',
  PAIEMENT_VALIDE: 'payments',
  PAIEMENT_REFUSE: 'credit_card_off',
  FACTURE_GENEREE: 'receipt_long',

  // Livraisons & Stock
  LIVRAISON_A_EFFECTUER: 'local_shipping',
  LIVRAISON_PREVUE: 'local_shipping',
  LIVRAISON_EN_COURS: 'local_shipping',
  LIVRAISON_EFFECTUEE: 'inventory_2',
  RETOUR_EN_RETARD: 'schedule',
  STOCK_CRITIQUE: 'warning',

  // Réclamations & Avis
  NOUVELLE_RECLAMATION: 'feedback',
  RECLAMATION_REPONDUE: 'mark_chat_read',
  NOUVEL_AVIS: 'rate_review',

  // Congés
  NOUVELLE_DEMANDE_CONGE: 'beach_access',
  CONGE_ACCEPTE: 'task_alt',
  CONGE_REFUSE: 'cancel',

  // Système
  SYSTEME_INFO: 'info',
  SYSTEME_ALERTE: 'warning'
};

export function getNotificationIcon(type?: string): string {
  if (!type) return 'notifications';
  return NOTIFICATION_ICON_MAP[type] || 'notifications';
}
