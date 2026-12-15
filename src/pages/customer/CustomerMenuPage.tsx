import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Globe,
  Minus,
  Pencil,
  Phone,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShoppingBag,
  Sparkles,
  Trash2,
  User,
  Users,
  UtensilsCrossed,
  WifiOff,
  X,
} from 'lucide-react';
import { DishImage } from '../../components/DishImage';
import { useToast } from '../../context/ToastContext';
import type { Category, Language, MenuItem, OrderRecord, RestaurantSettings } from '../../types';
import { ApiError, apiFetch, formatINR, formatTimeOnly } from '../../utils/api';
import { HERO_DINING_IMAGE } from '../../utils/foodPhotos';
import {
  enqueueOrder,
  flushOrderQueue,
  isRetryableNetworkError,
  readQueuedOrders,
  removeQueuedOrder,
  submitOrderToServer,
  type QueuedOrder,
} from '../../utils/orderQueue';

interface CartLine {
  menuItemId: number;
  quantity: number;
  specialInstructions: string;
}

const QUICK_NOTES = {
  en: ['Less spicy', 'Extra spicy', 'Less oil', 'Serve together', 'No onion/garlic'],
  ta: ['காரம் குறைவு', 'அதிக காரம்', 'எண்ணெய் குறைவு', 'ஒன்றாக பரிமாறவும்'],
} as const;

const UI_COPY = {
  en: {
    searchPlaceholder: 'Search biryani, dosa, starters...',
    allCategories: 'All',
    recommendedSection: 'Chef Specials & Popular',
    menuSection: 'Menu',
    unavailable: 'Sold Out',
    add: 'Add',
    prepEst: 'min',
    trayTitle: 'Your Order Tray',
    emptyTray: 'Your tray is empty. Tap + Add on any dish to begin.',
    itemNotesPlaceholder: 'Note for this dish (optional)',
    orderNotesLabel: 'Kitchen Note for Entire Order (Optional)',
    orderNotesPlaceholder: 'e.g. Less oil, bring starters first...',
    quickNotesLabel: 'Quick requests:',
    subtotal: 'Subtotal',
    tax: 'GST / Tax',
    serviceCharge: 'Service Charge',
    grandTotal: 'Estimated Total',
    placeOrder: 'Send Order to Kitchen',
    addToSameBill: 'Add to Same Bill',
    placing: 'Sending to Kitchen...',
    addingToBill: 'Adding to Bill...',
    reviewTray: 'View Tray & Order',
    itemsCount: 'items',
    itemCountSingle: 'item',
    popularTag: 'Popular',
    recommendedTag: 'Chef Pick',
    trackOrder: 'Track Order',
    clearTray: 'Clear',
    estReadyPrefix: 'Est. kitchen prep:',
    queuedTitle: 'Orders Waiting to Sync',
    queuedDesc:
      'Connection was unstable. Saved on this device and will send to kitchen automatically once online.',
    queuedSyncing: 'Syncing orders...',
    syncNow: 'Sync Now',
    discard: 'Discard',
    savedLocallyToast:
      'Network unstable — order saved locally and will sync automatically when connected.',
    syncedToastPrefix: 'Synced to kitchen:',
    checkInTitle: 'Welcome! Quick Table Check-In',
    checkInSubtitle: 'Enter your name and phone number to browse the menu and place your order.',
    nameLabel: 'Your Name',
    namePlaceholder: 'e.g. Karthik',
    phoneLabel: 'Phone Number',
    phonePlaceholder: 'e.g. 98765 43210',
    guestsLabel: 'Guests at Table (Optional)',
    continueToMenu: 'Continue to Menu',
    saveGuestDetails: 'Save Details',
    orderingAs: 'Guest:',
    editGuest: 'Edit',
    nameRequiredErr: 'Please enter your name (at least 2 characters).',
    phoneRequiredErr: 'Please enter a valid 10-digit phone number.',
  },
  ta: {
    searchPlaceholder: 'உணவுகளைத் தேடுங்கள்...',
    allCategories: 'அனைத்தும்',
    recommendedSection: 'சிறப்பு & பிரபலமானவை',
    menuSection: 'உணவுப் பட்டியல்',
    unavailable: 'தற்போது இல்லை',
    add: 'சேர்',
    prepEst: 'நிமி',
    trayTitle: 'உங்கள் ஆர்டர் தட்டு',
    emptyTray: 'உங்கள் தட்டு காலியாக உள்ளது. உணவுகளைத் தேர்ந்தெடுக்கவும்.',
    itemNotesPlaceholder: 'இந்த உணவிற்கான குறிப்பு (விருப்பம்)',
    orderNotesLabel: 'சமையலறைக்கான சிறப்புக் குறிப்பு',
    orderNotesPlaceholder: 'எ.கா. காரம் குறைவாக, முதலில் ஸ்டார்ட்டர்...',
    quickNotesLabel: 'விரைவு குறிப்புகள்:',
    subtotal: 'மொத்த தொகை',
    tax: 'வரி (GST)',
    serviceCharge: 'சேவை கட்டணம்',
    grandTotal: 'மதிப்பிடப்பட்ட மொத்தம்',
    placeOrder: 'சமையலறைக்கு அனுப்புக',
    addToSameBill: 'இதே பில்லில் சேர்க்கவும்',
    placing: 'அனுப்புகிறது...',
    addingToBill: 'பில்லில் சேர்க்கிறது...',
    reviewTray: 'ஆர்டரைப் பார்',
    itemsCount: 'உணவுகள்',
    itemCountSingle: 'உணவு',
    popularTag: 'பிரபலம்',
    recommendedTag: 'சிறப்பு',
    trackOrder: 'ஆர்டர் நிலை',
    clearTray: 'அழி',
    estReadyPrefix: 'மதிப்பிடப்பட்ட நேரம்:',
    queuedTitle: 'ஒத்திசைக்கக் காத்திருக்கும் ஆர்டர்கள்',
    queuedDesc:
      'இணைய இணைப்பு நிலையற்றதாக உள்ளது. இணைப்பு திரும்பியதும் தானாக சமையலறைக்கு அனுப்பப்படும்.',
    queuedSyncing: 'ஆர்டர்கள் அனுப்பப்படுகின்றன...',
    syncNow: 'இப்போது அனுப்பு',
    discard: 'நீக்கு',
    savedLocallyToast:
      'இணையம் நிலையற்றது — ஆர்டர் சேமிக்கப்பட்டது, இணைப்பு திரும்பியதும் தானாக அனுப்பப்படும்.',
    syncedToastPrefix: 'சமையலறைக்கு அனுப்பப்பட்டது:',
    checkInTitle: 'நல்வரவு! மேசை பதிவு',
    checkInSubtitle: 'மெனுவைப் பார்க்கவும் ஆர்டர் செய்யவும் உங்கள் பெயர் மற்றும் கைபேசி எண்ணை உள்ளிடவும்.',
    nameLabel: 'உங்கள் பெயர்',
    namePlaceholder: 'எ.கா. கார்த்திக்',
    phoneLabel: 'கைபேசி எண்',
    phonePlaceholder: 'எ.கா. 98765 43210',
    guestsLabel: 'விருந்தினர் எண்ணிக்கை (விருப்பம்)',
    continueToMenu: 'மெனுவுக்குச் செல்லவும்',
    saveGuestDetails: 'விவரங்களைச் சேமி',
    orderingAs: 'விருந்தினர்:',
    editGuest: 'மாற்று',
    nameRequiredErr: 'தயவுசெய்து உங்கள் பெயரை உள்ளிடவும்.',
    phoneRequiredErr: 'சரியான 10 இலக்க கைபேசி எண்ணை உள்ளிடவும்.',
  },
} as const;

interface GuestProfile {
  name: string;
  phone: string;
  guestCount?: number;
}

export default function CustomerMenuPage() {
  const { tableId = '' } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const addToTokenParam = searchParams.get('addTo')?.trim() || '';

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [table, setTable] = useState<{
    id: number;
    name: string;
    capacity: number;
    table_code?: string;
    uniqueId?: string;
  } | null>(null);
  const [settings, setSettings] = useState<RestaurantSettings | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [activeBillOrder, setActiveBillOrder] = useState<OrderRecord | null>(null);
  const [billMode, setBillMode] = useState<'append' | 'new'>('append');

  const [lang, setLang] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('kaveri_lang');
      return saved === 'ta' ? 'ta' : 'en';
    } catch {
      return 'en';
    }
  });
  const [activeCategory, setActiveCategory] = useState<number | 'all'>('all');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderNotes, setOrderNotes] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingOrders, setPendingOrders] = useState<QueuedOrder[]>([]);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [lastSyncedToken, setLastSyncedToken] = useState<string | null>(null);
  const [guestProfile, setGuestProfile] = useState<GuestProfile | null>(null);
  const [guestModalOpen, setGuestModalOpen] = useState(false);
  const [guestNameInput, setGuestNameInput] = useState('');
  const [guestPhoneInput, setGuestPhoneInput] = useState('');
  const [guestCountInput, setGuestCountInput] = useState<number | undefined>(undefined);
  const [guestFormError, setGuestFormError] = useState('');
  const [popularOnly, setPopularOnly] = useState(false);
  const [detailDish, setDetailDish] = useState<MenuItem | null>(null);
  const syncLockRef = useRef(false);

  const queueScopeKey = tableId.trim() || 'default';
  const canonicalTableKey = table?.table_code || table?.uniqueId || queueScopeKey;
  const cartStorageKey = `kaveri_cart_${queueScopeKey}`;
  const menuCacheKey = `kaveri_menu_cache_${queueScopeKey}`;

  const [clientRequestId, setClientRequestId] = useState<string>(() => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  });

  useEffect(() => {
    try {
      localStorage.setItem('kaveri_lang', lang);
    } catch {
      // ignore
    }
  }, [lang]);

  useEffect(() => {
    setPendingOrders(readQueuedOrders(queueScopeKey));
    try {
      const saved = localStorage.getItem(cartStorageKey);
      setCart(saved ? (JSON.parse(saved) as CartLine[]) : []);
      setLastSyncedToken(localStorage.getItem(`kaveri_last_track_${queueScopeKey}`));
    } catch {
      setCart([]);
    }
  }, [cartStorageKey, queueScopeKey]);

  useEffect(() => {
    try {
      localStorage.setItem(cartStorageKey, JSON.stringify(cart));
    } catch {
      // ignore storage errors
    }
  }, [cart, cartStorageKey]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg('');

    let storedTrack = '';
    try {
      storedTrack = localStorage.getItem(`kaveri_last_track_${queueScopeKey}`) || '';
    } catch {
      // ignore
    }
    const preferredTrack = addToTokenParam || storedTrack;
    const queryStr = preferredTrack ? `?track=${encodeURIComponent(preferredTrack)}` : '';

    apiFetch<{
      table: { id: number; name: string; capacity: number; table_code?: string; uniqueId?: string };
      settings: RestaurantSettings;
      categories: Category[];
      items: MenuItem[];
      activeOrder?: OrderRecord | null;
    }>(`/api/public/menu/${encodeURIComponent(tableId)}${queryStr}`, { timeoutMs: 10000 })
      .then((data) => {
        if (!active) return;
        setTable(data.table);
        setSettings(data.settings);
        setCategories(data.categories);
        setItems(data.items.filter((i) => i.is_available === 1));
        if (data.activeOrder && data.activeOrder.payment_status === 'Pending' && data.activeOrder.overall_status !== 'REJECTED') {
          setActiveBillOrder(data.activeOrder);
          setBillMode('append');
          setLastSyncedToken(data.activeOrder.tracking_token);
        } else {
          setActiveBillOrder(null);
        }
        try {
          if (!localStorage.getItem('kaveri_lang') && data.settings?.default_language === 'ta') {
            setLang('ta');
          }
          localStorage.setItem(menuCacheKey, JSON.stringify(data));
        } catch {
          // ignore storage errors
        }
      })
      .catch((err) => {
        if (!active) return;
        const isAuthOrNotFound = err instanceof ApiError && (err.status === 403 || err.status === 404);
        if (!isAuthOrNotFound) {
          try {
            const cachedRaw = localStorage.getItem(menuCacheKey);
            if (cachedRaw) {
              const cached = JSON.parse(cachedRaw) as {
                table: { id: number; name: string; capacity: number; table_code?: string; uniqueId?: string };
                settings: RestaurantSettings;
                categories: Category[];
                items: MenuItem[];
                activeOrder?: OrderRecord | null;
              };
              setTable(cached.table);
              setSettings(cached.settings);
              setCategories(cached.categories);
              setItems(cached.items.filter((i) => i.is_available === 1));
              return;
            }
          } catch {
            // ignore corrupted cache
          }
        }
        setTable(null);
        setErrorMsg(err instanceof Error ? err.message : 'Unable to verify table QR code.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [tableId, menuCacheKey, queueScopeKey, addToTokenParam]);

  useEffect(() => {
    if (settings?.name) {
      document.title = `${settings.name} — Digital Menu`;
    }
  }, [settings?.name]);

  useEffect(() => {
    if (!table) return;
    try {
      const tableGuestRaw =
        localStorage.getItem(`kaveri_guest_${canonicalTableKey}`) ||
        localStorage.getItem(`kaveri_guest_${queueScopeKey}`);
      if (tableGuestRaw) {
        const parsed = JSON.parse(tableGuestRaw) as GuestProfile;
        if (parsed?.name?.trim() && parsed?.phone?.trim()) {
          setGuestProfile(parsed);
          setGuestNameInput(parsed.name);
          setGuestPhoneInput(parsed.phone);
          setGuestCountInput(parsed.guestCount);
          setGuestModalOpen(false);
          return;
        }
      }

      const lastDeviceRaw = localStorage.getItem('kaveri_guest_profile');
      if (lastDeviceRaw) {
        const prev = JSON.parse(lastDeviceRaw) as GuestProfile;
        setGuestNameInput(prev?.name || '');
        setGuestPhoneInput(prev?.phone || '');
        setGuestCountInput(prev?.guestCount);
      } else {
        setGuestNameInput('');
        setGuestPhoneInput('');
        setGuestCountInput(undefined);
      }
      setGuestProfile(null);
      setGuestModalOpen(true);
    } catch {
      setGuestModalOpen(true);
    }
  }, [table, canonicalTableKey, queueScopeKey]);

  const copy = UI_COPY[lang];

  const itemMap = useMemo(() => {
    const map = new Map<number, MenuItem>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);

  const cartQtyMap = useMemo(() => {
    const map = new Map<number, number>();
    for (const line of cart) map.set(line.menuItemId, line.quantity);
    return map;
  }, [cart]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of items) {
      counts.set(item.category_id, (counts.get(item.category_id) || 0) + 1);
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (activeCategory !== 'all' && item.category_id !== activeCategory) return false;
      if (popularOnly && item.is_popular !== 1 && item.is_recommended !== 1) return false;
      if (!q) return true;
      return (
        item.name_en.toLowerCase().includes(q) ||
        item.name_ta.toLowerCase().includes(q) ||
        item.description_en.toLowerCase().includes(q) ||
        item.description_ta.toLowerCase().includes(q)
      );
    });
  }, [items, activeCategory, popularOnly, search]);

  const highlightedItems = useMemo(
    () => items.filter((i) => i.is_available === 1 && (i.is_popular === 1 || i.is_recommended === 1)).slice(0, 4),
    [items]
  );

  const traySummary = useMemo(() => {
    let totalCount = 0;
    let subtotal = 0;
    let maxPrepMins = 0;
    for (const line of cart) {
      const dish = itemMap.get(line.menuItemId);
      if (!dish) continue;
      totalCount += line.quantity;
      subtotal += dish.price * line.quantity;
      if (dish.prep_duration_mins > maxPrepMins) {
        maxPrepMins = dish.prep_duration_mins;
      }
    }
    subtotal = Math.round(subtotal * 100) / 100;
    const taxPercent = settings?.tax_percent ?? 5;
    const scPercent = settings?.service_charge_percent ?? 2.5;
    const taxAmount = Math.round(((subtotal * taxPercent) / 100) * 100) / 100;
    const serviceChargeAmount = Math.round(((subtotal * scPercent) / 100) * 100) / 100;
    const grandTotal = Math.round((subtotal + taxAmount + serviceChargeAmount) * 100) / 100;
    return {
      totalCount,
      subtotal,
      taxPercent,
      taxAmount,
      scPercent,
      serviceChargeAmount,
      grandTotal,
      maxPrepMins,
    };
  }, [cart, itemMap, settings]);

  const addOne = (item: MenuItem) => {
    if (item.is_available !== 1) return;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.menuItemId === item.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: Math.min(50, next[idx].quantity + 1) };
        return next;
      }
      return [...prev, { menuItemId: item.id, quantity: 1, specialInstructions: '' }];
    });
  };

  const decrementOne = (menuItemId: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.menuItemId === menuItemId ? { ...c, quantity: c.quantity - 1 } : c))
        .filter((c) => c.quantity > 0)
    );
  };

  const removeLine = (menuItemId: number) => {
    setCart((prev) => prev.filter((c) => c.menuItemId !== menuItemId));
  };

  const updateLineNote = (menuItemId: number, note: string) => {
    setCart((prev) =>
      prev.map((c) => (c.menuItemId === menuItemId ? { ...c, specialInstructions: note } : c))
    );
  };

  const appendQuickNote = (noteText: string) => {
    setOrderNotes((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return noteText;
      if (trimmed.toLowerCase().includes(noteText.toLowerCase())) return prev;
      return `${trimmed}, ${noteText}`;
    });
  };

  const syncQueuedOrders = useCallback(
    async (forceAttempt = false) => {
      if (syncLockRef.current) return;
      const currentQueue = readQueuedOrders(queueScopeKey);
      const hasRetryable = currentQueue.some((o) => !o.blockedError);
      if (!hasRetryable) return;
      if (!forceAttempt && typeof navigator !== 'undefined' && navigator.onLine === false) return;

      syncLockRef.current = true;
      setSyncingQueue(true);
      try {
        const result = await flushOrderQueue(queueScopeKey);
        setPendingOrders(result.remaining);

        if (result.syncedOrders.length > 0) {
          const latest = result.syncedOrders[result.syncedOrders.length - 1];
          const tableCode = table?.table_code || table?.uniqueId || queueScopeKey;
          try {
            localStorage.setItem(`kaveri_last_track_${canonicalTableKey}`, latest.tracking_token);
            localStorage.setItem(`kaveri_last_track_${queueScopeKey}`, latest.tracking_token);
            localStorage.setItem(`kaveri_track_qr_${latest.tracking_token}`, tableCode);
          } catch {
            // ignore
          }
          setLastSyncedToken(latest.tracking_token);
          const numbers = result.syncedOrders.map((o) => o.order_number).join(', ');
          showToast(`${UI_COPY[lang].syncedToastPrefix} ${numbers}`, 'success');
        }
      } finally {
        syncLockRef.current = false;
        setSyncingQueue(false);
      }
    },
    [queueScopeKey, canonicalTableKey, table, lang, showToast]
  );

  useEffect(() => {
    if (table) {
      syncQueuedOrders();
    }

    const handleOnline = () => {
      syncQueuedOrders(true);
    };
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncQueuedOrders();
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const hasPendingRetryable = pendingOrders.some((o) => !o.blockedError);
    const interval = hasPendingRetryable ? setInterval(() => syncQueuedOrders(), 8000) : null;

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      if (interval) clearInterval(interval);
    };
  }, [table, pendingOrders, syncQueuedOrders]);

  const handleDiscardQueuedOrder = (reqId: string) => {
    setPendingOrders(removeQueuedOrder(queueScopeKey, reqId));
  };

  const openGuestEditor = () => {
    setGuestNameInput(guestProfile?.name || '');
    setGuestPhoneInput(guestProfile?.phone || '');
    setGuestCountInput(guestProfile?.guestCount);
    setGuestFormError('');
    setGuestModalOpen(true);
  };

  const handleGuestCheckInSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = guestNameInput.trim();
    const cleanPhone = guestPhoneInput.trim();
    const digitsOnly = cleanPhone.replace(/\D/g, '');

    if (cleanName.length < 2) {
      setGuestFormError(copy.nameRequiredErr);
      return;
    }
    if (digitsOnly.length < 10 || digitsOnly.length > 15) {
      setGuestFormError(copy.phoneRequiredErr);
      return;
    }

    const nextProfile: GuestProfile = {
      name: cleanName,
      phone: cleanPhone,
      guestCount: guestCountInput,
    };
    setGuestProfile(nextProfile);
    setGuestFormError('');
    setGuestModalOpen(false);

    try {
      const serialized = JSON.stringify(nextProfile);
      localStorage.setItem(`kaveri_guest_${canonicalTableKey}`, serialized);
      localStorage.setItem(`kaveri_guest_${queueScopeKey}`, serialized);
      localStorage.setItem('kaveri_guest_profile', serialized);
    } catch {
      // ignore storage errors
    }
  };

  const isAppendingToBill = Boolean(
    activeBillOrder &&
      activeBillOrder.payment_status === 'Pending' &&
      activeBillOrder.overall_status !== 'REJECTED' &&
      billMode === 'append'
  );

  const handlePlaceOrder = async () => {
    if (cart.length === 0 || submitting || !table) return;
    if (!guestProfile?.name?.trim() || !guestProfile?.phone?.trim()) {
      setDrawerOpen(false);
      openGuestEditor();
      return;
    }

    setSubmitting(true);
    const activeTableCode = table.table_code || table.uniqueId || tableId;
    const appendToken = isAppendingToBill ? activeBillOrder!.tracking_token : undefined;
    const orderLines = cart.map((c) => {
      const dish = itemMap.get(c.menuItemId);
      return {
        menuItemId: c.menuItemId,
        quantity: c.quantity,
        specialInstructions: c.specialInstructions,
        nameSnapshot: dish ? (lang === 'ta' ? dish.name_ta : dish.name_en) : `Dish #${c.menuItemId}`,
      };
    });

    const queueLocally = () => {
      const updatedQueue = enqueueOrder(queueScopeKey, {
        clientRequestId,
        tableId: activeTableCode,
        tableName: table.name,
        customerName: guestProfile.name,
        customerPhone: guestProfile.phone,
        guestCount: guestProfile.guestCount,
        items: orderLines,
        specialInstructions: orderNotes,
        estimatedTotal: traySummary.grandTotal,
        queuedAt: new Date().toISOString(),
        attempts: 1,
        appendTrackingToken: appendToken,
      });
      setPendingOrders(updatedQueue);
      setCart([]);
      setOrderNotes('');
      setDrawerOpen(false);
      try {
        localStorage.removeItem(cartStorageKey);
      } catch {
        // ignore
      }
      setClientRequestId(
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `req_${Date.now()}`
      );
      showToast(copy.savedLocallyToast, 'info');
    };

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      queueLocally();
      setSubmitting(false);
      return;
    }

    try {
      const order = await submitOrderToServer({
        tableId: activeTableCode,
        customerName: guestProfile.name,
        customerPhone: guestProfile.phone,
        guestCount: guestProfile.guestCount,
        items: orderLines,
        specialInstructions: orderNotes,
        clientRequestId,
        appendTrackingToken: appendToken,
      });
      setCart([]);
      setOrderNotes('');
      setActiveBillOrder(order);
      setBillMode('append');
      try {
        localStorage.removeItem(cartStorageKey);
        localStorage.setItem(`kaveri_last_track_${canonicalTableKey}`, order.tracking_token);
        localStorage.setItem(`kaveri_last_track_${queueScopeKey}`, order.tracking_token);
        localStorage.setItem(`kaveri_track_qr_${order.tracking_token}`, activeTableCode);
      } catch {
        // ignore
      }
      setLastSyncedToken(order.tracking_token);
      setClientRequestId(
        typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `req_${Date.now()}`
      );
      showToast(
        appendToken
          ? `Added to bill ${order.order_number} for ${table.name}!`
          : `Order ${order.order_number} placed for ${table.name}!`,
        'success'
      );
      navigate(`/track/${order.tracking_token}`, {
        state: { qrToken: activeTableCode, tableId: activeTableCode },
      });
    } catch (err) {
      if (
        appendToken &&
        err instanceof ApiError &&
        err.status === 409 &&
        /already paid|declined/i.test(err.message)
      ) {
        setActiveBillOrder(null);
        setBillMode('new');
        showToast(
          'Your previous bill was already closed. Tap "Send Order to Kitchen" to start a new bill.',
          'info'
        );
      } else if (isRetryableNetworkError(err)) {
        queueLocally();
      } else {
        showToast(err instanceof Error ? err.message : 'Unable to place order.', 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] p-4 sm:p-8 max-w-6xl mx-auto space-y-6">
        <div className="h-14 bg-stone-200/70 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-36 sm:h-64 bg-stone-200/60 rounded-2xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (errorMsg || !table) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h1 className="font-['Fraunces'] text-2xl font-semibold text-slate-900">
            QR Code Unavailable
          </h1>
          <p className="text-sm text-slate-600">{errorMsg}</p>
          <p className="text-xs text-slate-500 pt-2 border-t border-slate-100">
            Please scan the active QR code on your dining table stand or ask your server for assistance.
          </p>
        </div>
      </div>
    );
  }

  const lastTrackedToken = (() => {
    if (lastSyncedToken) return lastSyncedToken;
    try {
      return (
        localStorage.getItem(`kaveri_last_track_${canonicalTableKey}`) ||
        localStorage.getItem(`kaveri_last_track_${queueScopeKey}`)
      );
    } catch {
      return null;
    }
  })();
  const resolvedTableCode = table.table_code || table.uniqueId || queueScopeKey;

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-slate-900 pb-28">
      {/* Compact Sticky Top Header */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-[#E6E2D8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-full flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            {settings?.logo_url ? (
              <img
                src={settings.logo_url}
                alt={settings.name}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-lg object-cover border border-[#E6E2D8] shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-orange-700 text-white flex items-center justify-center shrink-0">
                <UtensilsCrossed className="w-4 h-4" />
              </div>
            )}
            <div className="min-w-0">
              <p className="font-['Fraunces'] text-base sm:text-lg font-semibold text-slate-900 truncate">
                {lang === 'ta' ? settings?.tamil_name : settings?.name}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <span className="px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-xs font-semibold text-orange-900 whitespace-nowrap">
              {table.name}
            </span>

            {lastTrackedToken ? (
              <Link
                to={`/track/${lastTrackedToken}`}
                state={{ qrToken: resolvedTableCode, tableId: resolvedTableCode }}
                className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Clock className="w-3.5 h-3.5" />
                <span className="hidden xs:inline">{copy.trackOrder}</span>
                <span className="xs:hidden">Track</span>
              </Link>
            ) : null}

            <button
              type="button"
              onClick={() => setLang((l) => (l === 'en' ? 'ta' : 'en'))}
              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg border border-[#DED8CC] bg-[#FAF9F6] text-xs font-medium text-slate-800 hover:bg-stone-100 transition-colors whitespace-nowrap shrink-0"
              aria-label="Switch language between English and Tamil"
            >
              <Globe className="w-3.5 h-3.5 text-orange-700" />
              {lang === 'en' ? 'தமிழ்' : 'EN'}
            </button>
          </div>
        </div>
      </header>

      {/* Sticky Category & Search Strip for effortless browsing */}
      <div className="sticky top-14 z-20 bg-[#FAF9F6]/95 backdrop-blur-md border-b border-[#E6E2D8]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 sm:max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={copy.searchPlaceholder}
                className="w-full min-h-[40px] pl-10 pr-9 py-1.5 rounded-xl border border-[#DED8CC] bg-white text-sm focus:outline-none focus:ring-2 focus:ring-orange-600"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2">
              {guestProfile ? (
                <button
                  type="button"
                  onClick={openGuestEditor}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-[#DED8CC] bg-white text-xs text-slate-700 hover:bg-stone-50 whitespace-nowrap"
                >
                  <User className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                  <span className="font-medium max-w-[120px] truncate">{guestProfile.name}</span>
                  <span className="hidden md:inline font-mono text-[11px] text-slate-500">
                    · {guestProfile.phone}
                  </span>
                  <Pencil className="w-3 h-3 text-slate-400 shrink-0" />
                </button>
              ) : null}
              {settings?.opening_hours ? (
                <p className="hidden sm:block text-xs text-slate-500 whitespace-nowrap">
                  {table.name} <span className="font-mono">({resolvedTableCode})</span> · {settings.opening_hours}
                </p>
              ) : null}
            </div>
          </div>

          <nav aria-label="Food categories" className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
            <button
              type="button"
              onClick={() => {
                setActiveCategory('all');
                setPopularOnly(false);
              }}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                activeCategory === 'all' && !popularOnly
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-[#E6E2D8] text-slate-700 hover:bg-stone-50'
              }`}
            >
              {copy.allCategories} ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setPopularOnly((v) => !v)}
              className={`inline-flex items-center gap-1 min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                popularOnly
                  ? 'bg-orange-700 text-white'
                  : 'bg-white border border-[#E6E2D8] text-slate-700 hover:bg-stone-50'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              {lang === 'ta' ? 'பிரபலம்' : 'Popular'}
            </button>
            {categories.map((cat) => {
              const count = categoryCounts.get(cat.id) || 0;
              if (count === 0) return null;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat.id);
                    setPopularOnly(false);
                  }}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    activeCategory === cat.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-[#E6E2D8] text-slate-700 hover:bg-stone-50'
                  }`}
                >
                  {lang === 'ta' ? cat.name_ta : cat.name_en} ({count})
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 space-y-7">
        {/* Inviting Restaurant Welcome Banner with Food Photography */}
        <section className="relative rounded-2xl overflow-hidden border border-[#E6E2D8] bg-slate-900 text-white min-h-[140px] sm:min-h-[172px] flex items-end">
          <img
            src={HERO_DINING_IMAGE}
            alt={settings?.name || 'Restaurant Dining'}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/50 to-black/20" />
          <div className="relative z-10 w-full p-4 sm:p-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-medium text-orange-300">
                {table.name} · {resolvedTableCode}
                {settings?.opening_hours ? ` · ${settings.opening_hours}` : ''}
              </p>
              <h1 className="font-['Fraunces'] text-xl sm:text-3xl font-semibold text-white leading-tight">
                {lang === 'ta' ? settings?.tamil_name : settings?.name}
              </h1>
              <p className="text-xs sm:text-sm text-stone-200 max-w-xl">
                {lang === 'ta'
                  ? 'புதியதாக சமைக்கப்பட்ட உணவுகளைத் தேர்ந்தெடுத்து உங்கள் மேசையிலிருந்தே ஆர்டர் செய்யுங்கள்.'
                  : 'Freshly prepared dishes served hot to your table. Tap any dish to view details or add to tray.'}
              </p>
            </div>
            {guestProfile ? (
              <button
                type="button"
                onClick={openGuestEditor}
                className="self-start sm:self-end inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/15 backdrop-blur-md border border-white/25 text-xs font-medium text-white hover:bg-white/25 transition-colors whitespace-nowrap"
              >
                <User className="w-3.5 h-3.5 text-orange-300" />
                <span>{guestProfile.name}</span>
                <Pencil className="w-3 h-3 opacity-80" />
              </button>
            ) : null}
          </div>
        </section>

        {/* Active Open Bill Card (Add More Dishes to Same Bill) */}
        {activeBillOrder ? (
          <div className="rounded-2xl border border-orange-200 bg-orange-50/90 p-4 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-orange-700 text-white flex items-center justify-center shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-slate-900">
                    {lang === 'ta'
                      ? `நடப்பு பில் ${activeBillOrder.order_number} · ${formatINR(activeBillOrder.grand_total)}`
                      : `Open Bill ${activeBillOrder.order_number} · ${formatINR(activeBillOrder.grand_total)}`}
                  </p>
                  <p className="text-[11px] text-orange-900">
                    {billMode === 'append'
                      ? lang === 'ta'
                        ? `${activeBillOrder.items.length} உணவுகள் உள்ளன — நீங்கள் சேர்க்கும் புதிய உணவுகள் இதே பில்லில் இணையும்.`
                        : `${activeBillOrder.items.length} item(s) ordered — any new dishes you choose will be added to this same bill.`
                      : lang === 'ta'
                        ? 'புதிய தனி பில் முறையில் ஆர்டர் செய்யப்படுகிறது.'
                        : 'Ordering on a separate new bill instead.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={`/track/${activeBillOrder.tracking_token}`}
                  state={{ qrToken: resolvedTableCode, tableId: resolvedTableCode }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-orange-200 text-xs font-semibold text-slate-900 hover:bg-orange-100/60"
                >
                  <Clock className="w-3.5 h-3.5 text-orange-700" />
                  {lang === 'ta' ? 'பில் & நிலை' : 'View Bill'}
                </Link>
                <button
                  type="button"
                  onClick={() => setBillMode((m) => (m === 'append' ? 'new' : 'append'))}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-orange-900 hover:bg-orange-100"
                >
                  {billMode === 'append'
                    ? lang === 'ta'
                      ? 'தனி பில்?'
                      : 'Separate bill?'
                    : lang === 'ta'
                      ? 'இதே பில்லில் சேர்'
                      : 'Add to open bill'}
                </button>
              </div>
            </div>
          </div>
        ) : lastTrackedToken ? (
          <Link
            to={`/track/${lastTrackedToken}`}
            state={{ qrToken: resolvedTableCode, tableId: resolvedTableCode }}
            className="flex items-center justify-between gap-3 rounded-2xl border border-orange-200 bg-orange-50/90 px-4 py-3 hover:bg-orange-100/80 transition-colors"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-orange-700 text-white flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                  {lang === 'ta'
                    ? 'உங்கள் முந்தைய ஆர்டரின் நிலையைப் பார்க்கவும்'
                    : 'View your previous order & receipt'}
                </p>
                <p className="text-[11px] text-orange-800">
                  {lang === 'ta' ? 'புதிய ஆர்டர் செய்ய உணவுகளைத் தேர்ந்தெடுக்கவும்' : 'Tap to check status or place a new order below'}
                </p>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-orange-800 shrink-0" />
          </Link>
        ) : null}

        {/* Queued Orders Pending Network Recovery */}
        {pendingOrders.length > 0 ? (
          <section
            aria-live="polite"
            className="rounded-2xl border border-amber-300 bg-amber-50/80 p-4 sm:p-5 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <WifiOff className="w-4 h-4 text-amber-800 mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    {copy.queuedTitle} ({pendingOrders.length})
                  </h2>
                  <p className="text-xs text-slate-700 mt-0.5">
                    {syncingQueue ? copy.queuedSyncing : copy.queuedDesc}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={syncingQueue}
                onClick={() => syncQueuedOrders(true)}
                className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-800 text-white text-xs font-semibold hover:bg-amber-900 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
                {copy.syncNow}
              </button>
            </div>

            <div className="space-y-2">
              {pendingOrders.map((qo) => (
                <div
                  key={qo.clientRequestId}
                  className="rounded-xl border border-amber-200 bg-white px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {qo.items.map((i) => `${i.quantity}× ${i.nameSnapshot || `Dish #${i.menuItemId}`}`).join(', ')}
                    </p>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {formatINR(qo.estimatedTotal)} · Saved at {formatTimeOnly(qo.queuedAt)}
                    </p>
                    {qo.blockedError ? (
                      <p className="text-xs font-medium text-red-700">{qo.blockedError}</p>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDiscardQueuedOrder(qo.clientRequestId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 self-end sm:self-center shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5 text-red-600" />
                    {copy.discard}
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Highlighted Popular & Recommended Strip */}
        {activeCategory === 'all' && !search.trim() && highlightedItems.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-orange-700" />
              <h2 className="text-base font-semibold text-slate-900">{copy.recommendedSection}</h2>
            </div>
            <div className="flex sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 overflow-x-auto no-scrollbar pb-1">
              {highlightedItems.map((item) => {
                const qty = cartQtyMap.get(item.id) || 0;
                const cat = categories.find((c) => c.id === item.category_id);
                return (
                  <div
                    key={`hl-${item.id}`}
                    className="w-60 sm:w-auto shrink-0 rounded-2xl border border-[#E6E2D8] bg-white overflow-hidden flex flex-col justify-between"
                  >
                    <button
                      type="button"
                      onClick={() => setDetailDish(item)}
                      className="aspect-[4/3] w-full bg-stone-100 overflow-hidden relative block text-left group"
                    >
                      <DishImage
                        src={item.image_url}
                        alt={item.name_en}
                        categoryName={cat?.name_en}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-white/95 text-[11px] font-semibold text-orange-800 shadow-xs">
                        {item.is_recommended ? copy.recommendedTag : copy.popularTag}
                      </span>
                    </button>
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900 leading-snug">
                          {lang === 'ta' ? item.name_ta : item.name_en}
                        </h3>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          ~{item.prep_duration_mins} {copy.prepEst}
                        </p>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-[#F0ECE2]">
                        <span className="font-mono text-sm font-semibold text-slate-950 tabular-nums">
                          {formatINR(item.price)}
                        </span>
                        {qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => addOne(item)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-orange-700 text-white text-xs font-semibold hover:bg-orange-800 transition-colors"
                          >
                            + {copy.add}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1 bg-stone-100 rounded-xl p-1">
                            <button
                              type="button"
                              onClick={() => decrementOne(item.id)}
                              aria-label="Decrease quantity"
                              className="w-7 h-7 flex items-center justify-center rounded-lg bg-white text-slate-800 hover:bg-stone-50"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-6 text-center font-mono text-xs font-semibold tabular-nums">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => addOne(item)}
                              aria-label="Increase quantity"
                              className="w-7 h-7 flex items-center justify-center rounded-lg bg-slate-900 text-white hover:bg-slate-800"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Complete Menu Grid — Compact horizontal cards on phones, clean grid on tablets/desktop */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">
              {activeCategory === 'all'
                ? copy.menuSection
                : (() => {
                    const cat = categories.find((c) => c.id === activeCategory);
                    return cat ? (lang === 'ta' ? cat.name_ta : cat.name_en) : copy.menuSection;
                  })()}
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {filteredItems.length} {filteredItems.length === 1 ? 'dish' : 'dishes'}
            </span>
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-2xl border border-[#E6E2D8] bg-white p-10 text-center space-y-3">
              <p className="text-sm text-slate-500">
                {lang === 'ta'
                  ? 'தேடிய உணவுகள் எதுவும் இல்லை.'
                  : 'No dishes match your search or category filter.'}
              </p>
              {(search || activeCategory !== 'all') ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setActiveCategory('all');
                  }}
                  className="px-4 py-2 rounded-xl border border-[#DED8CC] text-xs font-semibold text-slate-800 hover:bg-stone-50"
                >
                  {lang === 'ta' ? 'அனைத்து உணவுகளையும் காட்டு' : 'Show All Dishes'}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-5">
              {filteredItems.map((item) => {
                const qty = cartQtyMap.get(item.id) || 0;
                const available = item.is_available === 1;
                const cat = categories.find((c) => c.id === item.category_id);

                return (
                  <article
                    key={item.id}
                    className={`rounded-2xl border bg-white overflow-hidden flex flex-row sm:flex-col justify-between transition-shadow hover:shadow-sm ${
                      qty > 0 ? 'border-orange-300 ring-1 ring-orange-200/70' : 'border-[#E6E2D8]'
                    } ${!available ? 'opacity-65' : ''}`}
                  >
                    {/* Dish Photo: crisp square thumbnail on mobile, full 4:3 card on larger screens */}
                    <button
                      type="button"
                      onClick={() => setDetailDish(item)}
                      className="w-28 h-28 sm:h-auto sm:w-full sm:aspect-[4/3] bg-stone-100 overflow-hidden shrink-0 block text-left group"
                    >
                      <DishImage
                        src={item.image_url}
                        alt={item.name_en}
                        categoryName={cat?.name_en}
                        className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                    </button>

                    <div className="p-3.5 sm:p-5 flex-1 flex flex-col justify-between gap-2.5 min-w-0">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <span className="truncate">{cat ? (lang === 'ta' ? cat.name_ta : cat.name_en) : ''}</span>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-0.5 tabular-nums whitespace-nowrap">
                            <Clock className="w-3 h-3" />~{item.prep_duration_mins} {copy.prepEst}
                          </span>
                          {item.is_popular ? (
                            <span className="text-orange-700 font-semibold">· {copy.popularTag}</span>
                          ) : null}
                        </div>

                        <h3 className="font-['Fraunces'] text-base sm:text-lg font-semibold text-slate-950 leading-snug">
                          {lang === 'ta' ? item.name_ta : item.name_en}
                        </h3>
                        <p className="text-xs text-slate-500 truncate">
                          {lang === 'ta' ? item.name_en : item.name_ta}
                        </p>
                        {(lang === 'ta' ? item.description_ta : item.description_en) ? (
                          <p className="hidden sm:block text-xs text-slate-600 line-clamp-2 leading-relaxed pt-0.5">
                            {lang === 'ta' ? item.description_ta : item.description_en}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#F0ECE2]">
                        <span className="font-mono text-sm sm:text-base font-bold text-slate-950 tabular-nums">
                          {formatINR(item.price)}
                        </span>

                        {!available ? (
                          <span className="text-xs font-medium text-red-700">{copy.unavailable}</span>
                        ) : qty === 0 ? (
                          <button
                            type="button"
                            onClick={() => addOne(item)}
                            className="min-h-[38px] sm:min-h-[42px] px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-orange-700 transition-colors"
                          >
                            + {copy.add}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1 bg-[#FAF9F6] border border-orange-200 rounded-xl p-1">
                            <button
                              type="button"
                              onClick={() => decrementOne(item.id)}
                              aria-label="Decrease quantity"
                              className="w-8 h-8 flex items-center justify-center rounded-lg bg-white text-slate-800 hover:bg-stone-100"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-6 text-center font-mono text-xs sm:text-sm font-bold tabular-nums text-slate-950">
                              {qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => addOne(item)}
                              aria-label="Increase quantity"
                              className="w-8 h-8 flex items-center justify-center rounded-lg bg-orange-700 text-white hover:bg-orange-800"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* Sticky Bottom Thumb-Zone Tray Bar */}
      {traySummary.totalCount > 0 ? (
        <div className="fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E6E2D8] px-4 py-3 shadow-lg">
          <div className="max-w-3xl mx-auto flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-slate-600 tabular-nums">
                <strong className="text-slate-900">
                  {traySummary.totalCount}{' '}
                  {traySummary.totalCount === 1 ? copy.itemCountSingle : copy.itemsCount}
                </strong>{' '}
                · {table.name}
                {traySummary.maxPrepMins > 0 ? ` · ~${traySummary.maxPrepMins} ${copy.prepEst}` : ''}
              </p>
              <p className="font-mono text-base font-bold text-slate-950 tabular-nums">
                {formatINR(traySummary.grandTotal)}{' '}
                <span className="text-[11px] font-sans font-normal text-slate-500">
                  ({lang === 'ta' ? 'வரி உட்பட' : 'incl. tax'})
                </span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="min-h-[46px] px-5 sm:px-6 py-2.5 rounded-xl bg-orange-700 text-white text-sm font-semibold inline-flex items-center gap-2 hover:bg-orange-800 transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4" />
              {copy.reviewTray}
            </button>
          </div>
        </div>
      ) : null}

      {/* Cart / Checkout Slide-Over Drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white h-full flex flex-col justify-between shadow-2xl">
            <div className="px-6 py-4 border-b border-[#E6E2D8] flex items-center justify-between gap-3">
              <div>
                <h2 className="font-['Fraunces'] text-xl font-semibold text-slate-900">
                  {copy.trayTitle}
                </h2>
                <p className="text-xs text-slate-500">
                  {table.name} ({resolvedTableCode}) ·{' '}
                  {traySummary.maxPrepMins > 0
                    ? `${copy.estReadyPrefix} ~${traySummary.maxPrepMins} min`
                    : lang === 'ta'
                      ? 'சமையலறைக்கு அனுப்ப தயார்'
                      : 'Ready to send to kitchen'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {cart.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    {copy.clearTray}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close tray"
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-500 hover:bg-stone-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {cart.length === 0 ? (
                <p className="text-sm text-slate-500 py-10 text-center">{copy.emptyTray}</p>
              ) : (
                <>
                  <div className="divide-y divide-[#F0ECE2]">
                    {cart.map((line) => {
                      const dish = itemMap.get(line.menuItemId);
                      if (!dish) return null;
                      const dishCat = categories.find((c) => c.id === dish.category_id);
                      return (
                        <div key={line.menuItemId} className="py-4 space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-12 h-12 rounded-xl overflow-hidden bg-stone-100 border border-[#E6E2D8] shrink-0">
                                <DishImage
                                  src={dish.image_url}
                                  alt={dish.name_en}
                                  categoryName={dishCat?.name_en}
                                />
                              </div>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-slate-900 truncate">
                                  {lang === 'ta' ? dish.name_ta : dish.name_en}
                                </p>
                                <p className="font-mono text-xs text-slate-500 tabular-nums mt-0.5">
                                  {formatINR(dish.price)} × {line.quantity} ={' '}
                                  <span className="text-slate-900 font-semibold">
                                    {formatINR(dish.price * line.quantity)}
                                  </span>
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => decrementOne(dish.id)}
                                className="w-8 h-8 rounded-lg border border-[#E6E2D8] flex items-center justify-center text-slate-700"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span className="w-6 text-center font-mono text-xs font-semibold tabular-nums">
                                {line.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => addOne(dish)}
                                className="w-8 h-8 rounded-lg border border-[#E6E2D8] flex items-center justify-center text-slate-700"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeLine(dish.id)}
                                aria-label="Remove item"
                                className="w-8 h-8 rounded-lg text-red-600 hover:bg-red-50 flex items-center justify-center ml-1"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={line.specialInstructions}
                            onChange={(e) => updateLineNote(dish.id, e.target.value)}
                            placeholder={copy.itemNotesPlaceholder}
                            className="w-full px-3 py-2 rounded-lg border border-[#E6E2D8] bg-[#FAF9F6] text-xs focus:outline-none focus:ring-1 focus:ring-orange-600"
                          />
                        </div>
                      );
                    })}
                  </div>

                  <div className="pt-2 space-y-2">
                    <label className="block text-xs font-medium text-slate-700">
                      {copy.orderNotesLabel}
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500 mr-1">{copy.quickNotesLabel}</span>
                      {QUICK_NOTES[lang].map((chip) => (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => appendQuickNote(chip)}
                          className="px-2.5 py-1 rounded-lg border border-[#DED8CC] bg-[#FAF9F6] text-[11px] font-medium text-slate-700 hover:bg-orange-50 hover:border-orange-300"
                        >
                          + {chip}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={2}
                      value={orderNotes}
                      onChange={(e) => setOrderNotes(e.target.value)}
                      placeholder={copy.orderNotesPlaceholder}
                      className="w-full px-3 py-2 rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] text-sm focus:outline-none focus:ring-1 focus:ring-orange-600"
                    />
                  </div>
                </>
              )}
            </div>

            {cart.length > 0 ? (
              <div className="px-6 py-5 border-t border-[#E6E2D8] bg-[#FAF9F6] space-y-4">
                {activeBillOrder ? (
                  <div className="rounded-xl border border-orange-200 bg-orange-50/80 p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-orange-950">
                        {isAppendingToBill
                          ? lang === 'ta'
                            ? `பில் ${activeBillOrder.order_number} உடன் இணைகிறது`
                            : `Adding to Bill ${activeBillOrder.order_number}`
                          : lang === 'ta'
                            ? 'புதிய தனி பில்'
                            : 'Separate New Bill'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setBillMode((m) => (m === 'append' ? 'new' : 'append'))}
                        className="text-[11px] font-semibold text-orange-800 hover:underline"
                      >
                        {isAppendingToBill
                          ? lang === 'ta'
                            ? 'தனி பில் ஆக்கு'
                            : 'Start new bill instead'
                          : lang === 'ta'
                            ? `${activeBillOrder.order_number}-இல் சேர்`
                            : `Add to ${activeBillOrder.order_number}`}
                      </button>
                    </div>
                    {isAppendingToBill ? (
                      <div className="flex items-center justify-between text-[11px] text-slate-700 pt-1 border-t border-orange-200/70">
                        <span>
                          {lang === 'ta' ? 'முந்தைய பில்:' : 'Current Bill:'}{' '}
                          <span className="font-mono font-semibold">{formatINR(activeBillOrder.grand_total)}</span>
                        </span>
                        <span>
                          {lang === 'ta' ? 'புதிய மொத்தம்:' : 'Combined Total:'}{' '}
                          <strong className="font-mono text-slate-950">
                            {formatINR(Math.round((activeBillOrder.grand_total + traySummary.grandTotal) * 100) / 100)}
                          </strong>
                        </span>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="space-y-1.5 text-sm">
                  <div className="flex justify-between text-slate-600">
                    <span>{copy.subtotal}</span>
                    <span className="font-mono tabular-nums">{formatINR(traySummary.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>
                      {copy.tax} ({traySummary.taxPercent}%)
                    </span>
                    <span className="font-mono tabular-nums">{formatINR(traySummary.taxAmount)}</span>
                  </div>
                  {traySummary.scPercent > 0 ? (
                    <div className="flex justify-between text-slate-600">
                      <span>
                        {copy.serviceCharge} ({traySummary.scPercent}%)
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatINR(traySummary.serviceChargeAmount)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between text-base font-bold text-slate-950 pt-2 border-t border-[#E6E2D8]">
                    <span>
                      {isAppendingToBill
                        ? lang === 'ta'
                          ? 'கூடுதல் தொகை'
                          : 'Additional Amount'
                        : copy.grandTotal}
                    </span>
                    <span className="font-mono tabular-nums">
                      {isAppendingToBill ? `+${formatINR(traySummary.grandTotal)}` : formatINR(traySummary.grandTotal)}
                    </span>
                  </div>
                </div>

                {guestProfile ? (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E6E2D8] bg-white px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 flex items-center gap-2 text-slate-700">
                      <User className="w-3.5 h-3.5 text-orange-700 shrink-0" />
                      <span className="truncate">
                        <span className="text-slate-500">{copy.orderingAs}</span>{' '}
                        <strong className="text-slate-900">{guestProfile.name}</strong> ·{' '}
                        <span className="font-mono">{guestProfile.phone}</span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        openGuestEditor();
                      }}
                      className="text-orange-700 font-semibold hover:underline shrink-0"
                    >
                      {copy.editGuest}
                    </button>
                  </div>
                ) : null}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={handlePlaceOrder}
                  className="w-full min-h-[48px] py-3 px-4 rounded-xl bg-orange-700 text-white text-sm font-semibold hover:bg-orange-800 disabled:opacity-50 transition-colors"
                >
                  {submitting
                    ? isAppendingToBill
                      ? copy.addingToBill
                      : copy.placing
                    : isAppendingToBill
                      ? `${copy.addToSameBill} (${activeBillOrder?.order_number}) · +${formatINR(traySummary.grandTotal)}`
                      : `${copy.placeOrder} · ${formatINR(traySummary.grandTotal)}`}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* QR Scan Guest Check-In Modal */}
      {guestModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E6E2D8] bg-white shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#FAF9F6] border-b border-[#E6E2D8] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                {settings?.logo_url ? (
                  <img
                    src={settings.logo_url}
                    alt={settings.name}
                    referrerPolicy="no-referrer"
                    className="w-9 h-9 rounded-lg object-cover border border-[#E6E2D8] shrink-0"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-lg bg-orange-700 text-white flex items-center justify-center shrink-0">
                    <UtensilsCrossed className="w-4 h-4" />
                  </div>
                )}
                <div className="min-w-0">
                  <p className="font-['Fraunces'] text-base font-semibold text-slate-900 truncate">
                    {lang === 'ta' ? settings?.tamil_name : settings?.name}
                  </p>
                  <p className="text-xs font-medium text-orange-800">
                    {table.name} ({resolvedTableCode})
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setLang((l) => (l === 'en' ? 'ta' : 'en'))}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-[#DED8CC] bg-white text-xs font-medium text-slate-800 hover:bg-stone-50"
                >
                  <Globe className="w-3.5 h-3.5 text-orange-700" />
                  {lang === 'en' ? 'தமிழ்' : 'EN'}
                </button>
                {guestProfile ? (
                  <button
                    type="button"
                    onClick={() => setGuestModalOpen(false)}
                    aria-label="Close"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-500 hover:bg-stone-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : null}
              </div>
            </div>

            <form onSubmit={handleGuestCheckInSubmit} className="p-6 space-y-4">
              <div>
                <h2 className="font-['Fraunces'] text-xl font-semibold text-slate-950">
                  {copy.checkInTitle}
                </h2>
                <p className="text-xs text-slate-600 mt-1">{copy.checkInSubtitle}</p>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {copy.nameLabel} *
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={guestNameInput}
                      onChange={(e) => {
                        setGuestNameInput(e.target.value);
                        if (guestFormError) setGuestFormError('');
                      }}
                      placeholder={copy.namePlaceholder}
                      className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl border border-[#DED8CC] bg-[#FAF9F6] text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-600 focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {copy.phoneLabel} *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      inputMode="tel"
                      required
                      maxLength={24}
                      value={guestPhoneInput}
                      onChange={(e) => {
                        setGuestPhoneInput(e.target.value);
                        if (guestFormError) setGuestFormError('');
                      }}
                      placeholder={copy.phonePlaceholder}
                      className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl border border-[#DED8CC] bg-[#FAF9F6] text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-600 focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                    <Users className="w-3.5 h-3.5 text-slate-500" />
                    {copy.guestsLabel}
                  </label>
                  <div className="flex items-center gap-2">
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setGuestCountInput((prev) => (prev === n ? undefined : n))}
                        className={`flex-1 min-h-[38px] rounded-xl border text-xs font-semibold transition-colors ${
                          guestCountInput === n
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-[#FAF9F6] border-[#DED8CC] text-slate-700 hover:bg-stone-100'
                        }`}
                      >
                        {n === 6 ? '6+' : n}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {guestFormError ? (
                <p className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                  {guestFormError}
                </p>
              ) : null}

              <button
                type="submit"
                className="w-full min-h-[48px] py-3 px-4 rounded-xl bg-orange-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-orange-800 transition-colors"
              >
                <span>{guestProfile ? copy.saveGuestDetails : copy.continueToMenu}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        </div>
      ) : null}
      {/* Dish Photo & Detail Quick-View Modal */}
      {detailDish ? (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-sm sm:p-4"
          onClick={() => setDetailDish(null)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-[#E6E2D8] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="aspect-[4/3] w-full bg-stone-100 relative overflow-hidden">
              <DishImage
                src={detailDish.image_url}
                alt={detailDish.name_en}
                categoryName={categories.find((c) => c.id === detailDish.category_id)?.name_en}
              />
              <button
                type="button"
                onClick={() => setDetailDish(null)}
                aria-label="Close dish preview"
                className="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/95 text-slate-800 shadow-sm flex items-center justify-center hover:bg-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="space-y-1">
                <p className="text-xs text-slate-500">
                  {categories.find((c) => c.id === detailDish.category_id)?.[
                    lang === 'ta' ? 'name_ta' : 'name_en'
                  ] || ''}{' '}
                  · ~{detailDish.prep_duration_mins} {copy.prepEst}
                </p>
                <h3 className="font-['Fraunces'] text-xl font-semibold text-slate-950">
                  {lang === 'ta' ? detailDish.name_ta : detailDish.name_en}
                </h3>
                <p className="text-xs text-slate-500">
                  {lang === 'ta' ? detailDish.name_en : detailDish.name_ta}
                </p>
                {(lang === 'ta' ? detailDish.description_ta : detailDish.description_en) ? (
                  <p className="text-sm text-slate-600 leading-relaxed pt-1">
                    {lang === 'ta' ? detailDish.description_ta : detailDish.description_en}
                  </p>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-4 pt-3 border-t border-[#F0ECE2]">
                <span className="font-mono text-lg font-bold text-slate-950 tabular-nums">
                  {formatINR(detailDish.price)}
                </span>
                {(cartQtyMap.get(detailDish.id) || 0) === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      addOne(detailDish);
                      setDetailDish(null);
                    }}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-orange-700 text-white text-sm font-semibold hover:bg-orange-800 transition-colors"
                  >
                    + {copy.add}
                  </button>
                ) : (
                  <div className="flex items-center gap-2 bg-[#FAF9F6] border border-orange-200 rounded-xl p-1">
                    <button
                      type="button"
                      onClick={() => decrementOne(detailDish.id)}
                      className="w-9 h-9 flex items-center justify-center rounded-lg bg-white text-slate-800"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-6 text-center font-mono text-sm font-bold tabular-nums">
                      {cartQtyMap.get(detailDish.id) || 0}
                    </span>
                    <button
                      type="button"
                      onClick={() => addOne(detailDish)}
                      className="w-9 h-9 flex items-center justify-center rounded-lg bg-orange-700 text-white"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
