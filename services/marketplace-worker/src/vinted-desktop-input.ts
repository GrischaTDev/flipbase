import type { Frame, Locator, Page } from 'playwright';
import { setTimeout as waitForReadiness } from 'node:timers/promises';

interface PointerPosition {
  x: number;
  y: number;
}

/** Interne Anmeldebedienung; diese zusätzlichen Befehle sind keine HTTP-Eingaben. */
export interface VintedLoginDesktop {
  readonly displaySize: Readonly<{ width: number; height: number }>;
  pointerPosition(signal?: AbortSignal): Promise<PointerPosition>;
  movePointer(x: number, y: number, signal?: AbortSignal): Promise<void>;
  clickPointer(signal?: AbortSignal): Promise<void>;
  selectAll(signal?: AbortSignal): Promise<void>;
  type(value: string, signal?: AbortSignal): Promise<void>;
  press(key: 'Enter' | 'Tab' | 'Escape' | 'Backspace', signal?: AbortSignal): Promise<void>;
}

interface DesktopInputOptions {
  authorize(): Promise<void>;
  prepare?(): Promise<void>;
  signal: AbortSignal;
  timeoutMs?: number;
}

/** Verwendet dieselbe native Maus und Tastatur wie die manuelle Browseransicht. */
export function createVintedDesktopInput(
  page: Page,
  availableDesktop: Partial<VintedLoginDesktop>,
  options: DesktopInputOptions,
) {
  const methods = [
    'pointerPosition',
    'movePointer',
    'clickPointer',
    'selectAll',
    'type',
    'press',
  ] as const;
  const size = availableDesktop.displaySize;
  if (
    methods.some((name) => typeof availableDesktop[name] !== 'function') ||
    !size ||
    !Number.isSafeInteger(size.width) ||
    !Number.isSafeInteger(size.height) ||
    size.width < 640 ||
    size.width > 2560 ||
    size.height < 480 ||
    size.height > 1600
  )
    throw new Error('Native Anmeldebedienung ist nicht verfügbar');
  const desktop = availableDesktop as VintedLoginDesktop;
  const timeout = options.timeoutMs ?? 5_000;
  const authorize = async () => {
    options.signal.throwIfAborted();
    await options.authorize();
    options.signal.throwIfAborted();
  };
  const native = async <Result>(action: (signal: AbortSignal) => Promise<Result>) => {
    await authorize();
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(timeout)]);
    const result = await action(signal);
    signal.throwIfAborted();
    return result;
  };
  const ready = async (control: Locator) => {
    await authorize();
    await options.prepare?.();
    await authorize();
    const deadline = performance.now() + timeout;
    const remaining = () => {
      const duration = Math.ceil(deadline - performance.now());
      if (duration <= 0) throw new Error('Anmeldefeld wurde nicht rechtzeitig bereit');
      return duration;
    };
    await control.waitFor({ state: 'visible', timeout: remaining(), signal: options.signal });
    // Ein trial-Klick würde intern ebenfalls CDP-Mauseingaben erzeugen. Hier nur lesen und scrollen.
    await control.scrollIntoViewIfNeeded({ timeout: remaining(), signal: options.signal });
    const reachabilityDeadline = performance.now() + Math.min(300, timeout);
    let previous: { x: number; y: number; width: number; height: number } | undefined;
    while (true) {
      options.signal.throwIfAborted();
      const state = await control.evaluate(
        (element) => {
          const box = element.getBoundingClientRect();
          const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            hasFocus: document.hasFocus(),
            enabled:
              !element.matches(':disabled') &&
              !element.closest('[aria-disabled="true"], [inert]') &&
              (!(element instanceof HTMLInputElement) || !element.readOnly),
            reachable:
              element.isConnected &&
              document.visibilityState === 'visible' &&
              document.hasFocus() &&
              box.width > 0 &&
              box.height > 0 &&
              target !== null &&
              (target === element || element.contains(target)),
          };
        },
        undefined,
        { timeout: remaining() },
      );
      if (!state.reachable) {
        if (!state.hasFocus || performance.now() >= reachabilityDeadline)
          throw new Error('Anmeldefeld ist nicht erreichbar');
        previous = undefined;
        await waitForReadiness(Math.min(20, remaining()), undefined, { signal: options.signal });
        continue;
      }
      if (
        state.enabled &&
        previous?.x === state.x &&
        previous.y === state.y &&
        previous.width === state.width &&
        previous.height === state.height
      ) {
        await authorize();
        return;
      }
      previous = state.enabled ? state : undefined;
      // Zwei getrennte Geometrieabfragen bestätigen den Stillstand vor der nativen Eingabe.
      await waitForReadiness(Math.min(20, remaining()), undefined, { signal: options.signal });
    }
  };
  const focused = (control: Locator) =>
    control.evaluate(
      (element) =>
        element instanceof HTMLInputElement &&
        element.isConnected &&
        !element.disabled &&
        !element.readOnly &&
        document.activeElement === element &&
        document.hasFocus() &&
        document.visibilityState === 'visible',
      undefined,
      { timeout },
    );
  const assertFocused = async (control: Locator) => {
    if (!(await focused(control))) throw new Error('Anmeldefeld hat den Fokus verloren');
  };

  const click = async (control: Locator) => {
    await authorize();
    await page.bringToFront();
    await ready(control);
    const { width, height } = desktop.displaySize;
    const observation = await page.evaluateHandle(() => {
      let armedAt = performance.now();
      let point: { x: number; y: number } | null = null;
      let ignored: { x: number; y: number } | null = null;
      let waiting: ((value: { x: number; y: number }) => void) | undefined;
      const moved = (event: MouseEvent) => {
        if (!event.isTrusted || event.timeStamp < armedAt) return;
        if (ignored && event.clientX === ignored.x && event.clientY === ignored.y) return;
        point = { x: event.clientX, y: event.clientY };
        waiting?.(point);
      };
      window.addEventListener('mousemove', moved, true);
      return {
        arm: (ignorePoint: { x: number; y: number } | null) => {
          armedAt = performance.now();
          point = null;
          ignored = ignorePoint;
        },
        read: () => point,
        wait: (limit: number): Promise<{ x: number; y: number }> =>
          point
            ? Promise.resolve(point)
            : new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                  waiting = undefined;
                  reject(new Error('Native Mausbewegung nicht bestätigt'));
                }, limit);
                waiting = (value) => {
                  clearTimeout(timer);
                  waiting = undefined;
                  resolve(value);
                };
              }),
        dispose: () => window.removeEventListener('mousemove', moved, true),
      };
    });
    try {
      let lastClient: { x: number; y: number } | null = null;
      const move = async (
        point: PointerPosition,
        previousPointer?: PointerPosition,
      ): Promise<{ x: number; y: number }> => {
        await authorize();
        // Ein verspätetes oder gebündeltes mousemove der vorigen Position darf den neuen
        // Messpunkt nicht verfälschen, wenn der Zeiger tatsächlich weiterbewegt wird.
        const ignoreClient =
          lastClient &&
          previousPointer &&
          (Math.abs(point.x - previousPointer.x) >= 4 || Math.abs(point.y - previousPointer.y) >= 4)
            ? lastClient
            : null;
        await observation.evaluate((state, ignore) => state.arm(ignore), ignoreClient);
        await native((signal) => desktop.movePointer(point.x, point.y, signal));
        const observed = await observation.evaluate((state, limit) => state.wait(limit), timeout);
        lastClient = observed;
        return observed;
      };
      const calibrate = async () => {
        const current = await native((signal) => desktop.pointerPosition(signal));
        const anchors = [
          { x: Math.floor(width * 0.25), y: Math.floor(height * 0.6) },
          { x: Math.floor(width * 0.75), y: Math.floor(height * 0.8) },
        ];
        if (current.x === anchors[0]!.x && current.y === anchors[0]!.y) anchors.reverse();
        const first = anchors[0]!;
        const second = anchors[1]!;
        const firstClient = await move(first, current);
        const secondClient = await move(second, first);
        // Gemessene Display- und Viewportpunkte ersetzen geratene Leistenhöhe oder Zoomfaktoren.
        const scaleX = (secondClient.x - firstClient.x) / (second.x - first.x);
        const scaleY = (secondClient.y - firstClient.y) / (second.y - first.y);
        if (!Number.isFinite(scaleX) || !Number.isFinite(scaleY) || scaleX <= 0 || scaleY <= 0)
          throw new Error('Browserposition konnte nicht zugeordnet werden');
        return { first, firstClient, scaleX, scaleY };
      };
      let geometry: {
        first: PointerPosition;
        firstClient: { x: number; y: number };
        scaleX: number;
        scaleY: number;
      };
      try {
        geometry = await calibrate();
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== 'Browserposition konnte nicht zugeordnet werden'
        )
          throw error;
        lastClient = null;
        geometry = await calibrate();
      }
      const aimAtControl = async (forceMove = false) => {
        const box = await control.boundingBox({ timeout });
        if (!box || box.width <= 0 || box.height <= 0)
          throw new Error('Anmeldefeld ist nicht erreichbar');
        const nextTarget = {
          x: Math.round(
            geometry.first.x + (box.x + box.width / 2 - geometry.firstClient.x) / geometry.scaleX,
          ),
          y: Math.round(
            geometry.first.y + (box.y + box.height / 2 - geometry.firstClient.y) / geometry.scaleY,
          ),
        };
        let currentPointer = await native((signal) => desktop.pointerPosition(signal));
        if (forceMove && nextTarget.x === currentPointer.x && nextTarget.y === currentPointer.y) {
          const nudge = {
            x: nextTarget.x + (nextTarget.x + 8 < width ? 8 : -8),
            y: nextTarget.y,
          };
          await move(nudge, currentPointer);
          currentPointer = nudge;
        }
        if (nextTarget.x !== currentPointer.x || nextTarget.y !== currentPointer.y)
          await move(nextTarget, currentPointer);
        return nextTarget;
      };
      const checkHit = async (point: { x: number; y: number } | null) =>
        Boolean(
          point &&
          (await control.evaluate(
            (element, position) => {
              const rectangle = element.getBoundingClientRect();
              const hitElement = document.elementFromPoint(position.x, position.y);
              return (
                document.visibilityState === 'visible' &&
                document.hasFocus() &&
                !document.pointerLockElement &&
                position.x >= rectangle.left &&
                position.x < rectangle.right &&
                position.y >= rectangle.top &&
                position.y < rectangle.bottom &&
                hitElement !== null &&
                (hitElement === element || element.contains(hitElement))
              );
            },
            point,
            { timeout },
          )),
        );
      let target = await aimAtControl();
      await native(async (signal) => {
        for (let attempt = 0; attempt < 2; attempt++) {
          const pointer = await desktop.pointerPosition(signal);
          if (pointer.x !== target.x || pointer.y !== target.y)
            throw new Error('Mausposition wurde verändert');
          const point = await observation.evaluate((state) => state.read());
          const hit = await checkHit(point);
          signal.throwIfAborted();
          if (hit) {
            await desktop.clickPointer(signal);
            return;
          }
          // Ein kleiner Layout-Versatz oder ein verspätetes Mausereignis wird einmalig neu eingemessen.
          if (attempt === 0) {
            await ready(control);
            lastClient = null;
            geometry = await calibrate();
            target = await aimAtControl(true);
            continue;
          }
          throw new Error('Anmeldefeld wurde nicht mit der Maus erreicht');
        }
      });
    } finally {
      await observation.evaluate((state) => state.dispose()).catch(() => undefined);
      await observation.dispose().catch(() => undefined);
    }
  };

  const clear = async (control: Locator) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await ready(control);
      if (!(await focused(control))) await click(control);
      await native(async (signal) => {
        await assertFocused(control);
        await desktop.selectAll(signal);
      });
      await ready(control);
      // Ein spätes Cookie-Banner kann Auswahl und Fokus aufheben. Nur das Leeren wiederholen.
      if (!(await focused(control))) continue;
      await native(async (signal) => {
        await assertFocused(control);
        await desktop.press('Backspace', signal);
      });
      if ((await control.inputValue({ timeout, signal: options.signal })) === '') return;
    }
    throw new Error('Anmeldefeld konnte nicht geleert werden');
  };

  const type = async (control: Locator, value: string) => {
    await ready(control);
    await assertFocused(control);
    if ((await control.inputValue({ timeout, signal: options.signal })) !== '')
      throw new Error('Anmeldefeld wurde vor der Eingabe verändert');
    const interrupted = new AbortController();
    const monitor = await control.evaluateHandle(
      (element) => {
        let finish: (lost: boolean) => void = () => undefined;
        const changed = new Promise<boolean>((resolve) => {
          finish = resolve;
        });
        const lost = () => finish(true);
        const check = () => {
          if (
            !(element instanceof HTMLInputElement) ||
            !element.isConnected ||
            element.disabled ||
            element.readOnly ||
            document.activeElement !== element ||
            !document.hasFocus() ||
            document.visibilityState !== 'visible'
          )
            lost();
        };
        element.addEventListener('blur', lost, true);
        window.addEventListener('blur', lost, true);
        window.addEventListener('pagehide', lost, true);
        document.addEventListener('focusin', check, true);
        document.addEventListener('visibilitychange', check, true);
        // Beim Entfernen eines fokussierten Feldes ist kein blur-Ereignis garantiert.
        const observer = new MutationObserver(check);
        observer.observe(document, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['disabled', 'readonly'],
        });
        check();
        return {
          changed,
          dispose: () => {
            observer.disconnect();
            element.removeEventListener('blur', lost, true);
            window.removeEventListener('blur', lost, true);
            window.removeEventListener('pagehide', lost, true);
            document.removeEventListener('focusin', check, true);
            document.removeEventListener('visibilitychange', check, true);
            finish(false);
          },
        };
      },
      undefined,
      { timeout },
    );
    const changed = monitor
      .evaluate((state) => state.changed)
      .then((lost) => {
        if (lost) interrupted.abort();
      })
      .catch(() => interrupted.abort());
    const navigated = (frame: Frame) => {
      if (frame === page.mainFrame()) interrupted.abort();
    };
    const closed = () => interrupted.abort();
    page.on('framenavigated', navigated);
    page.on('close', closed);
    let lostFocus: boolean;
    try {
      await native(async (signal) => {
        await assertFocused(control);
        const typingSignal = AbortSignal.any([signal, interrupted.signal]);
        typingSignal.throwIfAborted();
        await desktop.type(value, typingSignal);
        typingSignal.throwIfAborted();
      });
      await authorize();
      await assertFocused(control);
    } finally {
      page.off('framenavigated', navigated);
      page.off('close', closed);
      await monitor.evaluate((state) => state.dispose()).catch(() => undefined);
      await monitor.dispose().catch(() => undefined);
      await changed;
      lostFocus = interrupted.signal.aborted;
      interrupted.abort();
    }
    if (lostFocus) throw new Error('Anmeldefeld hat während der Eingabe den Fokus verloren');
  };

  const blur = async (control: Locator) => {
    await ready(control);
    await native(async (signal) => {
      await assertFocused(control);
      await desktop.press('Tab', signal);
    });
  };

  return { click, clear, type, blur };
}
