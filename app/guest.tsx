"use client";

import type { Banner } from "@/lib/banners";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Bike,
  Briefcase,
  Check,
  ChevronDown, LayoutGrid, ReceiptText, Search, UserRound, SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Home,
  Loader2,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Store,
  Utensils,
  X,
} from "lucide-react";
import { placeOrder, receiptStatuses, getTableBill } from "./actions";
import {
  deliveryCharge,
  dietOf,
  hasDeliveryArea,
  isPincodeDeliverable,
  type DeliveryRules,
  type Mode,
  type Checkout,
} from "../lib/ordering";
import type { Dish, DiningTable, Line } from "../lib/types";
import {
  customerSession,
  savedAddresses,
  storeAddresses,
} from "./customer-actions";
import { CustomerAccount } from "./guest-account";
import AddressSheet from "../components/AddressSheet";
import { FreeDeliveryProgress, Celebration } from "../components/FreeDelivery";
import { VegMark } from "../components/VegMark";
import type { DeliveryAddress } from "../lib/address";

type Receipt = {
  id: string;
  label: string;
  total: number;
  date: string;
  status: string;
  lines: Line[];
};

type Address = { label: string; text: string; pin: string };

type Panel =
  | "menu"
  | "service"
  | "category"
  | "dish"
  | "bag"
  | "checkout"
  | "history"
  | "account"
  | "confirmation";

const empty: Checkout = {
  mode: "pickup",
  name: "",
  phone: "",
  address: "",
  pincode: "",
  instructions: "",
};

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function keep(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function OrderScreen({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    heading.current?.focus();
    window.scrollTo(0, 0);
    return () => previous?.focus({ preventScroll: true });
  }, []);
  return (
    <section className="orderScreen">
      <header>
        <div>
          <button type="button" onClick={close} aria-label="Back to menu">
            ‹
          </button>
          <div>
            <h1 tabIndex={-1} ref={heading}>
              {title}
            </h1>
            <small>One Craving Away</small>
          </div>
        </div>
      </header>
      <div className="screenContent">{children}</div>
    </section>
  );
}

function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={title === "Your order" ? "ttSheet cartSheet" : "ttSheet"}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="sheetBody">
        <header>
          <h2>{title}</h2>
          <button className="cross" aria-label="Close" onClick={close}>
            ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

function dishDiet(d: Dish) {
  return typeof d.is_veg === "boolean" ? (d.is_veg ? "Veg" : "Non-veg") : dietOf(d.category, d.name);
}

import { categoryArt, menuGroups } from "@/lib/catalog";

export default function Guest({
  brand,banners,images,
  phoneEnabled,
  dishes,
  table,
  rules,
}: {
  brand: Record<string,string>;
  banners: Banner[];
  images:Record<string,string>;
  phoneEnabled: boolean;
  dishes: Dish[];
  table: DiningTable | null;
  rules: DeliveryRules;
}) {
  const foodPhoto = (id: number) => {
    const dish = dishes.find(d => d.id === id);
    return dish?.image_url || categoryArt(dish?.category ?? "");
  };
  const key = "oca-bag-" + (table?.id ?? "oca"),
    categories = [...new Set(dishes.map((d) => d.category))];
  const [panel, open] = useState<Panel>("menu"),
    [cat, category] = useState("All"),
    [q, search] = useState(""),
    [diet, setDiet] = useState("");
  const [cart, setCart] = useState<Line[]>([]),
    [loaded, ready] = useState(false),
    [details, setDetails] = useState<Dish | null>(null),
    [size, portion] = useState("Regular"),
    [qty, quantity] = useState(1),
    [note, itemNote] = useState("");
  const [form, fields] = useState<Checkout>({
      ...empty,
      mode: table ? "table" : "pickup",
    }),
    [addresses, setAddresses] = useState<Address[]>([]),
    [saveAddress, remember] = useState(true),
    [addressLabel, setLabel] = useState("Home");
  const [receipts, setReceipts] = useState<Receipt[]>([]),
    [error, fail] = useState(""),
    [busy, working] = useState(false),
    [request, setRequest] = useState(""),
    [accountPhone, identify] = useState("");
  const [bill, setBill] = useState<Awaited<
    ReturnType<typeof getTableBill>
  > | null>(null);
  const lock = useRef(false);
  const categoryStrip = useRef<HTMLElement>(null);
  function browseCategories(direction: number) {
    const rail = categoryStrip.current;
    if (rail) rail.scrollBy({left: direction * rail.clientWidth * .76, behavior:"smooth"});
  }
  function showPoster(index: number) {
    const rail = banner.current;
    if (rail) rail.scrollTo({left: index * rail.clientWidth, behavior:"smooth"});
  }
  const banner = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);
  const returnPanel = useRef<Panel>("menu");

  // Address sheet modal state
  const [addrSheetOpen, setAddrSheetOpen] = useState(false);
  const [addrDraft, setAddrDraft] = useState<Partial<DeliveryAddress> | null>(
    null,
  );

  // Confetti celebration state for free delivery unlock
  const [celebrate, setCelebrate] = useState(false);
  const wasUnlocked = useRef(false);

  useEffect(() => {
    let active = true;
    if (accountPhone)
      savedAddresses()
        .then((a) => {
          if (active) setAddresses(a);
        })
        .catch(() => fail("Could not load saved addresses."));
    else setAddresses(read("oca-addresses", []));
    return () => {
      active = false;
    };
  }, [accountPhone]);

  async function persistAddresses(next: Address[]) {
    if (accountPhone) await storeAddresses(next);
    else keep("oca-addresses", next);
    setAddresses(next);
  }

  useEffect(() => {
    const saved = read<Line[]>(key, []);
    setCart(
      Array.isArray(saved)
        ? saved.filter(
            (l) =>
              l &&
              dishes.some(
                (d) =>
                  d.id === l.dish &&
                  d.available &&
                  Object.hasOwn(d.prices, l.portion),
              ) &&
              Number.isInteger(l.qty) &&
              l.qty > 0 &&
              l.qty <= 50,
          )
        : [],
    );
    const last = read<Mode | null>("oca-service", null);
    const initialAddresses = read<Address[]>("oca-addresses", []);
    setAddresses(initialAddresses);
    const defaultAddr = initialAddresses[0];

    fields({
      ...empty,
      mode: table
        ? "table"
        : last === "delivery" && hasDeliveryArea(rules)
          ? "delivery"
          : last === "dinein"
            ? "dinein"
            : "pickup",
      address: defaultAddr?.text ?? "",
      pincode: defaultAddr?.pin ?? "",
    });
    if (defaultAddr?.label) setLabel(defaultAddr.label);

    setReceipts(read("oca-receipts-" + key, []));
    setRequest(read(key + "-request", ""));
    if (phoneEnabled)
      customerSession()
        .then((u) => {
          if (u) {
            identify(u.phone);
            fields((f) => ({ ...f, phone: u.phone.slice(-10) }));
          }
        })
        .catch(() => {});
    if (location.hash === "#checkout" && Array.isArray(saved) && saved.length)
      open("checkout");
    else if (
      location.hash === "#receipt" &&
      read<Receipt[]>("oca-receipts-" + key, []).length
    )
      open("confirmation");
    else if (table && location.hash === "#table-bill") open("history");
    
    ready(true);
  }, [key]);

  useEffect(() => {
    if (loaded) {
      keep(key, cart);
      keep(key + "-request", request);
    }
  }, [cart, key, loaded, request]);

  useEffect(() => {
    if (panel !== "history" && panel !== "confirmation") return;
    let active = true;
    async function refresh() {
      if (document.hidden) return;
      if (table) {
        try {
          const bill = await getTableBill(table.id);
          if (active) setBill(bill);
        } catch {}
      }
      const ids = read<Receipt[]>("oca-receipts-" + key, [])
        .map((r) => r.id)
        .slice(0, 20);
      if (!ids.length || document.hidden) return;
      try {
        const status = await receiptStatuses(ids);
        if (active)
          setReceipts((old) => {
            const next = old.map((r) => ({
              ...r,
              status: status[r.id] ?? r.status,
            }));
            keep("oca-receipts-" + key, next);
            return next;
          });
      } catch {}
    }
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [panel, key]);

  const dish = (id: number) => dishes.find((d) => d.id === id)!;
  const subtotal = cart.reduce(
      (a, l) => a + (dish(l.dish)?.prices[l.portion] ?? 0) * l.qty,
      0,
    ),
    count = cart.reduce((a, l) => a + l.qty, 0);
  const fee = form.mode === "delivery" ? deliveryCharge(subtotal, rules) : 0,
    total = subtotal + fee;
  const label =
    table?.name ??
    (form.mode === "delivery"
      ? "Delivery"
      : form.mode === "dinein"
        ? "Dine-in"
        : "Takeaway");

  // Free delivery trigger
  const offerFree = rules.freeAt !== null && rules.freeAt > 0;
  const unlocked = offerFree && count > 0 && subtotal >= rules.freeAt!;
  useEffect(() => {
    if (unlocked && !wasUnlocked.current) setCelebrate(true);
    wasUnlocked.current = unlocked;
  }, [unlocked]);

  useEffect(() => {
    function navigate() {
      if (lock.current) return;
      open(
        location.hash === "#checkout" && cart.length
          ? "checkout"
          : location.hash === "#receipt" && receipts.length
            ? "confirmation"
            : table && location.hash === "#table-bill"
              ? "history"
              : "menu",
      );
    }
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [cart.length, receipts.length]);

  function go(p: Panel) {
    if (!lock.current) {
      fail("");
      if (p === "checkout" && location.hash !== "#checkout")
        history.pushState({ ...history.state, ttOrder: true }, "", "#checkout");
      if (
        p === "menu" &&
        ["#checkout", "#receipt", "#table-bill"].includes(location.hash)
      ) {
        if (history.state?.ttOrder) history.back();
        else
          history.replaceState(
            history.state,
            "",
            location.pathname + location.search,
          );
      }
      open(p);
      if (p === "checkout" || p === "confirmation") window.scrollTo(0, 0);
    }
  }

  function update(k: keyof Checkout, v: string) {
    fields((old) => ({ ...old, [k]: v }));
    setRequest("");
  }

  function editCart(next: Line[]) {
    setCart(next);
    setRequest("");
  }

  function detail(d: Dish, l?: Line) {
    returnPanel.current = panel;
    setDetails(d);
    portion(l?.portion ?? Object.keys(d.prices)[0]);
    quantity(l?.qty ?? 1);
    itemNote(l?.note ?? "");
    go("dish");
  }

  function add() {
    if (!details) return;
    const old = cart.find((l) => l.dish === details.id && l.portion === size);
    const line = { dish: details.id, portion: size, qty, note };
    editCart(old ? cart.map((l) => (l === old ? line : l)) : [...cart, line]);
    go(returnPanel.current);
  }

  function selectMode(mode: Mode) {
    update("mode", mode);
    keep("oca-service", mode);
    go("menu");
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current || !cart.length) return;
    fail("");
    if (!table && !form.name.trim()) {
      fail("Please enter your name.");
      return;
    }
    if (!table && (!form.phone.trim() || !/^\d{10}$/.test(form.phone.trim()))) {
      fail("Please enter a valid 10-digit mobile number.");
      return;
    }
    if (form.mode === "delivery" && !form.address.trim()) {
      fail("Please add your delivery address.");
      return;
    }
    if (form.mode === "delivery") {
      if (rules.allPincodes && !/^\d{6}$/.test(form.pincode.trim())) {
        fail("Please enter a valid 6-digit delivery pincode.");
        return;
      }
      if (!isPincodeDeliverable(rules, form.pincode)) {
        fail(
          "Delivery is unavailable for this pincode. Choose takeaway or another address.",
        );
        return;
      }
    }
    if (form.mode === "delivery" && subtotal < rules.minimum) {
      fail(
        "The delivery minimum is ₹" +
          rules.minimum +
          ". Add another dish to reach the minimum order.",
      );
      return;
    }
    lock.current = true;
    working(true);
    const id = request || crypto.randomUUID();
    setRequest(id);
    keep(key + "-request", id);
    try {
      const err = await placeOrder(
        id,
        table?.id ?? "",
        cart.map((l) => ({
          ...l,
          quotedPrice: dish(l.dish).prices[l.portion],
        })),
        form,
        total,
      );
      if (err) {
        fail(err);
        return;
      }
      const next = [
        {
          id,
          label,
          total,
          date: new Date().toISOString(),
          status: "New",
          lines: cart,
        },
        ...receipts,
      ].slice(0, 20);
      keep("oca-receipts-" + key, next);
      setReceipts(next);
      if (form.mode === "delivery" && saveAddress) {
        const a = {
          label: addressLabel,
          text: form.address,
          pin: form.pincode,
        };
        const all = [
          a,
          ...addresses.filter((s) => s.text !== a.text || s.pin !== a.pin),
        ].slice(0, 10);
        try {
          await persistAddresses(all);
        } catch {
          fail("Your order was received, but the address could not be saved.");
        }
      }
      setCart([]);
      setRequest("");
      fields((f) => ({ ...f, instructions: "" }));
      history.replaceState(
        history.state,
        "",
        table ? "#table-bill" : "#receipt",
      );
      open(table ? "history" : "confirmation");
    } catch {
      fail("Connection interrupted. Retry to confirm the same order.");
    } finally {
      lock.current = false;
      working(false);
    }
  }

  const featured = dishes.filter(d => d.available && d.featured);
  // Keep staff selections first, then fill the display with available OCA specials.
  const specials = [18, 53, 137, 9, 78, 146]
    .map(id => dishes.find(d => d.id === id && d.available && !d.featured))
    .filter((d): d is Dish => !!d);
  const picks = [...featured, ...specials.slice(0, Math.max(0, 6 - featured.length))];

  const shown = dishes.filter(
    (d) =>
      (!diet || dishDiet(d) === diet) &&
      (d.name + " " + (menuGroups[d.category] || "") + " " + d.category + " " + d.notes)
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );

  function renderCard(d: Dish) {
    const entries = Object.entries(d.prices);
    const lines = cart.filter((l) => l.dish === d.id);
    const units = lines.reduce((sum, l) => sum + l.qty, 0);
    const dietLabel = dishDiet(d);
    function change(delta: number) {
      if (entries.length !== 1) {
        detail(d, lines[0]);
        return;
      }
      const line = lines[0];
      if (!line) {
        if (delta > 0)
          editCart([...cart, { dish: d.id, portion: entries[0][0], qty: 1 }]);
        return;
      }
      editCart(
        cart
          .map((l) =>
            l === line ? { ...l, qty: Math.min(50, l.qty + delta) } : l,
          )
          .filter((l) => l.qty > 0),
      );
    }
    return (
      <article className="foodCard" key={d.id} data-dish={d.id}>
        <button
          className="foodCardMain"
          onClick={() => detail(d, lines[0])}
          aria-label={"View " + d.name}
        >
          <span className="foodPhoto"><img src={foodPhoto(d.id)} alt="" loading="lazy" decoding="async" /></span>
          {dietLabel && (
            <span
              className={"dietMark " + (dietLabel === "Veg" ? "veg" : "meat")}
              aria-label={dietLabel}
              title={dietLabel}
            />
          )}
          <strong>{d.name}</strong>
          {d.notes && <small>{d.notes}</small>}
        </button>
        {units > 0 && lines.length === 1 && (
          <input
            className="lineNote"
            aria-label={"Special note for " + d.name}
            placeholder="Special note…"
            maxLength={200}
            value={lines[0].note ?? ""}
            onChange={(e) =>
              editCart(
                cart.map((l) =>
                  l === lines[0] ? { ...l, note: e.target.value } : l,
                ),
              )
            }
          />
        )}
        <div className="foodBottom">
          <span className="foodPrice">
            {entries.length > 1 && <small>From </small>}₹
            {Math.min(...Object.values(d.prices))}
          </span>
          {entries.length === 1 && units > 0 ? (
            <div className="cardQty">
              <button
                aria-label={"Remove one " + d.name}
                onClick={() => change(-1)}
              >
                −
              </button>
              <span>{units}</span>
              <button
                disabled={!d.available || units >= 50}
                aria-label={"Add one " + d.name}
                onClick={() => change(1)}
              >
                +
              </button>
            </div>
          ) : (
            <button
              className="cardAdd"
              disabled={!d.available}
              aria-label={"Add " + d.name}
              onClick={() => change(1)}
            >
              {!d.available ? "Sold out" : units ? units + " in bag" : "Add +"}
            </button>
          )}
        </div>
      </article>
    );
  }

  const delivery = form.mode === "delivery";
  const minimumShort = delivery ? Math.max(0, rules.minimum - subtotal) : 0;
  const invalidPin =
    delivery && !!form.pincode && !isPincodeDeliverable(rules, form.pincode);

  function jump(c: string) {
    category(c);
    go("menu");
    requestAnimationFrame(() =>
      document
        .getElementById(c === "All" ? "browse-menu" : "section-" + c)
        ?.scrollIntoView({ block: "start" }),
    );
  }

  // Mojitos for "Add a drink"
  const mojitos = dishes.filter(
    (d) => d.category === "Sip Your Happiness" && d.available,
  );

  const fullPage =
    panel === "checkout" ||
    panel === "confirmation" ||
    (panel === "history" && !!table);
  const Frame = fullPage ? OrderScreen : Sheet;
  const titles: Record<Panel, string> = {
    menu: "Menu",
    service: "How are you ordering?",
    category: "Menu sections",
    dish: details?.name ?? "Dish details",
    bag: "Your order",
    checkout: "Checkout",
    history: table ? "Your table orders" : "Your orders",
    confirmation: "Order received",
    account: "Your account",
  };

  // ══════════════════════════════════════════════════════════════════════════
  // FULL-PAGE SCREENS: CHECKOUT & CONFIRMATION (MATCHING FRIED KING)
  // ══════════════════════════════════════════════════════════════════════════

  if (panel === "checkout") {
    return (
      <main className="fkCheckoutWrap">
        {/* Sticky top header */}
        <header className="fkCheckoutHeader">
          <div className="fkCheckoutHeaderInner">
            <button
              type="button"
              onClick={() => go("menu")}
              aria-label="Back to menu"
              className="fkBackBtn"
            >
              <ChevronLeft className="w-6 h-6" strokeWidth={2.5} />
            </button>
            <div>
              <h1 className="fkCheckoutTitle">Checkout</h1>
              <p className="fkCheckoutSubtitle">One Craving Away</p>
            </div>
          </div>
          <div className="ttDividerGold" />
        </header>

        <div className="fkCheckoutBody">
          {/* Table Banner or Takeaway / Delivery Switcher */}
          {table ? (
            <div className="fkTableBanner">
              <Utensils className="fkTableBannerIcon" />
              <div>
                <p className="fkTableBannerTitle">Dine-in · {table.name}</p>
                <p className="fkTableBannerNote">
                  Your order goes straight to the kitchen.
                </p>
              </div>
            </div>
          ) : (
            <div
              className="fkModeSwitch"
              role="group"
              aria-label="Order type"
            >
              <button
                type="button"
                onClick={() => {
                  update("mode", "pickup");
                  keep("oca-service", "pickup");
                }}
                className={`fkModeBtn ${
                  form.mode === "pickup" ? "isActive" : ""
                }`}
                aria-pressed={form.mode === "pickup"}
              >
                <Store className="w-4 h-4" />
                <span>Takeaway</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  update("mode", "dinein");
                  keep("oca-service", "dinein");
                }}
                className={`fkModeBtn ${
                  form.mode === "dinein" ? "isActive" : ""
                }`}
                aria-pressed={form.mode === "dinein"}
              >
                <Utensils className="w-4 h-4" />
                <span>Dine in</span>
              </button>
              <button
                type="button"
                disabled={!hasDeliveryArea(rules)}
                onClick={() => {
                  update("mode", "delivery");
                  keep("oca-service", "delivery");
                }}
                className={`fkModeBtn ${
                  form.mode === "delivery" ? "isActive" : ""
                }`}
                aria-pressed={form.mode === "delivery"}
              >
                <Bike className="w-4 h-4" />
                <span>Delivery</span>
              </button>
            </div>
          )}

          {/* Your Details Card */}
          <section className="fkCard">
            <h2 className="fkCardTitle">
              {table ? "Table details" : "Your details"}
            </h2>
            {table ? (
              <p className="fkCityNote">{table.name} · OCA</p>
            ) : (
              <div className="space-y-3" style={{ display: "grid", gap: "0.75rem" }}>
                <div className="fkField">
                  <input
                    className="fkInputBlock"
                    placeholder="Name *"
                    autoComplete="name"
                    maxLength={100}
                    value={form.name}
                    onChange={(e) => update("name", e.target.value)}
                  />
                </div>
                <div className="fkField">
                  <div className="fkPhoneInputWrap">
                    <span className="fkPhonePrefix">+91</span>
                    <input
                      className="fkPhoneInput"
                      placeholder="10-digit mobile number *"
                      inputMode="numeric"
                      maxLength={10}
                      autoComplete="tel-national"
                      value={form.phone}
                      onChange={(e) =>
                        update(
                          "phone",
                          e.target.value.replace(/\D/g, "").slice(0, 10),
                        )
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Delivery Address Card (Delivery mode only) */}
          {delivery && (
            <section className="fkCard">
              <h2 className="fkCardTitle">Deliver to</h2>
              <div style={{ display: "grid", gap: "0.75rem" }}>
                {addresses.map((a) => {
                  const selected =
                    form.address === a.text && form.pincode === a.pin;
                  const blocked =
                    !!a.pin && !isPincodeDeliverable(rules, a.pin);
                  return (
                    <div
                      key={a.text + a.pin}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        fields((f) => ({
                          ...f,
                          address: a.text,
                          pincode: a.pin,
                        }));
                        setLabel(a.label);
                        setRequest("");
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter")
                          (e.currentTarget as HTMLElement).click();
                      }}
                      className={`fkAddressCard ${
                        selected ? "isSelected" : ""
                      } ${blocked ? "isBlocked" : ""}`}
                    >
                      <span className="fkAddressIconWrap">
                        {a.label === "Home" ? (
                          <Home className="w-4 h-4" />
                        ) : a.label === "Work" ? (
                          <Briefcase className="w-4 h-4" />
                        ) : (
                          <MapPin className="w-4 h-4" />
                        )}
                      </span>
                      <div className="fkAddressBody">
                        <p className="fkAddressLabel">
                          <span>{a.label || "Address"}</span>
                          {selected && (
                            <Check
                              className="w-4 h-4 text-green-600 inline"
                              strokeWidth={3}
                            />
                          )}
                        </p>
                        <p className="fkAddressText">
                          {a.text}
                          {a.pin ? ` - ${a.pin}` : ""}
                        </p>
                        {blocked && (
                          <p className="fkAddressBlockedNote">
                            We do not deliver to this pincode yet
                          </p>
                        )}
                      </div>
                      {selected && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAddrDraft({
                              label: a.label,
                              text: a.text,
                              pincode: a.pin,
                            });
                            setAddrSheetOpen(true);
                          }}
                          className="fkAddressEditBtn"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => {
                    setAddrDraft(null);
                    setAddrSheetOpen(true);
                  }}
                  className="fkAddAddressBtn"
                >
                  <Plus className="w-4 h-4" strokeWidth={3} />
                  <span>
                    {addresses.length
                      ? "Add a new address"
                      : "Add delivery address"}
                  </span>
                </button>

                <label className="fkCheckboxLabel">
                  <input
                    type="checkbox"
                    checked={saveAddress}
                    onChange={(e) => remember(e.target.checked)}
                  />
                  <span>Save this address on this device</span>
                </label>
              </div>
            </section>
          )}

          {/* Add a Drink Card (Mojitos) */}
          {mojitos.length > 0 && (
            <section className="fkCard">
              <h2 className="fkCardTitle">Add a drink</h2>
              <p className="fkCardSubtitle">
                Complete your meal with a refreshing Mojito.
              </p>
              <div className="fkDrinkRail">
                {mojitos.map((item) => {
                  const line = cart.find((l) => l.dish === item.id);
                  const inCartQty = line?.qty ?? 0;
                  return (
                    <div key={item.id} className="fkDrinkCard">
                      <div className="fkDrinkThumb">
                        <img
                          src={foodPhoto(item.id)}
                          alt={item.name}
                          loading="lazy"
                        />
                      </div>
                      <div className="fkDrinkInfo">
                        <p className="fkDrinkName">{item.name}</p>
                        <p className="fkDrinkPrice">
                          ₹{Math.min(...Object.values(item.prices))}
                        </p>
                      </div>
                      {inCartQty > 0 ? (
                        <div className="fkQtyControl">
                          <button
                            type="button"
                            className="fkQtyBtn"
                            aria-label={"Remove " + item.name}
                            onClick={() =>
                              editCart(
                                cart
                                  .map((l) =>
                                    l.dish === item.id
                                      ? { ...l, qty: l.qty - 1 }
                                      : l,
                                  )
                                  .filter((l) => l.qty > 0),
                              )
                            }
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="fkQtyVal">{inCartQty}</span>
                          <button
                            type="button"
                            className="fkQtyBtn"
                            aria-label={"Add " + item.name}
                            onClick={() =>
                              editCart(
                                cart.map((l) =>
                                  l.dish === item.id
                                    ? { ...l, qty: Math.min(50, l.qty + 1) }
                                    : l,
                                ),
                              )
                            }
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="fkTagBtn"
                          style={{
                            padding: "0.4rem 0.75rem",
                            fontSize: "0.8rem",
                            borderColor: "var(--gold)",
                            color: "var(--navy)",
                          }}
                          onClick={() => {
                            const portions = Object.keys(item.prices);
                            if (portions.length > 1) {
                              detail(item);
                            } else {
                              editCart([
                                ...cart,
                                {
                                  dish: item.id,
                                  portion: portions[0],
                                  qty: 1,
                                },
                              ]);
                            }
                          }}
                        >
                          <Plus className="w-3 h-3" /> Add +
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Kitchen Notes Card */}
          <section className="fkCard">
            <h2 className="fkCardTitle">Notes for the kitchen (optional)</h2>
            <textarea
              className="fkInputBlock"
              rows={2}
              maxLength={400}
              placeholder="Extra spicy, no cutlery, less salt..."
              value={form.instructions}
              onChange={(e) => update("instructions", e.target.value)}
              style={{ resize: "none" }}
            />
          </section>

          {/* Order Summary Card */}
          <section className="fkCard">
            <h2 className="fkCardTitle">Order summary</h2>
            <ul className="fkSummaryList">
              {cart.map((l) => {
                const d = dish(l.dish);
                const isVegItem = dishDiet(d) === "Veg";
                const lineTotal = l.qty * (d.prices[l.portion] ?? 0);
                return (
                  <li key={l.dish + l.portion} className="fkSummaryItem">
                    <div className="fkSummaryItemName">
                      {dishDiet(d) && <VegMark veg={isVegItem} />}
                      <div>
                        <span>
                          {l.qty} × {d.name} · {l.portion}
                        </span>
                        {l.note && (
                          <p
                            style={{
                              margin: "0.15rem 0 0",
                              fontSize: "0.78rem",
                              color: "#7a7062",
                            }}
                          >
                            Note: {l.note}
                          </p>
                        )}
                      </div>
                    </div>
                    <span className="fkSummaryItemPrice">₹{lineTotal}</span>
                  </li>
                );
              })}
            </ul>

            <div className="fkTotalsBlock">
              <div className="fkTotalsRow">
                <span>Food subtotal</span>
                <span>₹{subtotal}</span>
              </div>
              {delivery && (
                <div className="fkTotalsRow">
                  <span>Delivery fee</span>
                  <span>{fee ? `₹${fee}` : "Free"}</span>
                </div>
              )}
              <div className="fkGrandTotalRow">
                <span>Total</span>
                <span>₹{total}</span>
              </div>
            </div>

            {offerFree && (
              <FreeDeliveryProgress
                subtotal={subtotal}
                target={rules.freeAt!}
                className="mt-2"
              />
            )}

            {minimumShort > 0 && (
              <p className="fkMsgError" style={{ margin: "0.4rem 0" }}>
                Add ₹{minimumShort} more to reach the minimum delivery order.
              </p>
            )}

            <p className="fkCashNote">
              <span>💵</span>
              <span>
                Pay by cash{" "}
                {delivery
                  ? "on delivery"
                  : table
                    ? "at the table"
                    : "at the counter"}
                .
              </span>
            </p>
          </section>

          {error && (
            <p className="fkAlertBanner" role="alert">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </p>
          )}

          {/* Place Order Sticky Button */}
          <button
            type="button"
            onClick={send}
            disabled={
              busy ||
              !count ||
              minimumShort > 0 ||
              invalidPin ||
              (delivery && !form.address)
            }
            className="fkPrimaryBtn"
            style={{ padding: "1.1rem" }}
          >
            {busy ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span>Placing order…</span>
              </>
            ) : (
              <span>
                {table ? "Send to kitchen · ₹" : "Place order · ₹"}
                {total}
              </span>
            )}
          </button>
        </div>

        {/* AddressSheet Modal */}
        <AnimatePresence>
          {addrSheetOpen && (
            <AddressSheet
              rules={rules}
              initial={addrDraft}
              onClose={() => setAddrSheetOpen(false)}
              onSave={(a) => {
                const converted: Address = {
                  label: a.label,
                  text: a.text,
                  pin: a.pincode,
                };
                const updated = [
                  converted,
                  ...addresses.filter(
                    (x) => x.text !== converted.text || x.pin !== converted.pin,
                  ),
                ];
                setAddresses(updated);
                persistAddresses(updated);
                fields((f) => ({
                  ...f,
                  address: a.text,
                  pincode: a.pincode,
                }));
                setLabel(a.label);
                setAddrSheetOpen(false);
                fail("");
              }}
            />
          )}
        </AnimatePresence>

        {celebrate && <Celebration onDone={() => setCelebrate(false)} />}
      </main>
    );
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CONFIRMATION SCREEN (MATCHING FRIED KING)
  // ══════════════════════════════════════════════════════════════════════════

  if (panel === "confirmation") {
    const recent = receipts[0];
    const orderRef = recent
      ? `#TT-${recent.id.slice(0, 6).toUpperCase()}`
      : "#TT-ORDER";
    return (
      <main className="fkConfirmScreen">
        <div className="fkConfirmCard">
          <div className="fkConfirmHeader">
            <motion.div
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", damping: 14 }}
              className="fkConfirmCheck"
            >
              <Check className="w-9 h-9" strokeWidth={3} />
            </motion.div>
            <h1 className="fkConfirmTitle">Order placed</h1>
            <p className="fkConfirmSubtitle">One Craving Away</p>
          </div>
          <div className="ttDividerGold" />

          <div className="fkConfirmBody">
            <p className="fkOrderNumLabel">Order number</p>
            <p className="fkOrderNumValue">{orderRef}</p>
            <p className="fkConfirmPills">
              <span>₹{recent?.total ?? total}</span> ·<span>Cash</span> ·
              <span>{recent?.label ?? label}</span>
            </p>

            <p className="fkConfirmMsg">
              The restaurant will confirm your order shortly.
            </p>

            

            <button
              type="button"
              onClick={() => go("menu")}
              className="fkBackMenuBtn"
            >
              Back to menu
            </button>
          </div>
        </div>
      </main>
    );
  }

  // ══════════════════════════════════════════════════════════════════════════
  // MAIN MENU BROWSER VIEW
  // ══════════════════════════════════════════════════════════════════════════

  return (
    <main id="browse-menu" className="wrap menuBody ttMenu ocaMenu">
      <header className="ocaHead">
        <button aria-label="Back to order options" onClick={()=>go(table ? "history" : "service")}><ChevronLeft/></button>
        <label className="ocaSearch">
          <Search size={18} aria-hidden/>
          <input type="search" aria-label="Search the menu" placeholder="Search in One Craving Away" value={q} onChange={e=>{search(e.target.value); setSlide(0);category("All"); window.scrollTo(0,0)}}/>
        </label>
        <button className="ocaAccount" aria-label="Account" onClick={()=>{returnPanel.current="menu";go("account")}}><UserRound size={19}/><span>Profile</span></button>
      </header>
      {!q && (
        <>
          <div className="ocaBrand">
          <span className={brand.logo_url && brand.logo_url!=="/oca.jpeg" ? "ocaSeal uploaded" : "ocaSeal"}><img src={brand.logo_url || "/oca.jpeg"} alt=""/></span>
          <div><h1>{brand.restaurant_name || "One Craving Away"}</h1>
          <p>{brand.tagline || "Crafted for your cravings"}</p>
          <div className="brandActions">
        <button className="ocaMode" aria-label={table ? label+" View bill" : "Choose order type"} onClick={() => go(table ? "history" : "service")}>
          {table || form.mode === "dinein" ? <Utensils size={16}/> : delivery ? <Bike size={17}/> : <ShoppingBag size={16}/>}
          {label}{table && <>&middot; View bill</>}<ChevronDown size={14}/>
        </button>
        <button className="ocaOrders" aria-label="My orders" onClick={()=>go("history")}><ReceiptText size={19}/><span>My orders</span></button>
          </div></div>
        </div>
          {banners.length > 0 && <section className="dishShowcase" aria-label="Menu banners">
            <div
              className="posterRail"
              ref={banner}
              onScroll={(e) => {
                const el = e.currentTarget;
                if (el.clientWidth)
                  setSlide(Math.round(el.scrollLeft / el.clientWidth));
              }}
            >
              {banners.map(b => {
                const d = b.dishId ? dish(b.dishId) : undefined;
                if (!d || b.description || b.title.length > 24) {
                  const content = <>
                    {b.image_url && <img src={b.image_url} alt="" />}
                    <span><strong>{b.title}{d && <> &middot; &#8377;{Math.min(...Object.values(d.prices))}</>}</strong>{b.description && <span>{b.description}</span>}</span>
                  </>;
                  return d ? (
                    <button className="menuPromo" key={b.id} onClick={() => detail(d, cart.find(l => l.dish === d.id))}>{content}</button>
                  ) : <article className="menuPromo" key={b.id}>{content}</article>;
                }
                return (
                  <button
                    className="dishPoster"
                    data-short={b.title.replace(/^OCA Special /, "").length <= 7 || undefined}
                    aria-label={"View featured " + b.title}
                    key={b.id}
                    onClick={() =>
                      detail(
                        d,
                        cart.find((l) => l.dish === d.id),
                      )
                    }
                  >
                    <img
                      className={d.id === 18 ? "wideBanner" : undefined}
                      src={b.image_url || foodPhoto(d.id)}
                      alt=""
                    />
                    <span className="posterCaption">
                      <small>{b.title.startsWith("OCA Special ") ? "OCA Special" : "House pick"}</small>
                      <strong>{b.title.replace(/^OCA Special /, "")}</strong>
                      <span className="posterDeal">
                        <em>{Object.keys(d.prices).length > 1 ? "From" : "Just"}</em>
                        <span>&#8377;</span>{Math.min(...Object.values(d.prices))}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="posterDots">
              {banners.length > 1 && banners.map((b, i) => (
                  <button
                    key={b.id}
                    aria-label={"Show " + b.title}
                    aria-pressed={slide === i}
                    onClick={() => showPoster(i)}
                  />
                ))}
            </div>
          </section>}
        </>
      )}

      <div className="ocaCategories">
        <button className="railArrow" aria-label="Previous categories" onClick={()=>browseCategories(-1)}><ChevronLeft size={19}/></button>
      <nav ref={categoryStrip} className="categoryRail" aria-label="Jump to a menu section">
        <button aria-pressed={cat === "All"} onClick={() => jump("All")}>
          <span className="allIcon"><LayoutGrid size={24}/></span>
          <span>All dishes</span>
        </button>
        {categories
          .filter((c) => shown.some((d) => d.category === c))
          .map((c) => (
            <button key={c} aria-pressed={cat === c} onClick={() => jump(c)}>
              <img
                src={images[c] || foodPhoto(dishes.find((d) => d.category === c)!.id)}
                alt=""
                loading="lazy"
              />
              <span>{menuGroups[c] || c}</span>
            </button>
          ))}
      </nav>
      <button className="railArrow" aria-label="More categories" onClick={()=>browseCategories(1)}><ChevronRight size={19}/></button>
      </div>

      <div className="ttToolbar">
        <button onClick={() => go("category")}><SlidersHorizontal size={15}/> Categories <ChevronDown size={14}/></button>
        {["Veg", "Non-veg"].map((v) => (
          <button
            key={v}
            aria-pressed={diet === v}
            onClick={() => setDiet(diet === v ? "" : v)}
          >
            <span className={"dietMark "+(v==="Veg"?"veg":"meat")}/>{v}
          </button>
        ))}
      </div>

      <div className="catalogSections">
        {!shown.length && (
          <p>
            No matching dishes.{" "}
            <button
              onClick={() => {
                search("");
                category("All");
                setDiet("");
              }}
            >
              Clear filters
            </button>
          </p>
        )}
        {!q && !diet && cat === "All" && picks.length > 0 && (
          <section className="productSection favourites">
            <h3>Recommended</h3>
            <div className="foodGrid">
              {picks.map(renderCard)}
            </div>
          </section>
        )}
        {categories.map((c) => {
          const items = shown.filter((d) => d.category === c);
          return (
            items.length > 0 && (
              <section id={"section-" + c} className="productSection" key={c}>
                <h3>{c} <small>{items.length}</small></h3>
                <div className="foodGrid">{items.map(renderCard)}</div>
              </section>
            )
          );
        })}
      </div>

      

      {!count && panel === "menu" && <button className="menuShortcut" onClick={()=>go("category")}><Utensils size={19}/>Menu</button>}
      {/* Cart dock */}
      <AnimatePresence>
        {count > 0 && panel === "menu" && (
          <motion.div
            initial={{ y: 90 }}
            animate={{ y: 0 }}
            exit={{ y: 90 }}
            transition={{ type: "spring", damping: 24, stiffness: 300 }}
            className="fkCartDock"
          >
            <div className="ttDividerGold" />
            <div className="fkCartDockInner">
              {offerFree && (
                <FreeDeliveryProgress
                  subtotal={subtotal}
                  target={rules.freeAt!}
                  className="mb-2"
                />
              )}
              <button
                type="button"
                onClick={() => go("bag")}
                className="fkCartBarBtn"
              >
                <span className="fkCartBarLeft">
                  <span className="fkCartBarBadge">
                    <ShoppingBag className="w-4 h-4" />
                  </span>
                  <span className="fkCartBarText">
                    {count} {count === 1 ? "item" : "items"} added
                  </span>
                </span>
                <span className="fkCartBarRight">
                  <span>₹{subtotal}</span>
                  <ChevronRight className="w-5 h-5" />
                </span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Cart Drawer Bottom Sheet (Matching Fried King) */}
      <AnimatePresence>
        {panel === "bag" && (
          <motion.div
            className="fkModalOverlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => go("menu")}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Your order"
              className="fkModalSheet"
              initial={{ y: "100%" }}
              animate={{ y: 0 }}
              exit={{ y: "100%" }}
              transition={{ type: "spring", damping: 28, stiffness: 320 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="fkSheetHeader">
                <h2>Your order</h2>
                <button
                  type="button"
                  onClick={() => go("menu")}
                  aria-label="Close"
                  className="fkCloseBtn"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="ttDividerGold" />

              <div className="fkSheetContent">
                {!count ? (
                  <div className="fkEmptyCart">
                    <ShoppingBag className="fkEmptyCartIcon" />
                    <p className="fkEmptyCartTitle">Your order is empty</p>
                    <p className="fkEmptyCartNote">
                      Add delicious dishes from the menu to start.
                    </p>
                  </div>
                ) : (
                  <ul className="fkCartList">
                    {cart.map((l) => {
                      const d = dish(l.dish);
                      const isVeg = dishDiet(d) === "Veg";
                      const linePrice = d.prices[l.portion] ?? 0;
                      return (
                        <li
                          key={l.dish + l.portion}
                          className="fkCartItem"
                        >
                          <div className="fkCartItemTop">
                            {dishDiet(d) && <VegMark veg={isVeg} />}
                            <div className="fkCartItemThumb">
                              <img src={foodPhoto(l.dish)} alt={d.name} />
                            </div>
                            <div className="fkCartItemMeta">
                              <p className="fkCartItemTitle">{d.name}</p>
                              <p className="fkCartItemSub">
                                {l.portion} · ₹{linePrice * l.qty}
                              </p>
                            </div>
                            <div className="fkQtyControl">
                              <button
                                type="button"
                                className="fkQtyBtn"
                                aria-label="Remove one"
                                onClick={() =>
                                  editCart(
                                    cart
                                      .map((x) =>
                                        x === l
                                          ? { ...x, qty: x.qty - 1 }
                                          : x,
                                      )
                                      .filter((x) => x.qty > 0),
                                  )
                                }
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="fkQtyVal">{l.qty}</span>
                              <button
                                type="button"
                                className="fkQtyBtn"
                                aria-label="Add one"
                                disabled={l.qty >= 50}
                                onClick={() =>
                                  editCart(
                                    cart.map((x) =>
                                      x === l ? { ...x, qty: x.qty + 1 } : x,
                                    ),
                                  )
                                }
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <input
                            className="fkCartItemNoteInput"
                            placeholder="Special note for kitchen (optional)..."
                            maxLength={200}
                            value={l.note ?? ""}
                            onChange={(e) =>
                              editCart(
                                cart.map((x) =>
                                  x === l ? { ...x, note: e.target.value } : x,
                                ),
                              )
                            }
                          />
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {count > 0 && (
                <div className="fkSheetFooter">
                  {offerFree && (
                    <FreeDeliveryProgress
                      subtotal={subtotal}
                      target={rules.freeAt!}
                      className="mb-2"
                    />
                  )}
                  <div className="fkTotalsBlock" style={{ marginBottom: "0.85rem" }}>
                    <div className="fkTotalsRow">
                      <span>Food subtotal</span>
                      <span>₹{subtotal}</span>
                    </div>
                    {delivery && (
                      <div className="fkTotalsRow">
                        <span>Delivery fee</span>
                        <span>{fee ? `₹${fee}` : "Free"}</span>
                      </div>
                    )}
                    <div className="fkGrandTotalRow">
                      <span>Total</span>
                      <span>₹{total}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => go("checkout")}
                    className="fkPrimaryBtn"
                  >
                    <span>Checkout</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Other dialog sheets (service, category, dish, history, account) */}
      {panel !== "menu" && panel !== "bag" && (
        <Frame
          key={panel}
          title={titles[panel]}
          close={() =>
            go(
              panel === "dish" || panel === "account"
                ? returnPanel.current
                : "menu",
            )
          }
        >
          {panel === "service" && (
            <div className="options">
              <button onClick={() => selectMode("pickup")}>
                <strong>Takeaway</strong>
                <small>Collect at the counter</small>
              </button>
              <button onClick={() => selectMode("dinein")}>
                <strong>Dine in</strong>
                <small>Eat at the restaurant</small>
              </button>
              <button
                disabled={!hasDeliveryArea(rules)}
                onClick={() => selectMode("delivery")}
              >
                <strong>Delivery</strong>
                <small>
                  {hasDeliveryArea(rules)
                    ? rules.allPincodes
                      ? "All pincodes eligible"
                      : "Check your pincode at checkout"
                    : "Delivery is currently paused"}
                </small>
              </button>
              <p>Dining here? Scan the QR on your table.</p>
            </div>
          )}

          {panel === "category" && (
            <div className="options">
              {["All", ...categories].map((c) => (
                <button
                  key={c}
                  onClick={() => {
                    jump(c);
                  }}
                >
                  {c === "All" ? "All dishes" : c}
                </button>
              ))}
            </div>
          )}

          {panel === "dish" && details && (
            <>
              {foodPhoto(details.id) && (
                <img
                  className="detailPhoto"
                  src={foodPhoto(details.id)}
                  alt={details.name}
                />
              )}
              <small>Illustrative image. Presentation may vary.</small>
              <p>
                {details.category}
                {details.notes ? " · " + details.notes : ""}
              </p>
              <fieldset>
                <legend>Portion</legend>
                {Object.entries(details.prices).map(([s, p]) => (
                  <label className="option" key={s}>
                    <input
                      type="radio"
                      checked={size === s}
                      onChange={() => {
                        portion(s);
                        const l = cart.find(
                          (l) => l.dish === details.id && l.portion === s,
                        );
                        quantity(l?.qty ?? 1);
                        itemNote(l?.note ?? "");
                      }}
                    />
                    {s}
                    <b>₹{p}</b>
                  </label>
                ))}
              </fieldset>
              <label>
                Item instructions
                <textarea
                  maxLength={200}
                  placeholder="Optional kitchen note"
                  value={note}
                  onChange={(e) => itemNote(e.target.value)}
                />
              </label>
              <div className="step">
                <button
                  aria-label="Decrease quantity"
                  disabled={qty <= 1}
                  onClick={() => quantity(qty - 1)}
                >
                  −
                </button>
                {qty}
                <button
                  aria-label="Increase quantity"
                  disabled={qty >= 50}
                  onClick={() => quantity(qty + 1)}
                >
                  +
                </button>
              </div>
              <button
                className="primary"
                onClick={add}
                disabled={!details.available}
              >
                {details.available
                  ? (cart.some(
                      (l) => l.dish === details.id && l.portion === size,
                    )
                      ? "Update bag"
                      : "Add to bag") +
                    " · ₹" +
                    qty * details.prices[size]
                  : "Sold out"}
              </button>
            </>
          )}

          {panel === "history" && (
            <>
              {table && (
                <>
                  <h3>Open bill · {table.name}</h3>
                  {bill === null ? (
                    <p>Loading bill…</p>
                  ) : (
                    <>
                      {bill.map((r) => (
                        <article className="receipt" key={r.reference}>
                          <b>
                            {r.status} · ₹{r.total}
                          </b>
                          {r.lines.map((l) => (
                            <p key={l.name + l.portion}>
                              {l.qty} × {l.name} · {l.portion}
                            </p>
                          ))}
                        </article>
                      ))}
                      <strong>
                        Table total ₹{bill.reduce((a, r) => a + r.total, 0)}
                      </strong>
                    </>
                  )}
                </>
              )}
              {(table ? [] : receipts).map((r) => (
                <article className="receipt" key={r.id}>
                  <p className="eyebrow">
                    {r.status} · {r.id.slice(0, 8)}
                  </p>
                  <h3>
                    {r.label} · ₹{r.total}
                  </h3>
                  <small>{new Date(r.date).toLocaleString("en-IN")}</small>
                  {r.lines.map((l) => (
                    <p key={l.dish + l.portion}>
                      {l.qty} × {dish(l.dish)?.name ?? "Dish"} · {l.portion}
                    </p>
                  ))}
                </article>
              ))}
              {!table && !receipts.length && (
                <p>Your orders on this device will appear here.</p>
              )}
              <button className="primary" onClick={() => go("menu")}>
                {table ? "Add another round" : "Back to menu"}
              </button>
            </>
          )}

          {panel === "account" && (
            <>
              <h3>
                {accountPhone
                  ? "Saved addresses"
                  : "Saved addresses on this device"}
              </h3>
              {error && <p role="alert">{error}</p>}
              {addresses.length ? (
                addresses.map((a, i) => (
                  <div key={a.text + a.pin} className="bagLine">
                    <span>
                      {a.label} · {a.text} · {a.pin}
                    </span>
                    <button
                      onClick={async () => {
                        try {
                          await persistAddresses(
                            addresses.filter((_, j) => j !== i),
                          );
                        } catch {
                          fail("Could not update saved addresses.");
                        }
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))
              ) : (
                <p>No saved addresses yet.</p>
              )}
              {phoneEnabled ? (
                <CustomerAccount
                  onPhone={(p) => {
                    identify(p);
                    if (p) fields((f) => ({ ...f, phone: p.slice(-10) }));
                  }}
                  onHistory={() => go("history")}
                />
              ) : (
                <>
                  <p>
                    Guest checkout is available. Phone sign-in is currently
                    offline.
                  </p>
                  <button onClick={() => go("history")}>View my orders</button>
                </>
              )}
            </>
          )}
        </Frame>
      )}

      {celebrate && <Celebration onDone={() => setCelebrate(false)} />}
    </main>
  );
}
