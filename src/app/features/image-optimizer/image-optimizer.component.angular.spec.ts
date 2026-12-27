import '@angular/compiler';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastService } from '../../shared/components/toast/toast.service';
import { ImageOptimizerComponent } from './image-optimizer.component';
import { Adjustments } from './models/image-adjustments';
import { ImageMetadata, pendingMetadata } from './models/image-metadata';
import { OptimizerImage } from './models/optimizer-image';
import { PLATFORM_PROFILES, PlatformProfile, Size } from './models/platform-profile';
import { defaultAdjustments, toFilterString } from './services/adjustments';
import { maximumCrop } from './services/crops';
import { reviewedCount as countReviewed } from './services/image-collection';
import { ImageRotationService } from './services/image-rotation.service';
import { MetadataReaderService } from './services/metadata-reader.service';
import { ImageExportService } from './services/image-export.service';

/**
 * Erzeugt die echte Komponente ueber den echten Konstruktor, statt einzelne
 * Signale per `Object.assign` unterzuschieben. Nur so bleibt `activeLook`
 * das tatsaechliche `computed()` aus der Komponente - genau das soll ein
 * Test pruefen, nicht eine im Test nachgebaute Kopie davon.
 *
 * Auf Modulebene, damit mehrere Testbloecke sie mitbenutzen, statt sie
 * wortgleich zu kopieren - doppelte Logik wuerde beim naechsten
 * Konstruktorwechsel in einer der Fassungen vergessen.
 */
function createComponent(): ImageOptimizerComponent {
  return TestBed.runInInjectionContext(() => new ImageOptimizerComponent());
}

function jpegFile(name: string): File {
  return new File(
    [new Uint8Array([255, 216, 255, 192, 0, 11, 8, 3, 232, 3, 232, 1, 1, 17, 0])],
    name,
    { type: 'image/jpeg' },
  );
}

describe('ImageOptimizerComponent', () => {
  describe('Importgrenzen', () => {
    beforeEach(() => TestBed.resetTestingModule());
    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('verwirft einen zu großen Batch vor Object-URLs und Metadaten', async () => {
      const metadataRead = vi.fn();
      TestBed.configureTestingModule({
        providers: [{ provide: MetadataReaderService, useValue: { read: metadataRead } }],
      });
      const component = createComponent();
      const createUrl = vi.spyOn(URL, 'createObjectURL');
      await component.addFiles(Array.from({ length: 25 }, (_, index) => jpegFile(`${index}.jpg`)));
      expect(component.images()).toEqual([]);
      expect(createUrl).not.toHaveBeenCalled();
      expect(metadataRead).not.toHaveBeenCalled();
      expect(TestBed.inject(ToastService).toasts()[0]?.title).toBe('Bilder nicht hinzugefügt');
    });

    it('verwirft auch gemischte Batches vollständig vor dem ersten Decoder', async () => {
      const metadataRead = vi.fn();
      TestBed.configureTestingModule({
        providers: [{ provide: MetadataReaderService, useValue: { read: metadataRead } }],
      });
      const component = createComponent();
      const createUrl = vi.spyOn(URL, 'createObjectURL');
      const bomb = new File(
        [new Uint8Array([255, 216, 255, 192, 0, 11, 8, 255, 255, 255, 255, 1, 1, 17, 0])],
        'bomb.jpg',
        { type: 'image/jpeg' },
      );
      await component.addFiles([jpegFile('ordinary.jpg'), bomb]);
      expect(component.images()).toEqual([]);
      expect(createUrl).not.toHaveBeenCalled();
      expect(metadataRead).not.toHaveBeenCalled();
    });

    it('nutzt beim sofortigen Export die Browserorientierung statt roher Headermaße', async () => {
      const render = vi.fn().mockResolvedValue(new Blob());
      TestBed.configureTestingModule({
        providers: [
          { provide: ImageExportService, useValue: { create: render } },
          {
            provide: MetadataReaderService,
            useValue: { read: () => Promise.resolve(pendingMetadata()) },
          },
        ],
      });
      let imagesCreated = 0;
      class OrientedImage {
        naturalWidth = 3000;
        naturalHeight = 4000;
        onload: (() => void) | null = null;
        set src(_url: string) {
          // Die erste Nachmessung bleibt offen; erst der Export dekodiert.
          if (++imagesCreated > 1) queueMicrotask(() => this.onload?.());
        }
      }
      vi.stubGlobal('Image', OrientedImage);
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
      const component = createComponent();
      component.selectedPlatformIds.set(['kleinanzeigen']);
      const file = new File(
        [new Uint8Array([255, 216, 255, 192, 0, 11, 8, 11, 184, 15, 160, 1, 1, 17, 0])],
        'portrait.jpg',
        { type: 'image/jpeg' },
      );
      await component.addFiles([file]);
      expect(component.images()[0]?.naturalSize).toBeNull();
      expect(component.images()[0]?.crops).toEqual({});
      await component.exportImages();
      expect(render.mock.calls[0]?.[1]).toEqual({ x: 0, y: 0, width: 3000, height: 4000 });
    });
  });

  describe('Anpassungen', () => {
    beforeAll(() => TestBed.resetTestingModule());

    const brightened: Adjustments = { ...defaultAdjustments(), brightness: 1.3 };

    /** Fuegt zwei Bilder hinzu; das erste wird dabei automatisch aktiv. */
    async function addTwoImages(component: ImageOptimizerComponent): Promise<{
      firstId: string;
      secondId: string;
    }> {
      await component.addFiles([jpegFile('a.jpg'), jpegFile('b.jpg')]);
      const [first, second] = component.images();
      return { firstId: first.id, secondId: second.id };
    }

    describe('ImageOptimizerComponent – Farbe und Belichtung', () => {
      it('liefert eine leere Filterkette, solange das aktive Bild unveraendert ist', async () => {
        const component = createComponent();
        await addTwoImages(component);

        expect(component.activeLook().filter).toBe('');
      });

      it('aendert die Filterkette des aktiven Bildes, sobald Anpassungen gesetzt werden', async () => {
        const component = createComponent();
        await addTwoImages(component);

        component.setAdjustments(brightened);

        expect(component.activeLook().filter).toBe(toFilterString(brightened));
      });

      it('wirkt sich nur auf das aktive Bild aus - ein zweites Bild bleibt unveraendert', async () => {
        const component = createComponent();
        const { secondId } = await addTwoImages(component);

        component.setAdjustments(brightened);

        expect(component.images().find((entry) => entry.id === secondId)?.adjustments).toEqual(
          defaultAdjustments(),
        );

        component.setActiveImage(secondId);
        expect(component.activeLook().filter).toBe('');
      });

      it('uebertraegt beim "Auf alle anwenden" die Werte des aktiven Bildes auf jedes Bild', async () => {
        const component = createComponent();
        const { firstId, secondId } = await addTwoImages(component);

        component.setAdjustments(brightened);
        component.applyAdjustmentsToAllImages();

        expect(component.images().map((entry) => entry.adjustments.brightness)).toEqual([1.3, 1.3]);
        expect(component.images().find((entry) => entry.id === firstId)?.adjustments).toEqual(
          brightened,
        );
        expect(component.images().find((entry) => entry.id === secondId)?.adjustments).toEqual(
          brightened,
        );
      });

      it('setzt waehrend eines laufenden Exports keine Anpassungen', async () => {
        const component = createComponent();
        await addTwoImages(component);
        component.isBusy.set(true);

        component.setAdjustments(brightened);

        expect(component.activeLook().filter).toBe('');
        expect(component.images().every((entry) => entry.adjustments.brightness === 1)).toBe(true);
      });
    });
  });

  describe('Alles löschen', () => {
    function image(id: string, dataUrl: string): OptimizerImage {
      return {
        id,
        file: new File([''], `${id}.jpg`, { type: 'image/jpeg' }),
        dataUrl,
        crops: {},
        rotation: 0,
        loadError: null,
        naturalSize: null,
        reviewed: false,
        adjustments: defaultAdjustments(),
        metadata: pendingMetadata(),
      };
    }

    function createComponent(confirmed: boolean, images: OptimizerImage[]) {
      const toast = new ToastService();
      const confirmMock = vi.fn().mockResolvedValue(confirmed);
      const component = Object.create(ImageOptimizerComponent.prototype) as ImageOptimizerComponent;
      Object.assign(component, {
        toast,
        confirm: { ask: confirmMock },
        isBusy: signal(false),
        images: signal(images),
        activeImageId: signal(images[0]?.id ?? null),
        error: signal<string | null>(null),
      });
      return { component, toast, confirmMock };
    }

    describe('ImageOptimizerComponent – Alle Bilder entfernen', () => {
      let revokeObjectURL: ReturnType<typeof vi.fn>;

      beforeEach(() => {
        revokeObjectURL = vi.fn();
        Object.defineProperty(URL, 'revokeObjectURL', {
          configurable: true,
          writable: true,
          value: revokeObjectURL,
        });
      });

      afterEach(() => {
        vi.restoreAllMocks();
      });

      it('entfernt nach Bestätigung alle Bilder und gibt jede Object-URL frei', async () => {
        const images = [image('a', 'blob:a'), image('b', 'blob:b')];
        const { component, toast, confirmMock } = createComponent(true, images);

        await component.clearAllImages();

        expect(confirmMock).toHaveBeenCalledWith(
          expect.objectContaining({ title: 'Alle Bilder entfernen?', destructive: true }),
        );
        expect(component.images()).toEqual([]);
        expect(component.activeImageId()).toBeNull();
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:a');
        expect(revokeObjectURL).toHaveBeenCalledWith('blob:b');
        expect(toast.toasts()[0]).toMatchObject({
          type: 'success',
          title: 'Alle Bilder wurden entfernt.',
        });
      });

      it('entfernt bei Abbruch nichts und gibt keine Object-URL frei', async () => {
        const images = [image('a', 'blob:a')];
        const { component, toast, confirmMock } = createComponent(false, images);

        await component.clearAllImages();

        expect(confirmMock).toHaveBeenCalledTimes(1);
        expect(component.images()).toEqual(images);
        expect(component.activeImageId()).toBe('a');
        expect(revokeObjectURL).not.toHaveBeenCalled();
        expect(toast.toasts()).toEqual([]);
      });

      it('fragt bei einer leeren Liste erst gar nicht nach', async () => {
        const { component, confirmMock } = createComponent(true, []);

        await component.clearAllImages();

        expect(confirmMock).not.toHaveBeenCalled();
      });

      it('fragt waehrend eines laufenden Exports nicht nach', async () => {
        const images = [image('a', 'blob:a')];
        const { component, confirmMock } = createComponent(true, images);
        Object.assign(component, { isBusy: signal(true) });

        await component.clearAllImages();

        expect(confirmMock).not.toHaveBeenCalled();
        expect(component.images()).toEqual(images);
      });

      it('loescht eine zuvor angezeigte Fehlermeldung, wenn alle Bilder entfernt werden', async () => {
        const images = [image('a', 'blob:a')];
        const { component } = createComponent(true, images);
        Object.assign(component, { error: signal<string | null>('Vorheriger Fehler') });

        await component.clearAllImages();

        expect(component.error()).toBeNull();
      });
    });
  });

  describe('Metadaten', () => {
    beforeAll(() => TestBed.resetTestingModule());

    const withGps: ImageMetadata = {
      status: 'read',
      gps: { latitude: 52.5, longitude: 13.4 },
      fields: [
        { key: 'Make', label: 'Kamerahersteller', value: 'Apple' },
        { key: 'Model', label: 'Kameramodell', value: 'iPhone 15' },
      ],
      ai: { contentCredential: 'absent', declaredSource: null },
      capturedAt: null,
    };

    /**
     * Beantwortet jede Anfrage anhand des Dateinamens - genug, um zu pruefen,
     * dass jedes Bild seine eigene Antwort bekommt und nicht die eines anderen.
     */
    class StubMetadataReader {
      read(file: File): Promise<ImageMetadata> {
        return Promise.resolve(file.name === 'with-gps.jpg' ? withGps : pendingLikeRead());
      }
    }

    function pendingLikeRead(): ImageMetadata {
      return {
        status: 'read',
        gps: null,
        fields: [],
        ai: { contentCredential: 'absent', declaredSource: null },
        capturedAt: null,
      };
    }

    /**
     * Erzeugt die echte Komponente ueber den echten Konstruktor - siehe
     * image-optimizer-adjustments.spec.ts fuer die Begruendung. Der echte
     * `MetadataReaderService` liest per `exifr`, was fuer diesen Test weder
     * noetig noch gewuenscht ist; er wird deshalb per TestBed-Provider durch
     * einen Stub ersetzt, bevor die Komponente entsteht.
     */
    function createComponent(): ImageOptimizerComponent {
      TestBed.configureTestingModule({
        providers: [{ provide: MetadataReaderService, useValue: new StubMetadataReader() }],
      });
      return TestBed.runInInjectionContext(() => new ImageOptimizerComponent());
    }

    describe('ImageOptimizerComponent – Metadaten auslesen', () => {
      it('startet mit "pending" und traegt nach dem Lesen die Metadaten am richtigen Bild ein', async () => {
        const component = createComponent();

        await component.addFiles([jpegFile('with-gps.jpg'), jpegFile('ohne.jpg')]);
        const [first, second] = component.images();
        expect(first.metadata.status).toBe('pending');
        expect(second.metadata.status).toBe('pending');

        await vi.waitFor(() => {
          expect(component.images().every((image) => image.metadata.status === 'read')).toBe(true);
        });

        const withGpsImage = component.images().find((image) => image.file.name === 'with-gps.jpg');
        const otherImage = component.images().find((image) => image.file.name === 'ohne.jpg');

        expect(withGpsImage?.metadata).toEqual(withGps);
        expect(otherImage?.metadata.gps).toBeNull();
      });
    });
  });

  describe('Prüfschritt', () => {
    function image(id: string, overrides: Partial<OptimizerImage> = {}): OptimizerImage {
      return {
        id,
        file: new File([''], `${id}.jpg`, { type: 'image/jpeg' }),
        dataUrl: `blob:${id}`,
        crops: {},
        rotation: 0,
        loadError: null,
        naturalSize: null,
        reviewed: false,
        adjustments: defaultAdjustments(),
        metadata: pendingMetadata(),
        ...overrides,
      };
    }

    function createComponent(images: OptimizerImage[], activeId: string | null = null) {
      const component = Object.create(ImageOptimizerComponent.prototype) as ImageOptimizerComponent;
      const imagesSignal = signal(images);
      Object.assign(component, {
        isBusy: signal(false),
        images: imagesSignal,
        activeImageId: signal(activeId),
        reviewedCount: () => countReviewed(imagesSignal()),
        // `addFiles` liest im Hintergrund Metadaten; ein Stub genuegt, damit dieser
        // Aufruf nicht an einem fehlenden echten Service scheitert (siehe Test
        // "zaehlt das nach dem ersten Hochladen automatisch geoeffnete Bild").
        metadataReader: { read: () => Promise.resolve(pendingMetadata()) },
      });
      return component;
    }

    describe('ImageOptimizerComponent – Fortschrittsanzeige', () => {
      it('markiert ein Bild als durchgesehen, sobald es aktiv gesetzt wird', async () => {
        const component = createComponent([image('a'), image('b')]);

        component.setActiveImage('a');

        expect(component.images().find((entry) => entry.id === 'a')?.reviewed).toBe(true);
        expect(component.images().find((entry) => entry.id === 'b')?.reviewed).toBe(false);
      });

      it('laesst ein bereits durchgesehenes Bild beim erneuten Anzeigen unveraendert', async () => {
        const component = createComponent([image('a', { reviewed: true })]);

        component.setActiveImage('a');

        expect(component.images().find((entry) => entry.id === 'a')?.reviewed).toBe(true);
      });

      it('tut beim Anzeigen waehrend eines laufenden Exports nichts', async () => {
        const component = createComponent([image('a')]);
        Object.assign(component, { isBusy: signal(true) });

        component.setActiveImage('a');

        expect(component.images().find((entry) => entry.id === 'a')?.reviewed).toBe(false);
      });

      it('schaltet die Markierung von Hand in beide Richtungen um', async () => {
        const component = createComponent([image('a')]);

        component.toggleReviewed('a');
        expect(component.images().find((entry) => entry.id === 'a')?.reviewed).toBe(true);

        component.toggleReviewed('a');
        expect(component.images().find((entry) => entry.id === 'a')?.reviewed).toBe(false);
      });

      it('schaltet die Markierung waehrend eines laufenden Exports nicht um', async () => {
        const component = createComponent([image('a')]);
        Object.assign(component, { isBusy: signal(true) });

        component.toggleReviewed('a');

        expect(component.images().find((entry) => entry.id === 'a')?.reviewed).toBe(false);
      });

      it('zaehlt die durchgesehenen Bilder ueber den echten Zustand statt einem festen Wert', async () => {
        const component = createComponent([
          image('a', { reviewed: true }),
          image('b'),
          image('c', { reviewed: true }),
        ]);

        expect(component.reviewedCount()).toBe(2);

        component.toggleReviewed('b');

        expect(component.reviewedCount()).toBe(3);
      });

      it('zaehlt das nach dem ersten Hochladen automatisch geoeffnete Bild bereits mit', async () => {
        const component = TestBed.runInInjectionContext(() => new ImageOptimizerComponent());

        await component.addFiles([jpegFile('first.jpg')]);

        expect(component.activeImageId()).toBe(component.images()[0]?.id);
        expect(component.images()[0]?.reviewed).toBe(true);
        expect(component.reviewedCount()).toBe(1);
      });
    });
  });

  describe('Aktionsmeldungen', () => {
    /**
     * Baut die Komponente per `Object.create`/`Object.assign` statt ueber den
     * echten Konstruktor - dieser Block braucht keine echten Signale, nur
     * gezielte Stubs fuer Export und Toast. Eigener Name statt des
     * modulweiten `createComponent()`, damit ein Aufraeumen der vermeintlichen
     * Doppelung diese Fassung nicht versehentlich verdraengt.
     *
     * Ohne `images`/`platforms` bleiben es null Dateien - die Renderschleife
     * laeuft dann gar nicht erst an, und `exportImages()` nimmt den ZIP-Pfad
     * mit einem leeren Archiv. Mit Bildern durchlaeuft sie die Schleife
     * wirklich; `imageExport.create` ist dafuer immer gestubbt.
     */
    function createComponentWithStubs(
      options: {
        readonly pack?: () => Promise<Blob>;
        readonly images?: readonly OptimizerImage[];
        readonly platforms?: readonly PlatformProfile[];
      } = {},
    ) {
      const { pack = async () => new Blob(), images = [], platforms = [] } = options;
      const toast = new ToastService();
      const download = vi.fn();
      const zipPack = vi.fn(pack);
      const component = Object.create(ImageOptimizerComponent.prototype) as ImageOptimizerComponent;
      Object.assign(component, {
        toast,
        isBusy: signal(false),
        rotationsPending: () => false,
        resolutionIssue: () => false,
        images: signal(images),
        selectedPlatforms: () => platforms,
        error: signal<string | null>(null),
        // Wird im `finally` von `exportImages()` unbedingt zurueckgesetzt -
        // ohne dieses Signal wuerde der Aufruf mit einer TypeError abbrechen.
        exportProgress: signal<{ done: number; total: number } | null>(null),
        baseName: () => '',
        imageExport: { create: vi.fn().mockResolvedValue(new Blob()) },
        zipExport: { pack: zipPack },
        download,
      });
      return { component, toast, download, zipPack };
    }

    /** Ein Bild ohne besondere Merkmale, fuer Tests, die nur seine Anzahl brauchen. */
    function stubImage(id: string): OptimizerImage {
      return {
        id,
        file: jpegFile(`${id}.jpg`),
        dataUrl: `blob:${id}`,
        crops: {},
        rotation: 0,
        loadError: null,
        naturalSize: null,
        reviewed: false,
        adjustments: defaultAdjustments(),
        metadata: pendingMetadata(),
      };
    }

    /**
     * Steht fuer die Dauer eines Tests anstelle des globalen `Image` bereit
     * und laedt sofort. Ein echtes `<img>` dekodiert unter jsdom keine
     * Datenurl - ohne diese Attrappe kaeme `loadImage()` in `exportImages()`
     * nie ueber sein `onload` hinaus.
     */
    class StubImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readonly naturalWidth = 800;
      readonly naturalHeight = 600;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }

    describe('ImageOptimizerComponent – Aktionsmeldungen', () => {
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      it('bestätigt einen abgeschlossenen Export', async () => {
        const { component, toast } = createComponentWithStubs({ pack: async () => new Blob() });

        await component.exportImages();

        expect(toast.toasts()[0]).toMatchObject({
          type: 'success',
          title: 'Bilder wurden exportiert.',
        });
      });

      it('meldet einen Exportfehler persistent mit der Ausnahmebeschreibung', async () => {
        const { component, toast } = createComponentWithStubs({
          pack: async () => {
            throw new Error('ZIP konnte nicht erstellt werden');
          },
        });

        await component.exportImages();

        expect(toast.toasts()[0]).toMatchObject({
          type: 'error',
          title: 'Bilder konnten nicht exportiert werden.',
          description: 'ZIP konnte nicht erstellt werden',
          persistent: true,
        });
      });

      it('liest die Exportzeit nur einmal und benennt das Archiv danach', async () => {
        const { component, download } = createComponentWithStubs({ pack: async () => new Blob() });

        await component.exportImages();

        expect(download).toHaveBeenCalledTimes(1);
        const [, archiveFileName] = download.mock.calls[0] as [Blob, string];
        expect(archiveFileName).toMatch(/^\d{4}-\d{2}-\d{2}-\d{4}\.zip$/);
      });

      it('laedt eine einzelne Datei direkt herunter, ohne ZIP', async () => {
        vi.stubGlobal('Image', StubImage);
        // Ein Bild fuer eine Plattform ist genau eine Datei - dafuer braucht es
        // keine Huelle, sie landet als JPEG direkt im Download-Ordner.
        const platform = PLATFORM_PROFILES.find((p) => p.id === 'kleinanzeigen')!;
        const { component, download, zipPack } = createComponentWithStubs({
          images: [stubImage('a')],
          platforms: [platform],
        });

        await component.exportImages();

        expect(zipPack).not.toHaveBeenCalled();
        expect(download).toHaveBeenCalledTimes(1);
        const [, fileName] = download.mock.calls[0] as [Blob, string];
        expect(fileName).toMatch(/-01\.jpg$/);
      });

      it('packt mehrere Dateien in ein ZIP', async () => {
        vi.stubGlobal('Image', StubImage);
        const platform = PLATFORM_PROFILES.find((p) => p.id === 'kleinanzeigen')!;
        const { component, download, zipPack } = createComponentWithStubs({
          images: [stubImage('a'), stubImage('b')],
          platforms: [platform],
        });

        await component.exportImages();

        expect(zipPack).toHaveBeenCalledTimes(1);
        const [, archiveFileName] = download.mock.calls[0] as [Blob, string];
        expect(archiveFileName).toMatch(/\.zip$/);
      });
    });

    describe('ImageOptimizerComponent – Aufnahmedatum im Export', () => {
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      /**
       * Baut die Komponente mit genau einem Bild, dessen Metadaten ein
       * bekanntes Aufnahmedatum tragen, und stubbt `imageExport.create` -
       * damit sich pruefen laesst, was `exportImages()` als fuenftes
       * Argument tatsaechlich uebergibt. Ohne diesen Test liesse sich das
       * Argument streichen, ohne dass irgendein Test es bemerkt.
       */
      function createComponentWithImage(capturedAt: Date | null) {
        vi.stubGlobal('Image', StubImage);

        const toast = new ToastService();
        const download = vi.fn();
        const create = vi.fn().mockResolvedValue(new Blob());
        const image: OptimizerImage = {
          id: 'a',
          file: jpegFile('a.jpg'),
          dataUrl: 'blob:a',
          crops: {},
          rotation: 0,
          loadError: null,
          naturalSize: null,
          reviewed: false,
          adjustments: defaultAdjustments(),
          metadata: { ...pendingMetadata(), status: 'read', capturedAt },
        };
        // "Kleinanzeigen" nennt keine Mindestmasse - so haengt der Test nicht
        // davon ab, ob die Attrappen-Groesse eine andere Plattform erfuellt.
        const platform = PLATFORM_PROFILES.find((p) => p.id === 'kleinanzeigen')!;
        const component = Object.create(
          ImageOptimizerComponent.prototype,
        ) as ImageOptimizerComponent;
        Object.assign(component, {
          toast,
          isBusy: signal(false),
          rotationsPending: () => false,
          resolutionIssue: () => false,
          images: signal([image]),
          selectedPlatforms: () => [platform],
          error: signal<string | null>(null),
          exportProgress: signal<{ done: number; total: number } | null>(null),
          baseName: () => '',
          imageExport: { create },
          zipExport: { pack: vi.fn(async () => new Blob()) },
          download,
        });
        return { component, create };
      }

      it('reicht das gelesene Aufnahmedatum bis zum Aufruf von imageExport.create durch', async () => {
        const capturedAt = new Date(2026, 4, 17, 9, 5, 3);
        const { component, create } = createComponentWithImage(capturedAt);

        await component.exportImages();

        expect(create).toHaveBeenCalledTimes(1);
        const args = create.mock.calls[0] as unknown[];
        expect(args[4]).toBe(capturedAt);
      });
    });
  });

  describe('ImageOptimizerComponent – Zuschnitt vorbelegen', () => {
    beforeAll(() => TestBed.resetTestingModule());

    /**
     * Die echte Messung laeuft ueber ein `Image`-Element, das in jsdom nie
     * laedt. Der Test setzt die Groesse deshalb so, wie `measureNaturalSize`
     * es tut, und prueft die daran haengende Vorbelegung.
     */
    function withSize(component: ImageOptimizerComponent, id: string, size: Size): void {
      component.applyNaturalSize(id, size);
    }

    it('gibt jeder gewaehlten Plattform ihr Maximum, sobald die Groesse bekannt ist', async () => {
      const component = createComponent();
      component.togglePlatform('ebay');
      component.togglePlatform('vinted');
      await component.addFiles([jpegFile('a.jpg')]);
      const id = component.images()[0].id;

      withSize(component, id, { width: 3000, height: 4000 });

      const crops = component.images()[0].crops;
      expect(crops.vinted!.width).toBeCloseTo(2666.6667, 3);
      expect(crops.ebay!.width).toBeCloseTo(3000, 3);
    });

    it('gibt einer spaeter zugewaehlten Plattform ebenfalls ihr Maximum', async () => {
      // Der gemeldete Fall: eBay steht, Vinted kommt dazu. Ohne die Regel
      // erbte Vinted vom eBay-Quadrat und waere um ein Drittel zu schmal.
      const component = createComponent();
      component.togglePlatform('ebay');
      await component.addFiles([jpegFile('a.jpg')]);
      const id = component.images()[0].id;
      withSize(component, id, { width: 3000, height: 4000 });

      component.togglePlatform('vinted');

      expect(component.images()[0].crops.vinted!.width).toBeCloseTo(2666.6667, 3);
    });

    it('erbt vom aktiven Rahmen, sobald der Nutzer gezogen hat', async () => {
      const component = createComponent();
      component.togglePlatform('ebay');
      await component.addFiles([jpegFile('a.jpg')]);
      const id = component.images()[0].id;
      withSize(component, id, { width: 3000, height: 4000 });

      component.saveCrop(id, { x: 400, y: 600, width: 1500, height: 1500 });
      component.togglePlatform('vinted');

      expect(component.images()[0].crops.vinted!.width).toBeCloseTo(1000, 3);
    });
  });

  describe('ImageOptimizerComponent – Drehung belegt Zuschnitt neu vor', () => {
    beforeAll(() => TestBed.resetTestingModule());

    /**
     * Die echte Drehung rendert auf eine `<canvas>` und dekodiert die Datei
     * ueber `createImageBitmap`/`Image` - beides liefert unter jsdom kein
     * brauchbares Ergebnis. Der Stub liefert stattdessen direkt die gedrehte
     * Groesse, damit sich pruefen laesst, womit `rotate()` die Zuschnitte
     * danach vorbelegt.
     */
    class StubRotationService {
      rotate(_file: File, _quarters: 0 | 1 | 2 | 3): Promise<{ dataUrl: string; size: Size }> {
        return Promise.resolve({ dataUrl: 'blob:rotated', size: { width: 4000, height: 3000 } });
      }
    }

    function createComponent(): ImageOptimizerComponent {
      TestBed.configureTestingModule({
        providers: [{ provide: ImageRotationService, useValue: new StubRotationService() }],
      });
      return TestBed.runInInjectionContext(() => new ImageOptimizerComponent());
    }

    it('belegt nach einer Drehung die Zuschnitte mit dem Maximum der gedrehten Groesse neu vor', async () => {
      const component = createComponent();
      component.togglePlatform('ebay');
      await component.addFiles([jpegFile('a.jpg')]);
      const id = component.images()[0].id;
      component.applyNaturalSize(id, { width: 3000, height: 4000 });

      // Ein vom Nutzer gezogener Rahmen bezieht sich auf die ungedrehte
      // Geometrie - er darf nach der Drehung nicht einfach uebernommen werden.
      const beforeRect = { x: 400, y: 600, width: 1500, height: 1500 };
      component.saveCrop(id, beforeRect);
      expect(component.images()[0].crops.ebay).toEqual(beforeRect);

      await component.rotate(id);

      const ebayRatio = component.selectedPlatforms().find((p) => p.id === 'ebay')!.exportRatio;
      const expected = maximumCrop({ width: 4000, height: 3000 }, ebayRatio);
      const rotated = component.images()[0].crops.ebay;

      expect(rotated).toEqual(expected);
      expect(rotated).not.toEqual(beforeRect);
    });
  });
});

describe('ImageOptimizerComponent – Metadaten-Fenster', () => {
  beforeAll(() => TestBed.resetTestingModule());

  function createComponent(): ImageOptimizerComponent {
    return TestBed.runInInjectionContext(() => new ImageOptimizerComponent());
  }

  it('startet geschlossen', async () => {
    const component = createComponent();

    expect(component.isMetadataOpen()).toBe(false);
  });

  it('bleibt fuer das aktive Bild offen, wenn isMetadataOpen gesetzt wird', async () => {
    const component = createComponent();
    await component.addFiles([jpegFile('a.jpg')]);

    component.isMetadataOpen.set(true);

    expect(component.isMetadataOpen()).toBe(true);
    expect(component.activeImage()).not.toBeNull();
  });

  it('schliesst sich wieder, wenn das Fenster das Schliessen meldet', async () => {
    const component = createComponent();
    await component.addFiles([jpegFile('a.jpg')]);
    component.isMetadataOpen.set(true);

    component.isMetadataOpen.set(false);

    expect(component.isMetadataOpen()).toBe(false);
  });
});

describe('ImageOptimizerComponent – Exportfortschritt', () => {
  beforeAll(() => TestBed.resetTestingModule());

  function createComponent(): ImageOptimizerComponent {
    return TestBed.runInInjectionContext(() => new ImageOptimizerComponent());
  }

  it('zeigt waehrend des Exports, wie weit er ist', async () => {
    const component = createComponent();

    component.reportExportProgress(3, 12);

    const status = component.exportStatus();
    expect(status.kind).toBe('progress');
    expect(status.title).toContain('3');
    expect(status.title).toContain('12');
  });

  it('zeigt nach dem Ende wieder den Bereitschaftstext', async () => {
    // Bliebe der Fortschritt stehen, saehe ein fertiger Export wie ein
    // haengengebliebener aus.
    const component = createComponent();
    component.togglePlatform('ebay');
    component.reportExportProgress(12, 12);

    component.reportExportProgress(null, null);

    expect(component.exportStatus().kind).not.toBe('progress');
  });
});

describe('ImageOptimizerComponent – Exportvorschau je Kachel', () => {
  beforeAll(() => TestBed.resetTestingModule());

  function createComponent(): ImageOptimizerComponent {
    return TestBed.runInInjectionContext(() => new ImageOptimizerComponent());
  }

  describe('issuesByPlatform', () => {
    it('bleibt leer, solange kein Bild aktiv ist', async () => {
      const component = createComponent();
      component.togglePlatform('ebay');

      expect(component.issuesByPlatform().size).toBe(0);
    });

    it('nennt nur Plattformen, deren Ausgabe die Mindestmasse unterschreitet', async () => {
      const component = createComponent();
      component.togglePlatform('ebay');
      component.togglePlatform('kleinanzeigen');
      await component.addFiles([jpegFile('a.jpg')]);
      const id = component.images()[0].id;

      // Kleinanzeigen nennt keine Mindestmasse, eBay verlangt 500 px.
      component.applyNaturalSize(id, { width: 300, height: 300 });

      const issues = component.issuesByPlatform();
      expect(issues.has('ebay')).toBe(true);
      expect(issues.get('ebay')).toEqual({ width: 300, height: 300 });
      expect(issues.has('kleinanzeigen')).toBe(false);
    });

    it('ist wieder leer, sobald ein groesserer Ausschnitt gewaehlt wird', async () => {
      const component = createComponent();
      component.togglePlatform('ebay');
      await component.addFiles([jpegFile('a.jpg')]);
      const id = component.images()[0].id;
      component.applyNaturalSize(id, { width: 300, height: 300 });

      expect(component.issuesByPlatform().has('ebay')).toBe(true);

      component.applyNaturalSize(id, { width: 3000, height: 3000 });

      expect(component.issuesByPlatform().has('ebay')).toBe(false);
    });
  });

  describe('enlargedPlatform', () => {
    it('bleibt geschlossen, solange keine Kennung gemerkt ist', async () => {
      const component = createComponent();

      expect(component.enlargedPlatform()).toBeNull();
    });

    it('loest die gemerkte Kennung auf ein ausgewaehltes Profil auf', async () => {
      const component = createComponent();
      component.togglePlatform('vinted');

      component.enlargedPlatformId.set('vinted');

      expect(component.enlargedPlatform()?.id).toBe('vinted');
    });

    it('haelt das Fenster nicht offen, sobald die Plattform abgewaehlt wird', async () => {
      // Ueber `selectedPlatforms()` statt `platformById()` aufgeloest -
      // sonst zeigte das Fenster nach dem Abwaehlen weiter ein Profil, fuer
      // das es gar keinen Ausschnitt mehr gibt.
      const component = createComponent();
      component.togglePlatform('vinted');
      component.enlargedPlatformId.set('vinted');

      component.togglePlatform('vinted');

      expect(component.enlargedPlatform()).toBeNull();
    });
  });
});

describe('ImageOptimizerComponent – Umsortieren per Ziehen', () => {
  beforeAll(() => TestBed.resetTestingModule());

  it('verschiebt ein Bild an die abgelegte Position', async () => {
    const component = createComponent();
    await component.addFiles([jpegFile('a.jpg'), jpegFile('b.jpg'), jpegFile('c.jpg')]);
    const [a, b, c] = component.images().map((image) => image.id);

    component.reorderImage(2, 0);

    expect(component.images().map((image) => image.id)).toEqual([c, a, b]);
  });

  it('laesst die Reihenfolge waehrend eines Exports in Ruhe', async () => {
    const component = createComponent();
    await component.addFiles([jpegFile('a.jpg'), jpegFile('b.jpg')]);
    const before = component.images().map((image) => image.id);
    component.isBusy.set(true);

    component.reorderImage(1, 0);

    expect(component.images().map((image) => image.id)).toEqual(before);
  });
});
