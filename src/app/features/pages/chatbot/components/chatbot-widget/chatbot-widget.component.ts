import { CommonModule, isPlatformBrowser } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  PLATFORM_ID,
  ViewChild,
  inject
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ConversationResponse,
  MessageResponse
} from '../../models/chatbot.models';
import { ChatbotService } from '../../services/chatbot.service';
import { ConfirmationService } from '../../../../../core/services/confirmation.service';
import { StorageService } from '../../../../../core/services/storage.service';
import { NotificationService } from '../../../../../services/notification.service';

interface TextSegment {
  text: string;
  bold: boolean;
}

interface MessageBlock {
  kind: 'heading' | 'bullet' | 'ordered' | 'paragraph';
  indexLabel?: string;
  segments: TextSegment[];
}

interface ChatMessageView extends MessageResponse {
  blocks: MessageBlock[];
  isError: boolean;
  retryable?: boolean;
}

interface QuickSuggestion {
  icon: string;
  label: string;
  prompt: string;
}

@Component({
  selector: 'app-chatbot-widget',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './chatbot-widget.component.html',
  styleUrl: './chatbot-widget.component.scss'
})
export class ChatbotWidgetComponent implements OnInit {
  private chatbotService = inject(ChatbotService);
  private confirmationService = inject(ConfirmationService);
  private storageService = inject(StorageService);
  private notificationService = inject(NotificationService);
  private destroyRef = inject(DestroyRef);
  private platformId = inject(PLATFORM_ID);

  readonly isBrowser = isPlatformBrowser(this.platformId);
  readonly maxMessageLength = 2000;

  @ViewChild('messagesContainer') private messagesContainer?: ElementRef<HTMLDivElement>;
  @ViewChild('messageInput') private messageInput?: ElementRef<HTMLTextAreaElement>;

  isOpen = false;
  isExpanded = false;
  isMobileSidebarOpen = false;

  loading = false;
  loadingMessages = false;
  loadingConversations = false;

  currentMessage = '';
  conversationSearch = '';
  selectedConversationId: number | null = null;
  copiedMessageId: number | null = null;
  lastFailedPrompt: string | null = null;

  conversations: ConversationResponse[] = [];
  messages: ChatMessageView[] = [];

  private tempIdSeq = -1;
  private copyTimer?: ReturnType<typeof setTimeout>;
  private scrollTimer?: ReturnType<typeof setTimeout>;
  private focusTimer?: ReturnType<typeof setTimeout>;

  private readonly errorPrefixes = [
    'Erreur OpenRouter',
    'Impossible de générer',
    'Réponse OpenRouter',
    'Quota OpenRouter',
    'Désolé, le chatbot est momentanément indisponible.'
  ];

  readonly quickSuggestions: QuickSuggestion[] = [
    {
      icon: 'calendar_month',
      label: 'Disponibilité par date',
      prompt: 'Comment puis-je vérifier la disponibilité d’un produit pour la date de mon événement ?'
    },
    {
      icon: 'description',
      label: 'Demander un devis',
      prompt: 'Comment fonctionne la demande de devis sur Elegant Hive ?'
    },
    {
      icon: 'payments',
      label: 'Paiements acceptés',
      prompt: 'Comment se déroulent les paiements et la facturation ?'
    },
    {
      icon: 'local_shipping',
      label: 'Suivi & livraison',
      prompt: 'Comment suivre ma réservation et l’état de ma livraison ?'
    }
  ];

  get userFirstName(): string {
    if (!this.isBrowser) {
      return '';
    }
    return this.storageService.getUser()?.prenom?.trim() || '';
  }

  get filteredConversations(): ConversationResponse[] {
    const query = this.conversationSearch.trim().toLowerCase();
    if (!query) {
      return this.conversations;
    }
    return this.conversations.filter(conv =>
      (conv.title || '').toLowerCase().includes(query)
    );
  }

  get showCharCounter(): boolean {
    return this.currentMessage.length >= 1500;
  }

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      if (this.copyTimer) clearTimeout(this.copyTimer);
      if (this.scrollTimer) clearTimeout(this.scrollTimer);
      if (this.focusTimer) clearTimeout(this.focusTimer);
    });

    if (this.isBrowser) {
      this.loadConversations();
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (!this.isOpen) {
      return;
    }
    if (this.isBrowser && document.querySelector('.modal-overlay')) {
      return;
    }
    if (this.isMobileSidebarOpen) {
      this.isMobileSidebarOpen = false;
      return;
    }
    this.isOpen = false;
  }

  toggleChatbot(): void {
    this.isOpen = !this.isOpen;

    if (this.isOpen) {
      this.loadConversations();
      this.scrollToBottomLater();
      this.focusInputLater();
    } else {
      this.isMobileSidebarOpen = false;
    }
  }

  toggleExpand(): void {
    this.isExpanded = !this.isExpanded;
    this.scrollToBottomLater();
  }

  toggleMobileSidebar(): void {
    this.isMobileSidebarOpen = !this.isMobileSidebarOpen;
  }

  closeMobileSidebar(): void {
    this.isMobileSidebarOpen = false;
  }

  loadConversations(): void {
    this.loadingConversations = true;

    this.chatbotService
      .getMyConversations()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.conversations = data || [];
          this.loadingConversations = false;
        },
        error: () => {
          this.conversations = [];
          this.loadingConversations = false;
        }
      });
  }

  selectConversation(conversationId: number): void {
    this.selectedConversationId = conversationId;
    this.isMobileSidebarOpen = false;
    this.lastFailedPrompt = null;
    this.loadingMessages = true;

    this.chatbotService
      .getConversationMessages(conversationId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          if (this.selectedConversationId !== conversationId) {
            return;
          }
          this.messages = (data || []).map(msg => this.toMessageView(msg));
          this.loadingMessages = false;
          this.scrollToBottomLater();
          this.focusInputLater();
        },
        error: () => {
          if (this.selectedConversationId !== conversationId) {
            return;
          }
          this.loadingMessages = false;
          this.notificationService.error('Impossible de charger les messages de cette conversation.');
        }
      });
  }

  startNewConversation(): void {
    this.selectedConversationId = null;
    this.messages = [];
    this.currentMessage = '';
    this.lastFailedPrompt = null;
    this.isMobileSidebarOpen = false;
    this.resetTextareaHeight();
    this.focusInputLater();
  }

  useSuggestion(prompt: string): void {
    if (this.loading) {
      return;
    }
    this.currentMessage = prompt;
    this.sendMessage();
  }

  retryLastMessage(): void {
    if (!this.lastFailedPrompt || this.loading) {
      return;
    }
    const promptToRetry = this.lastFailedPrompt;
    this.lastFailedPrompt = null;
    this.sendMessage(promptToRetry, true);
  }

  sendMessage(overrideMessage?: string, skipUserBubble = false): void {
    const raw = overrideMessage !== undefined ? overrideMessage : this.currentMessage;
    const message = raw.trim();

    if (!message || this.loading) {
      return;
    }

    if (message.length > this.maxMessageLength) {
      this.notificationService.warning(
        `Votre message ne doit pas dépasser ${this.maxMessageLength} caractères.`
      );
      return;
    }

    if (overrideMessage === undefined) {
      this.currentMessage = '';
      this.resetTextareaHeight();
    }

    if (!skipUserBubble) {
      this.lastFailedPrompt = null;
      const temporaryUserMessage: MessageResponse = {
        id: this.tempIdSeq--,
        sender: 'USER',
        content: message,
        modelUsed: null,
        createdAt: new Date().toISOString()
      };
      this.messages.push(this.toMessageView(temporaryUserMessage));
    }

    this.loading = true;
    this.scrollToBottomLater();

    this.chatbotService
      .ask({
        conversationId: this.selectedConversationId,
        message
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          this.selectedConversationId = response.conversationId;

          const assistantMessage: MessageResponse = {
            id: this.tempIdSeq--,
            sender: 'ASSISTANT',
            content: response.answer,
            modelUsed: null,
            createdAt: new Date().toISOString()
          };

          this.messages.push(this.toMessageView(assistantMessage));
          this.loading = false;
          this.loadConversations();
          this.scrollToBottomLater();
          this.focusInputLater();
        },
        error: (error) => {
          const backendMsg =
            typeof error?.error?.message === 'string' && error.error.message.trim()
              ? error.error.message.trim()
              : 'Désolé, le chatbot est momentanément indisponible. Vous pouvez réessayer dans quelques instants.';

          const errorMessage: MessageResponse = {
            id: this.tempIdSeq--,
            sender: 'ASSISTANT',
            content: backendMsg,
            modelUsed: null,
            createdAt: new Date().toISOString()
          };

          this.lastFailedPrompt = message;
          this.messages.push(this.toMessageView(errorMessage, true, true));
          this.loading = false;
          this.scrollToBottomLater();
        }
      });
  }

  async deleteConversation(conversation: ConversationResponse, event: MouseEvent): Promise<void> {
    event.stopPropagation();

    const confirmed = await this.confirmationService.confirm({
      title: 'Supprimer la conversation',
      message: `Voulez-vous vraiment supprimer « <strong>${this.escapeHtml(conversation.title)}</strong> » ? Cette action est définitive.`,
      confirmText: 'Supprimer',
      cancelText: 'Annuler',
      type: 'danger'
    });

    if (!confirmed) {
      return;
    }

    this.chatbotService
      .deleteConversation(conversation.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.conversations = this.conversations.filter(
            item => item.id !== conversation.id
          );

          if (this.selectedConversationId === conversation.id) {
            this.startNewConversation();
          }
          this.notificationService.success('Conversation supprimée.');
        },
        error: () => {
          this.notificationService.error('Impossible de supprimer la conversation.');
        }
      });
  }

  copyMessage(message: ChatMessageView): void {
    if (!this.isBrowser || !navigator?.clipboard?.writeText) {
      this.notificationService.error('La copie automatique n’est pas disponible sur ce navigateur.');
      return;
    }

    navigator.clipboard
      .writeText(message.content)
      .then(() => {
        this.copiedMessageId = message.id;
        if (this.copyTimer) clearTimeout(this.copyTimer);
        this.copyTimer = setTimeout(() => {
          this.copiedMessageId = null;
        }, 1800);
      })
      .catch(() => {
        this.notificationService.error('Échec de la copie du message.');
      });
  }

  onEnter(event: Event): void {
    const keyboardEvent = event as KeyboardEvent;
    if (!keyboardEvent.shiftKey && !keyboardEvent.isComposing) {
      keyboardEvent.preventDefault();
      this.sendMessage();
    }
  }

  autoResizeTextarea(): void {
    if (!this.isBrowser || !this.messageInput?.nativeElement) {
      return;
    }
    const el = this.messageInput.nativeElement;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }

  clearSearch(): void {
    this.conversationSearch = '';
  }

  formatTime(isoDate?: string): string {
    if (!isoDate) {
      return '';
    }
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleTimeString('fr-FR', {
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  formatConversationDate(isoDate?: string): string {
    if (!isoDate) {
      return '';
    }
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) {
      return '';
    }

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const msgDayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const diffDays = Math.round((todayStart - msgDayStart) / 86400000);

    if (diffDays === 0) {
      return this.formatTime(isoDate);
    }
    if (diffDays === 1) {
      return 'Hier';
    }
    if (date.getFullYear() === now.getFullYear()) {
      return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    }
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }

  private toMessageView(
    message: MessageResponse,
    forceError = false,
    retryable = false
  ): ChatMessageView {
    const isError =
      forceError ||
      (message.sender === 'ASSISTANT' && this.isErrorAnswer(message.content));

    return {
      ...message,
      isError,
      retryable,
      blocks: this.parseMessageBlocks(message.content || '')
    };
  }

  private isErrorAnswer(content: string): boolean {
    const text = (content || '').trim();
    return this.errorPrefixes.some(prefix => text.startsWith(prefix));
  }

  private parseMessageBlocks(content: string): MessageBlock[] {
    const lines = content
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(line => line.trim())
      .filter(Boolean);

    return lines.map((line) => {
      const headingMatch = line.match(/^#{1,4}\s+(.*)$/);
      if (headingMatch) {
        return {
          kind: 'heading',
          segments: this.parseInlineBold(headingMatch[1])
        };
      }

      const orderedMatch = line.match(/^(\d+)[.)]\s+(.*)$/);
      if (orderedMatch) {
        return {
          kind: 'ordered',
          indexLabel: orderedMatch[1],
          segments: this.parseInlineBold(orderedMatch[2])
        };
      }

      const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
      if (bulletMatch) {
        return {
          kind: 'bullet',
          segments: this.parseInlineBold(bulletMatch[1])
        };
      }

      return {
        kind: 'paragraph',
        segments: this.parseInlineBold(line)
      };
    });
  }

  private parseInlineBold(text: string): TextSegment[] {
    return text
      .split(/(\*\*[^*]+\*\*)/g)
      .filter(Boolean)
      .map((part) => {
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
          return { text: part.slice(2, -2), bold: true };
        }
        return { text: part, bold: false };
      });
  }

  private escapeHtml(value: string): string {
    return (value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private resetTextareaHeight(): void {
    if (!this.isBrowser || !this.messageInput?.nativeElement) {
      return;
    }
    this.messageInput.nativeElement.style.height = 'auto';
  }

  private scrollToBottomLater(): void {
    if (!this.isBrowser) {
      return;
    }
    if (this.scrollTimer) {
      clearTimeout(this.scrollTimer);
    }
    this.scrollTimer = setTimeout(() => {
      const container = this.messagesContainer?.nativeElement;
      if (container) {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: 'smooth'
        });
      }
    }, 60);
  }

  private focusInputLater(): void {
    if (!this.isBrowser) {
      return;
    }
    if (this.focusTimer) {
      clearTimeout(this.focusTimer);
    }
    this.focusTimer = setTimeout(() => {
      this.messageInput?.nativeElement?.focus();
    }, 120);
  }
}
