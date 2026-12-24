import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  OnInit,
  ViewChild,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConfirmationConfig, ConfirmationService } from '../../core/services/confirmation.service';

type ActiveConfirmationConfig = ConfirmationConfig & {
  onConfirm: (value?: string) => void;
  onCancel: () => void;
};

@Component({
  selector: 'app-confirmation-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './confirmation-modal.component.html',
  styleUrl: './confirmation-modal.component.scss'
})
export class ConfirmationModalComponent implements OnInit {
  private confirmationService = inject(ConfirmationService);
  private destroyRef = inject(DestroyRef);

  @ViewChild('promptInput') promptInput?: ElementRef<HTMLInputElement>;

  showModal = false;
  config: ActiveConfirmationConfig | null = null;
  inputValue = '';
  showPassword = false;

  ngOnInit(): void {
    this.confirmationService.confirmation$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((config) => {
        this.config = config;
        this.inputValue = '';
        this.showPassword = false;
        this.showModal = true;

        if (config.isPrompt) {
          setTimeout(() => {
            this.promptInput?.nativeElement?.focus();
          }, 50);
        }
      });
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.showModal) {
      this.cancel();
    }
  }

  get modalType(): 'warning' | 'danger' | 'info' {
    return this.config?.type || 'warning';
  }

  get isConfirmDisabled(): boolean {
    if (!this.config?.isPrompt) return false;
    return !this.config?.allowEmpty && !this.inputValue.trim();
  }

  get effectiveInputType(): string {
    if (this.config?.inputType === 'password') {
      return this.showPassword ? 'text' : 'password';
    }
    return this.config?.inputType || 'text';
  }

  togglePasswordVisibility(): void {
    this.showPassword = !this.showPassword;
  }

  confirm(): void {
    if (this.isConfirmDisabled) return;

    if (this.config?.isPrompt) {
      this.config.onConfirm(this.inputValue);
    } else {
      this.config?.onConfirm();
    }
    this.close();
  }

  cancel(): void {
    this.config?.onCancel();
    this.close();
  }

  private close(): void {
    this.showModal = false;
    this.inputValue = '';
    this.showPassword = false;
    this.config = null;
  }
}
