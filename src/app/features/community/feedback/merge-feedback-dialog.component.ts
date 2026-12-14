import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { ButtonComponent } from '../../../shared/components/button/button.component';
import { CustomSelectComponent } from '../../../shared/components/custom-select/custom-select.component';
import { ModalShellComponent } from '../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../shared/components/toast/toast.service';
import { CommunityApiService } from '../community-api.service';
import type { FeedbackPost } from '../community-contracts';
import { CommunityList } from '../community-list';

@Component({
  selector: 'app-merge-feedback-dialog',
  imports: [ButtonComponent, CustomSelectComponent, ModalShellComponent],
  templateUrl: './merge-feedback-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MergeFeedbackDialogComponent {
  private readonly api = inject(CommunityApiService);
  private readonly toast = inject(ToastService);
  readonly post = input.required<FeedbackPost>();
  readonly merged = output<number>();
  readonly closed = output<void>();
  protected readonly query = signal('');
  protected readonly target = signal<number | null>(null);
  protected readonly busy = signal(false);
  private readonly selected = signal<FeedbackPost | null>(null);
  protected readonly list = new CommunityList<FeedbackPost>(
    'feedback_list',
    computed(() => ({
      admin: true,
      query: this.query().trim(),
      kind: this.post().kind,
      sort: 'votes',
    })),
  );
  protected readonly options = computed(() => {
    const posts = this.list.items().filter((post) => post.id !== this.post().id && !post.hidden);
    const selected = this.selected();
    if (selected && !posts.some((p) => p.id === selected.id)) posts.unshift(selected);
    return posts.map((post) => ({
      value: post.id,
      label: post.title,
      searchText: post.body + ' #' + post.id,
      description: '#' + post.id + ' · ' + post.votes + ' Stimmen',
    }));
  });

  protected choose(id: number | null) {
    this.target.set(id);
    this.selected.set(this.list.items().find((post) => post.id === id) ?? null);
  }
  protected async merge() {
    const into = this.target(),
      id = this.post().id;
    if (!into || id === into || this.busy()) return;
    this.busy.set(true);
    try {
      await this.api.request('feedback_merge', { admin: true, id, into });
      this.toast.success('Beiträge zusammengeführt.');
      this.merged.emit(into);
    } catch {
      this.toast.error('Beiträge konnten nicht zusammengeführt werden.');
    } finally {
      this.busy.set(false);
    }
  }
}
