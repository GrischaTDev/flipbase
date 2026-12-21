import type { BrowserDragPoint } from './cloud-browser-contracts.ts';

interface DesktopControlOptions {
  width: number;
  height: number;
  authorize(): Promise<void>;
  execute(argumentsList: string[], input?: string, signal?: AbortSignal): Promise<Buffer>;
}

export class ChromiumDesktopControls {
  private readonly options: DesktopControlOptions;
  readonly displaySize: Readonly<{ width: number; height: number }>;
  constructor(options: DesktopControlOptions) {
    if (
      !Number.isSafeInteger(options.width) ||
      options.width < 640 ||
      options.width > 2560 ||
      !Number.isSafeInteger(options.height) ||
      options.height < 480 ||
      options.height > 1600
    )
      throw new Error('Ungültige Browseranzeige');
    this.options = options;
    this.displaySize = Object.freeze({ width: options.width, height: options.height });
  }

  private coordinate(ratio: number, dimension: number): string {
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1)
      throw new Error('Ungültige Browserposition');
    return String(Math.min(dimension - 1, Math.floor(ratio * dimension)));
  }

  private async run(
    argumentsList: string[],
    input?: string,
    signal?: AbortSignal,
  ): Promise<Buffer> {
    signal?.throwIfAborted();
    await this.options.authorize();
    signal?.throwIfAborted();
    try {
      const result = await this.options.execute(argumentsList, input, signal);
      signal?.throwIfAborted();
      return result;
    } catch {
      throw new Error('Browserbedienung fehlgeschlagen');
    }
  }

  async capture(): Promise<Buffer> {
    const image = await this.run(['import', '-window', 'root', '-quality', '65', 'jpeg:-']);
    if (
      image.length < 4 ||
      image.length > 6 * 1024 * 1024 ||
      image[0] !== 255 ||
      image[1] !== 216 ||
      image[2] !== 255
    )
      throw new Error('Browserbild nicht verfügbar');
    return image;
  }

  async click(x: number, y: number): Promise<void> {
    await this.run([
      'xdotool',
      'mousemove',
      '--sync',
      this.coordinate(x, this.options.width),
      this.coordinate(y, this.options.height),
      'click',
      '1',
    ]);
  }

  private readPointerPosition(output: Buffer): { x: number; y: number } {
    // Die --shell-Ausgabe ist ausschließlich Datenformat und wird nie ausgewertet.
    if (output.length > 256) throw new Error('Mausposition konnte nicht geprüft werden');
    const values = new Map<string, number>();
    for (const line of output.toString('utf8').trim().split(/\r?\n/)) {
      const match = /^(X|Y|SCREEN|WINDOW)=([0-9]+)$/.exec(line);
      if (!match || values.has(match[1]!))
        throw new Error('Mausposition konnte nicht geprüft werden');
      const value = Number(match[2]);
      if (!Number.isSafeInteger(value)) throw new Error('Mausposition konnte nicht geprüft werden');
      values.set(match[1]!, value);
    }
    const x = values.get('X');
    const y = values.get('Y');
    if (
      values.size !== 4 ||
      values.get('SCREEN') !== 0 ||
      x === undefined ||
      y === undefined ||
      x >= this.options.width ||
      y >= this.options.height
    )
      throw new Error('Mausposition konnte nicht geprüft werden');
    return { x, y };
  }

  async pointerPosition(signal?: AbortSignal): Promise<{ x: number; y: number }> {
    return this.readPointerPosition(
      await this.run(['xdotool', 'getmouselocation', '--shell'], undefined, signal),
    );
  }

  async movePointer(x: number, y: number, signal?: AbortSignal): Promise<void> {
    if (
      !Number.isSafeInteger(x) ||
      !Number.isSafeInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= this.options.width ||
      y >= this.options.height
    )
      throw new Error('Ungültige Browserposition');
    const actual = this.readPointerPosition(
      await this.run(
        ['xdotool', 'mousemove', '--sync', String(x), String(y), 'getmouselocation', '--shell'],
        undefined,
        signal,
      ),
    );
    // --sync bestätigt eine Bewegung, nicht zwingend das angeforderte Ziel.
    if (actual.x !== x || actual.y !== y)
      throw new Error('Mausposition konnte nicht geprüft werden');
  }

  async clickPointer(signal?: AbortSignal): Promise<void> {
    // Eigener Prozess: kein Fensterstack aus einer vorherigen Positionsabfrage.
    await this.run(['xdotool', 'click', '1'], undefined, signal);
  }

  async selectAll(signal?: AbortSignal): Promise<void> {
    // Nur intern für geprüfte Anmeldefelder; die öffentliche Tastenliste bleibt unverändert.
    await this.run(['xdotool', 'key', '--clearmodifiers', 'ctrl+a'], undefined, signal);
  }

  async type(text: string, signal?: AbortSignal): Promise<void> {
    if (!text || text.length > 256 || /\p{Cc}/u.test(text))
      throw new Error('Ungültiger Browsertext');
    // Zugangsdaten stehen ausschließlich im Eingabekanal, nie in Prozessargumenten.
    // Den Standardtakt erhalten: Unicode kann vorübergehende Tastenbelegungen benötigen.
    await this.run(['xdotool', 'type', '--clearmodifiers', '--file', '-'], text, signal);
  }

  async press(key: 'Enter' | 'Tab' | 'Escape' | 'Backspace', signal?: AbortSignal): Promise<void> {
    const keys = { Enter: 'Return', Tab: 'Tab', Escape: 'Escape', Backspace: 'BackSpace' };
    const nativeKey = keys[key];
    if (typeof nativeKey !== 'string') throw new Error('Ungültige Browsertaste');
    await this.run(['xdotool', 'key', '--clearmodifiers', nativeKey], undefined, signal);
  }

  async drag(points: BrowserDragPoint[]): Promise<void> {
    const first = points[0];
    if (!first || points.length < 2 || points.length > 256 || first.elapsedMs !== 0)
      throw new Error('Ungültige Browserbewegung');
    const argumentsList = [
      'xdotool',
      'mousemove',
      '--sync',
      this.coordinate(first.x, this.options.width),
      this.coordinate(first.y, this.options.height),
      'mousedown',
      '1',
    ];
    let previousTime = 0;
    for (const point of points.slice(1)) {
      if (
        !Number.isFinite(point.elapsedMs) ||
        point.elapsedMs < previousTime ||
        point.elapsedMs > 10_000
      )
        throw new Error('Ungültige Browserbewegung');
      if (point.elapsedMs > previousTime)
        argumentsList.push('sleep', String((point.elapsedMs - previousTime) / 1000));
      argumentsList.push(
        'mousemove',
        this.coordinate(point.x, this.options.width),
        this.coordinate(point.y, this.options.height),
      );
      previousTime = point.elapsedMs;
    }
    try {
      await this.run(argumentsList);
    } finally {
      await this.run(['xdotool', 'mouseup', '1']);
    }
  }
}
