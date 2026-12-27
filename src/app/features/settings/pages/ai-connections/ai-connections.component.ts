import { DatePipe, NgOptimizedImage, NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import {
  LucideArrowLeft,
  LucideBlocks,
  LucideCheck,
  LucideChevronRight,
  LucideCircleQuestionMark,
  LucideCopy,
  LucideDynamicIcon,
  LucideEllipsis,
  LucideInfo,
  LucideLink,
  LucideLinkBroken,
  LucideLogIn,
  LucideMessageSquareText,
  LucidePanelTop,
  LucidePlug,
  LucidePlus,
  LucideRefreshCw,
  LucideShieldCheck,
  LucideSlidersHorizontal,
} from '@lucide/angular';
import {
  AiAccessEditorComponent,
  AiAccessSelection,
  profiles,
  savedProfile,
} from '../../components/ai-access-editor/ai-access-editor';
import { PreparedReadService } from '../../../../core/services/prepared-read.service';
import { WorkspaceService } from '../../../../core/services/workspace.service';
import { ButtonComponent } from '../../../../shared/components/button/button.component';
import { ModalShellComponent } from '../../../../shared/components/modal-shell/modal-shell.component';
import { ToastService } from '../../../../shared/components/toast/toast.service';
import { aiAppLogos, flipbaseLogoMark } from '../../models/ai-app-logos';
import {
  AiConnectionService,
  aiConnectionsKey,
  type AiConnection,
} from '../../services/ai-connection.service';

const providers = [
  {
    name: 'ChatGPT',
    image: aiAppLogos.chatGpt,
    hint: 'Über die Plugins in ChatGPT',
    path: 'Öffne in ChatGPT „Plugins“. Klicke auf + und wähle „Benutzerdefinierten MCP-Server hinzufügen“.',
    entry:
      'Füge die Adresse ein und wähle OAuth mit automatischer Registrierung. Lass OIDC ausgeschaltet.',
  },
  {
    name: 'Claude',
    image: aiAppLogos.claude,
    hint: 'Über die Konnektoren in Claude',
    path: 'Öffne in Claude „Konnektoren“. Wähle unter „+ Hinzufügen“ einen eigenen Konnektor.',
    entry:
      'Füge die Adresse ein und klicke auf „Weiter“. Wähle OAuth und „Automatische Registrierung (DCR)“.',
  },
  {
    name: 'Gemini',
    image: aiAppLogos.gemini,
    hint: 'Eigene Apps · derzeit nur in den USA',
    path: 'Öffne Gemini im Browser. Gehe zu „Settings → Connected Apps“ und dort zu „Custom apps“.',
    entry: 'Füge die Adresse unter „Custom apps“ ein und wähle „Next“.',
    notice:
      'Google unterstützt eigene Apps derzeit nur in den USA, auf Englisch und ab 18 Jahren. Du brauchst ein privates Google-Konto mit aktiviertem Verlauf.',
  },
  {
    name: 'Andere KI-App',
    image: '',
    hint: 'Für Apps mit MCP-Unterstützung',
    path: 'Öffne in Deiner KI-App die Einstellungen für Verbindungen. Wähle einen neuen Remote-MCP-Server.',
    entry:
      'Füge die Adresse ein. Deine App muss OAuth und die automatische Registrierung unterstützen.',
  },
];
type Provider = (typeof providers)[number];
type Panel = 'picker' | 'setup' | 'help' | 'more' | 'details' | 'revoke' | 'login';

@Component({
  selector: 'app-ai-connections',
  imports: [
    ButtonComponent,
    DatePipe,
    NgOptimizedImage,
    NgTemplateOutlet,
    LucideDynamicIcon,
    AiAccessEditorComponent,
    ModalShellComponent,
  ],
  templateUrl: './ai-connections.component.html',
  styles: `
    .connection-dots {
      background-image: radial-gradient(currentColor 1px, transparent 1px);
      background-size: 0.75rem 0.75rem;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class AiConnectionsComponent {
  readonly icons = {
    plus: LucidePlus,
    refresh: LucideRefreshCw,
    copy: LucideCopy,
    help: LucideCircleQuestionMark,
    link: LucideLink,
    broken: LucideLinkBroken,
    more: LucideEllipsis,
    rights: LucideSlidersHorizontal,
    shield: LucideShieldCheck,
    other: LucideBlocks,
    chevron: LucideChevronRight,
    info: LucideInfo,
    back: LucideArrowLeft,
    check: LucideCheck,
  };
  readonly providers = providers;
  readonly chatGptLogo = aiAppLogos.chatGpt;
  readonly flipbaseLogoMark = flipbaseLogoMark;
  readonly connections = inject(AiConnectionService);
  private readonly preparedReads = inject(PreparedReadService);
  private readonly toast = inject(ToastService);
  private feedback?: number;
  readonly workspace = inject(WorkspaceService);
  readonly role = computed(() => this.workspace.currentRole());
  readonly canEdit = computed(() => this.role() === 'owner' || this.role() === 'admin');
  readonly items = signal<readonly AiConnection[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly editing = signal<AiConnection | null>(null);
  readonly access = new AiAccessSelection();
  readonly saving = signal(false);
  readonly editError = signal('');
  readonly panel = signal<Panel | null>(null);
  readonly selected = signal<AiConnection | null>(null);
  readonly provider = signal<Provider>(providers[3]);
  readonly copied = signal(false);
  private lastWorkspace?: string;
  private loadVersion = 0;
  private editingWorkspaceId = '';
  readonly title = computed(() => {
    const name = this.selected()?.client_name ?? this.provider().name;
    switch (this.panel()) {
      case 'picker':
        return 'App verbinden';
      case 'setup':
        return this.provider().name + ' verbinden';
      case 'login':
        return 'Erneut bei ' + name + ' anmelden';
      case 'details':
        return name + ' · Verbindungsdetails';
      case 'revoke':
        return 'Verbindung trennen?';
      case 'help':
        return 'So funktioniert’s';
      default:
        return name;
    }
  });
  readonly steps = computed(() => {
    const provider = this.provider();
    const app = provider.image ? provider.name : 'Deine KI-App';
    if (this.panel() === 'help')
      return [
        {
          icon: LucidePlug,
          title: 'KI-App verbinden',
          text: 'Wähle „App verbinden“. Kopiere die Adresse und füge sie in Deiner KI-App ein. Die Anleitung zeigt Dir, wo.',
        },
        {
          icon: LucideSlidersHorizontal,
          title: 'Rechte festlegen',
          text: 'Du bestimmst, was die App auf allen Deinen Konten lesen oder ändern darf. Erlaubte Aktionen laufen ohne weitere Rückfrage in Flipbase.',
        },
        {
          icon: LucideMessageSquareText,
          title: 'Im Chat loslegen',
          text: 'Stelle Deiner KI-App eine Frage zu Deinen Daten.',
        },
      ];
    if (this.panel() === 'login')
      return [
        {
          icon: LucidePanelTop,
          title: 'Bestehende Verbindung öffnen',
          text: 'Öffne in Deiner KI-App die Verbindung zu Flipbase.',
        },
        {
          icon: LucideLogIn,
          title: 'Erneut anmelden',
          text: 'Starte die Anmeldung in der KI-App. Melde Dich bei Flipbase an und prüfe die angezeigten Rechte.',
        },
        {
          icon: LucideMessageSquareText,
          title: 'Zurück zum Chat',
          text: 'Frage zum Beispiel nach Deinem Bestand.',
        },
      ];
    return [
      {
        icon: LucideCopy,
        title: 'MCP-Serveradresse kopieren',
        text: 'Über diese Adresse findet ' + app + ' Flipbase.',
      },
      {
        icon: LucidePanelTop,
        title: provider.image ? app + ' öffnen' : 'Verbindung einrichten',
        text: provider.path,
      },
      { icon: LucideLink, title: 'Adresse einfügen', text: provider.entry },
      {
        icon: LucideShieldCheck,
        title: 'Zugriff festlegen',
        text: 'Melde Dich bei Flipbase an. Wähle die Rechte für alle Deine Konten und bestätige die Verbindung.',
      },
    ];
  });
  constructor() {
    effect(() => {
      const id = this.workspace.currentWorkspace()?.id;
      const role = this.role();
      this.editing.set(null);
      this.panel.set(null);
      this.selected.set(null);
      this.access.reset(null, role);
      void this.load(id);
    });
  }
  profile(connection: AiConnection) {
    return profiles.find((p) => p.value === savedProfile(connection))?.label;
  }
  providerFor(name: string) {
    return providers.find((p) => name.toLowerCase().includes(p.name.toLowerCase())) ?? providers[3];
  }
  connectionStatus(c: AiConnection) {
    if (c.revoked_at) return 'Getrennt';
    if (!c.connected) return c.was_connected ? 'Anmeldung nötig' : 'Noch kein Zugriff';
    return 'Verbunden';
  }
  private clearFeedback() {
    if (this.feedback !== undefined) this.toast.dismiss(this.feedback);
    this.feedback = undefined;
  }
  open(panel: Panel, c: AiConnection | null = null, provider?: Provider) {
    this.clearFeedback();
    this.selected.set(c);
    this.provider.set(provider ?? this.providerFor(c?.client_name ?? ''));
    this.panel.set(panel);
    this.copied.set(false);
  }
  close() {
    if (!this.busy() || this.panel() !== 'revoke') this.panel.set(null);
  }
  async load(workspaceId = this.workspace.currentWorkspace()?.id) {
    const version = ++this.loadVersion;
    if (this.lastWorkspace !== workspaceId) this.items.set([]);
    this.lastWorkspace = workspaceId;
    this.error.set('');
    const key = aiConnectionsKey(workspaceId ?? '');
    const prepared = this.preparedReads.take<readonly AiConnection[]>(key);
    if (prepared) this.items.set(prepared.value);
    this.busy.set(!!workspaceId && !prepared);
    if (!workspaceId || prepared) return;
    try {
      const items = await this.preparedReads.read(key, () => this.connections.list(workspaceId));
      if (version === this.loadVersion) this.items.set(items);
    } catch {
      if (version === this.loadVersion) {
        this.error.set('Deine KI-Apps konnten nicht geladen werden. Bitte aktualisiere die Liste.');
        if (this.items().length) this.toast.error(this.error());
      }
    } finally {
      if (version === this.loadVersion) this.busy.set(false);
    }
  }
  async copy() {
    try {
      await navigator.clipboard.writeText(this.connections.endpoint);
      this.copied.set(true);
      this.clearFeedback();
      if (!this.panel()) this.feedback = this.toast.success('MCP-Serveradresse kopiert');
    } catch {
      this.toast.error('Kopieren fehlgeschlagen. Markiere die Adresse und kopiere sie manuell.');
      if (!this.panel()) this.open('setup');
    }
  }
  edit(connection: AiConnection) {
    const id = this.workspace.currentWorkspace()?.id;
    if (!id || !this.canEdit() || this.busy() || this.saving() || connection.revoked_at) return;
    this.clearFeedback();
    this.editingWorkspaceId = id;
    this.editing.set(connection);
    this.editError.set('');
    this.access.reset(connection, this.role());
  }
  closeEditor() {
    if (!this.saving()) this.editing.set(null);
  }
  get canSave() {
    return (
      !!this.editing() &&
      this.canEdit() &&
      !this.saving() &&
      !this.editError() &&
      this.workspace.currentWorkspace()?.id === this.editingWorkspaceId &&
      this.access.changed
    );
  }
  async save() {
    const connection = this.editing();
    if (!connection || !this.canSave) return;
    this.saving.set(true);
    const id = this.editingWorkspaceId;
    try {
      await this.connections.update(connection, id, this.access.accessMode, this.access.policy());
      if (this.editing() === connection) {
        this.editing.set(null);
        this.feedback = this.toast.success('Rechte gespeichert');
        await this.load(id);
      }
    } catch (cause) {
      if (this.editing() === connection)
        this.editError.set(
          typeof cause === 'object' &&
            cause &&
            'message' in cause &&
            typeof cause.message === 'string'
            ? cause.message
            : 'Die Rechte konnten nicht gespeichert werden. Öffne den Dialog erneut.',
        );
    } finally {
      this.saving.set(false);
    }
  }
  async revoke(connection: AiConnection) {
    if (this.busy() || connection.revoked_at) return;
    const id = this.workspace.currentWorkspace()?.id;
    if (!id) return;
    this.busy.set(true);
    try {
      await this.connections.revoke(connection);
    } catch {
      this.toast.error(
        'Die Verbindung konnte nicht vollständig getrennt werden. Bitte prüfe die Verbindung in Deiner KI-App.',
      );
    } finally {
      if (this.workspace.currentWorkspace()?.id === id) {
        this.panel.set(null);
        await this.load(id);
      }
    }
  }
}
