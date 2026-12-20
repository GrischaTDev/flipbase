import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { LucideHash, LucidePlus } from '@lucide/angular';
import { BadgeComponent } from '../../../shared/components/badge/badge.component';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSearchInputComponent } from '../../../shared/components/custom-search-input/custom-search-input.component';
import type { CommunityPerson } from '../community-contracts';
import { avatarColor, type DirectConversation, initials } from './community-chat.models';
import { chatPeopleSearch } from './chat-people-search';

@Component({
  selector: 'app-chat-contacts',
  imports: [
    BadgeComponent,
    ButtonComponent,
    DatePipe,
    NgTemplateOutlet,
    CustomSearchInputComponent,
  ],
  templateUrl: './chat-contacts.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
})
export class ChatContactsComponent {
  readonly sidebar = input(false);
  readonly chats = input.required<readonly DirectConversation[]>();
  readonly peer = input.required<string | null>();
  readonly people = input.required<readonly CommunityPerson[]>();
  readonly writable = input(false);
  readonly openChat = output<string | null>();
  protected readonly icons = { plus: LucidePlus, hash: LucideHash };
  protected readonly initials = initials;
  protected readonly avatarColor = avatarColor;
  protected readonly finding = signal(false);
  protected readonly query = signal('');
  protected readonly conversations = computed(() =>
    this.chats().filter((c) => c.status !== 'incoming' || c.blocked),
  );
  protected readonly requests = computed(() =>
    this.chats().filter((c) => c.status === 'incoming' && !c.blocked),
  );
  protected readonly search = chatPeopleSearch(
    computed(() =>
      this.finding() && this.writable() ? this.query().trim().replace(/^@/, '') : null,
    ),
    this.people,
  );
  protected choose(peer: string | null): void {
    this.finding.set(false);
    this.query.set('');
    this.openChat.emit(peer);
  }
}
