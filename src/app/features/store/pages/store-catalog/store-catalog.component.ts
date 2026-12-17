import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { CurrencyPipe } from '@angular/common';
import {
  LucideDynamicIcon,
  LucideSearch as Search,
  LucideSlidersHorizontal as SlidersHorizontal,
  LucideShoppingBag as ShoppingBag,
  LucideCheckCircle2 as CheckCircle2,
  LucideSparkles as Sparkles,
  LucideTag as Tag,
  LucideEye as Eye,
  LucideTruck as Truck,
  LucideShieldCheck as ShieldCheck,
  LucideRotateCcw as RotateCcw,
  LucideStar as Star,
  LucideChevronDown as ChevronDown,
  LucideArrowRight as ArrowRight,
  LucideFlame as Flame,
  LucideWrench as Wrench,
  LucideLaptop as Laptop,
  LucideHeadphones as Headphones,
  LucideGamepad2 as Gamepad2,
  LucideHome as Home,
  LucideCheck as Check,
  LucideBadgePercent as BadgePercent,
  LucideHelpCircle as HelpCircle,
  LucideMail as Mail,
  LucideZap as Zap,
} from '@lucide/angular';
import { StoreService } from '../../../../core/services/store.service';
import { SellableItemRef } from '../../../../core/models/store.models';
import { MediaService } from '../../../../core/services/media.service';
import { productStorePath } from '../../../../core/utils/product-seo';
import { toSignal } from '@angular/core/rxjs-interop';
import { storeCatalogCards } from '../../utils/store-product-groups';

interface FaqItem {
  question: string;
  answer: string;
}

interface Testimonial {
  name: string;
  city: string;
  rating: number;
  item: string;
  text: string;
}

@Component({
  selector: 'app-store-catalog',
  imports: [RouterLink, ReactiveFormsModule, CurrencyPipe, LucideDynamicIcon],
  templateUrl: './store-catalog.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StoreCatalogComponent {
  readonly storeService = inject(StoreService);
  private readonly mediaService = inject(MediaService);
  readonly productStorePath = productStorePath;

  // Lucide Icons
  readonly searchIcon = Search;
  readonly filterIcon = SlidersHorizontal;
  readonly bagIcon = ShoppingBag;
  readonly checkCircleIcon = CheckCircle2;
  readonly sparklesIcon = Sparkles;
  readonly tagIcon = Tag;
  readonly eyeIcon = Eye;
  readonly truckIcon = Truck;
  readonly shieldIcon = ShieldCheck;
  readonly returnIcon = RotateCcw;
  readonly starIcon = Star;
  readonly chevronDownIcon = ChevronDown;
  readonly arrowRightIcon = ArrowRight;
  readonly flameIcon = Flame;
  readonly wrenchIcon = Wrench;
  readonly laptopIcon = Laptop;
  readonly headphonesIcon = Headphones;
  readonly gamepadIcon = Gamepad2;
  readonly homeIcon = Home;
  readonly checkIcon = Check;
  readonly percentIcon = BadgePercent;
  readonly helpIcon = HelpCircle;
  readonly mailIcon = Mail;
  readonly zapIcon = Zap;

  // Filter & Search Controls
  readonly searchControl = new FormControl('');
  private readonly searchQuery = toSignal(this.searchControl.valueChanges, { initialValue: '' });
  readonly selectedCategory = signal<string>('all');
  readonly selectedCondition = signal<string>('all');
  readonly sortBy = signal<'newest' | 'price_asc' | 'price_desc' | 'savings'>('newest');

  // Interactive UI State
  readonly openFaqIndex = signal<number | null>(null);
  readonly addedItemId = signal<string | null>(null);
  readonly newsletterEmail = new FormControl('');
  readonly newsletterSubscribed = signal<boolean>(false);

  readonly displayProducts = computed(() => storeCatalogCards(this.storeService.publicProducts()));

  // Dynamic Categories from available store products
  readonly categories = computed(() => {
    const items = this.displayProducts();
    const cats = new Set<string>();
    for (const item of items) {
      if (item.category) cats.add(item.category);
    }
    return Array.from(cats);
  });

  // Top Deals / Featured Products (First 4 items or like_new / new)
  readonly featuredDeals = computed(() => {
    const items = this.displayProducts();
    return items.slice(0, 4);
  });

  // Filtered & Sorted Products
  readonly filteredProducts = computed(() => {
    let items = [...this.displayProducts()];
    const query = this.searchQuery()?.toLowerCase().trim() || '';
    const cat = this.selectedCategory();
    const cond = this.selectedCondition();
    const sort = this.sortBy();

    if (query) {
      items = items.filter(
        (i) =>
          i.title.toLowerCase().includes(query) ||
          i.brand?.toLowerCase().includes(query) ||
          i.model?.toLowerCase().includes(query) ||
          i.category?.toLowerCase().includes(query) ||
          i.sku?.toLowerCase().includes(query),
      );
    }

    if (cat !== 'all') {
      items = items.filter((i) => i.category === cat);
    }

    if (cond !== 'all') {
      items = items.filter((i) => i.condition === cond);
    }

    // Sorting
    return items.sort((a, b) => {
      const priceA = this.getItemPrice(a);
      const priceB = this.getItemPrice(b);
      const origA = this.getOriginalPrice(a);
      const origB = this.getOriginalPrice(b);
      const savingsA = origA - priceA;
      const savingsB = origB - priceB;

      if (sort === 'price_asc') return priceA - priceB;
      if (sort === 'price_desc') return priceB - priceA;
      if (sort === 'savings') return savingsB - savingsA;
      const timeB = b.created_at ? new Date(b.created_at).getTime() : 0;
      const timeA = a.created_at ? new Date(a.created_at).getTime() : 0;
      return timeB - timeA;
    });
  });

  // Testimonials
  readonly testimonials: Testimonial[] = [
    {
      name: 'Michael K.',
      city: 'Berlin',
      rating: 5,
      item: 'Bosch Professional Akku-Bohrschrauber',
      text: 'Super schneller Versand! Das Gerät war wie neu, sauber verpackt und funktioniert einwandfrei. Werde definitiv wieder bestellen!',
    },
    {
      name: 'Sarah T.',
      city: 'München',
      rating: 5,
      item: 'Apple AirPods Pro (2. Gen)',
      text: 'Erst war ich skeptisch wegen Second-Hand, aber der Zustand war absolut makellos. Rechnung mit § 25a UStG lag direkt bei. Top Händler!',
    },
    {
      name: 'Dennis W.',
      city: 'Hamburg',
      rating: 5,
      item: 'Sony WH-1000XM4 Kopfhörer',
      text: 'Schnäppchen des Jahres! Über 100€ ggü. Neupreis gespart. Nach 2 Tagen war das Paket bei mir. 5 Sterne!',
    },
  ];

  // FAQs
  readonly faqs: FaqItem[] = [
    {
      question: 'Wie werden die Artikel vor dem Verkauf geprüft?',
      answer:
        'Jeder Artikel durchläuft vor der Freigabe einen mehrstufigen Qualitätscheck: Technische Funktionstests, Reinigung, Prüfung aller Anschlüsse und Zubehörteile sowie eine ehrliche optische Zustandsklassifizierung.',
    },
    {
      question: 'Welche Zahlungsmethoden stehen zur Verfügung?',
      answer:
        'Du kannst sicher und bequem mit PayPal, Kreditkarte (Visa, Mastercard, Amex via Stripe), Klarna / Sofortüberweisung, normaler Banküberweisung oder in bar bei persönlicher Abholung bezahlen.',
    },
    {
      question: 'Wie schnell erfolgt der Versand und was kostet er?',
      answer:
        'Wir versenden alle Bestellungen innerhalb von 24 Stunden per DHL Paket oder Hermes inklusive Sendungsverfolgung. Ab einem Bestellwert von 50 € ist der Versand innerhalb Deutschlands komplett kostenlos.',
    },
    {
      question: 'Habe ich ein Rückgaberecht?',
      answer:
        'Ja, selbstverständlich! Als gewerblicher Händler gewähren wir dir das volle gesetzliche 14-tägige Widerrufsrecht. Sollte dir ein Artikel nicht gefallen, kannst du ihn unkompliziert zurücksenden.',
    },
    {
      question: 'Wie wird die Mehrwertsteuer auf der Rechnung ausgewiesen?',
      answer:
        'Da es sich um geprüfte Gebrauchtgegenstände handelt, unterliegen unsere Verkäufe der Differenzbesteuerung nach § 25a UStG. Du erhältst eine ordnungsgemäße Rechnung, die USt. wird jedoch nicht gesondert ausgewiesen.',
    },
  ];

  getConditionBadge(condition?: string): { label: string; class: string } {
    switch (condition) {
      case 'new':
        return {
          label: 'Neu & OVP',
          class: 'bg-shop-success-50 text-shop-success-700 border-shop-success-200',
        };
      case 'like_new':
        return {
          label: 'Wie neu',
          class: 'bg-shop-info-50 text-shop-info-700 border-shop-info-200',
        };
      case 'very_good':
        return {
          label: 'Sehr gut',
          class: 'bg-shop-accent-50 text-shop-accent-700 border-shop-accent-200',
        };
      case 'used':
        return {
          label: 'Gebraucht',
          class: 'bg-shop-warning-50 text-shop-warning-700 border-shop-warning-200',
        };
      case 'heavily_used':
        return {
          label: 'Stark gebraucht',
          class: 'bg-shop-notice-50 text-shop-notice-700 border-shop-notice-200',
        };
      default:
        return { label: 'Geprüft', class: 'bg-shop-fill text-shop-body border-shop-line' };
    }
  }

  getItemPrice(item: SellableItemRef): number {
    return item.unitPrice ?? 0;
  }

  getOriginalPrice(item: SellableItemRef): number {
    const price = this.getItemPrice(item);
    // Estimated MSRP multiplier based on condition
    switch (item.condition) {
      case 'new':
        return Math.round(price * 1.2);
      case 'like_new':
        return Math.round(price * 1.4);
      case 'very_good':
        return Math.round(price * 1.6);
      default:
        return Math.round(price * 1.8);
    }
  }

  getDiscountPercent(item: SellableItemRef): number {
    const orig = this.getOriginalPrice(item);
    const curr = this.getItemPrice(item);
    if (orig <= curr) return 0;
    return Math.round(((orig - curr) / orig) * 100);
  }

  getItemThumbnail(item: SellableItemRef): string | null {
    if (item.thumbnailPath) return this.mediaService.getMediaUrl(item.thumbnailPath) || null;
    if (item.media && item.media.length > 0) {
      const primary = item.media.find((m) => m.is_primary) || item.media[0];
      return this.mediaService.getMediaUrl(primary.storage_path) || null;
    }
    return null;
  }

  onAddToCart(item: SellableItemRef, event?: Event): void {
    if (event) event.stopPropagation();
    this.storeService.addToCart(item, 1);
    this.addedItemId.set(item.id);
    setTimeout(() => {
      if (this.addedItemId() === item.id) {
        this.addedItemId.set(null);
      }
    }, 2000);
  }

  toggleFaq(index: number): void {
    if (this.openFaqIndex() === index) {
      this.openFaqIndex.set(null);
    } else {
      this.openFaqIndex.set(index);
    }
  }

  onSubscribeNewsletter(): void {
    if (this.newsletterEmail.valid && this.newsletterEmail.value) {
      this.newsletterSubscribed.set(true);
      this.newsletterEmail.reset();
    }
  }

  scrollToCatalog(): void {
    const el = document.getElementById('catalog-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }
}
