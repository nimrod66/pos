"use client";

import { Banknote, CreditCard, Minus, PackageSearch, Plus, ScanLine, Search, ShieldCheck, Smartphone, Trash2, UserRound, AlertTriangle } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { PrimaryButton } from "@/components/ui/buttons";
import { FormError, Input, Select } from "@/components/ui/form-controls";
import { Modal } from "@/components/ui/modal";
import { uuid } from "@/lib/uuid";
import { PERMISSIONS } from "@/features/auth/access-control";
import { usePermission } from "@/features/auth/hooks/use-permission";
import { useAuthStore } from "@/features/auth/store/auth-store";
import {
  type Customer,
  operationsGateway,
} from "@/features/operations/operations-gateway";
import { recordOperationalEvent } from "@/features/operations/operational-metrics";
import { useCartStore } from "@/features/pos/store/cart-store";
import {
  belongsToCashier,
  OFFLINE_SALES_KEY,
  queueOfflineSale,
  readOfflineSales,
  replayOfflineSales,
} from "@/features/pos/store/offline-sales";
import { medicineImage } from "@/features/medicines/lib/medicine-image";
import { BarcodeScanner } from "@/features/pos/components/barcode-scanner";
import {
  type Prescription,
  prescriptionGateway,
} from "@/features/prescriptions/prescription-gateway";
import {
  type CashRegisterConfig,
  getLocalTerminalId,
  setLocalTerminalId,
  terminalGateway,
} from "@/features/terminals/terminal-gateway";
import { getLastConnectorBarcode } from "@/features/terminals/local-hardware-connector";
import {
  centsToMoney,
  formatKes,
  moneyToCents,
  multiplyMoney,
} from "@/features/workspace/lib/money";
import { stockForMedicine } from "@/features/workspace/lib/workspace-helpers";
import { calculateCheckoutPayments, checkoutLineCents } from "@/features/workspace/lib/checkout-payments";
import {
  getWorkspaceErrorMessage,
  useWorkspaceQuery,
  workspaceGateway,
} from "@/features/workspace/gateway/workspace-gateway";
import { WorkspaceError } from "@/features/workspace/store/workspace-store";
import type { CheckoutInput, PaymentCapabilities } from "@/features/workspace/types";
import type { PosLookupItem } from "@/features/workspace/types";
import { cn } from "@/lib/cn";
import { useDrugInteractions } from "@/features/drug-interactions/use-drug-interactions";
import { SEVERITY_STYLES } from "@/features/drug-interactions/types";

function subscribeToNetwork(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

export function PosPage() {
  const router = useRouter();
  const medicines = useWorkspaceQuery((state) => state.medicines);
  const batches = useWorkspaceQuery((state) => state.batches);
  const categories = useWorkspaceQuery((state) => state.categories);
  const units = useWorkspaceQuery((state) => state.units);
  const currentShiftId = useWorkspaceQuery((state) => state.currentShiftId);
  const shifts = useWorkspaceQuery((state) => state.shifts);
  const sales = useWorkspaceQuery((state) => state.sales);
  const cashierId = useAuthStore((state) => state.session?.user.id);
  const branchId = useAuthStore((state) => state.session?.user.activeBranch.id);
  const canApprovePrescription = usePermission(
    PERMISSIONS.PRESCRIPTION_APPROVE,
  );
  const canCloseShift = usePermission(
    PERMISSIONS.SHIFT_CLOSE,
  );
  const lines = useCartStore((state) => state.lines);
  const customerId = useCartStore((state) => state.customerId);
  const cashTendered = useCartStore((state) => state.cashTendered);
  const creditAmount = useCartStore((state) => state.creditAmount);
  const paymentMethod = useCartStore((state) => state.paymentMethod);
  const mpesaMode = useCartStore((state) => state.mpesaMode);
  const mpesaPhone = useCartStore((state) => state.mpesaPhone);
  const mpesaReference = useCartStore((state) => state.mpesaReference);
  const prescriptionReferenceId = useCartStore(
    (state) => state.prescriptionReferenceId,
  );
  const addItem = useCartStore((state) => state.addItem);
  const removeItem = useCartStore((state) => state.removeItem);
  const setQuantity = useCartStore((state) => state.setQuantity);
  const setLineDiscount = useCartStore((state) => state.setLineDiscount);
  const setLineUnit = useCartStore((state) => state.setLineUnit);
  const setPaymentMethod = useCartStore((state) => state.setPaymentMethod);
  const setMpesaMode = useCartStore((state) => state.setMpesaMode);
  const setMpesaPhone = useCartStore((state) => state.setMpesaPhone);
  const setMpesaReference = useCartStore((state) => state.setMpesaReference);
  const setCashTendered = useCartStore((state) => state.setCashTendered);
  const setCreditAmount = useCartStore((state) => state.setCreditAmount);
  const setCustomerId = useCartStore((state) => state.setCustomerId);
  const payments = useCartStore((state) => state.payments);
  const addPayment = useCartStore((state) => state.addPayment);
  const removePayment = useCartStore((state) => state.removePayment);
  const updatePayment = useCartStore((state) => state.updatePayment);
  const setPrescriptionReferenceId = useCartStore(
    (state) => state.setPrescriptionReferenceId,
  );
  const prepareCheckoutKey = useCartStore((state) => state.prepareCheckoutKey);
  const resetCheckoutKey = useCartStore((state) => state.resetCheckoutKey);
  const clear = useCartStore((state) => state.clear);
  const [query, setQuery] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [paymentCapabilities, setPaymentCapabilities] =
    useState<PaymentCapabilities | null>(null);
  const [registerConfig, setRegisterConfig] =
    useState<CashRegisterConfig | null>(null);
  const [categoryId, setCategoryId] = useState("ALL");
  const [mobileView, setMobileView] = useState<"products" | "cart">("products");
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResults, setLookupResults] = useState<PosLookupItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [scanStatus, setScanStatus] = useState("");
  const [scanTone, setScanTone] = useState<"info" | "success" | "warn" | "error">("info");
  const [showScanner, setShowScanner] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const isOnline = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine, () => true);
  const [queuedSales, setQueuedSales] = useState(readOfflineSales);
  const [showQueuedSales, setShowQueuedSales] = useState(false);
  const [replayingSales, setReplayingSales] = useState(false);
  const checkoutInFlight = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const drugInteractions = useDrugInteractions();

  // Shift summary data
  const currentShift = shifts.find((s) => s.id === currentShiftId);
  const shiftSales = sales.filter((s) => s.shiftId === currentShiftId && s.status === "COMPLETED");
  const shiftTotal = shiftSales.reduce((sum, s) => sum + moneyToCents(s.total), 0);
  const shiftItemCount = shiftSales.reduce((sum, s) => sum + s.items.reduce((itemSum, item) => itemSum + item.quantity, 0), 0);

  // Quick items - top selling medicines by frequency
  const quickItems = useMemo(() => {
    const medicineFrequency = new Map<string, number>();
    sales.slice(0, 100).forEach((sale) => {
      sale.items.forEach((item) => {
        medicineFrequency.set(item.medicineId, (medicineFrequency.get(item.medicineId) ?? 0) + item.quantity);
      });
    });
    return medicines
      .filter((m) => m.status === "ACTIVE" && medicineFrequency.has(m.id))
      .sort((a, b) => (medicineFrequency.get(b.id) ?? 0) - (medicineFrequency.get(a.id) ?? 0))
      .slice(0, 8);
  }, [medicines, sales]);

  // Suspended sales - persisted so a refresh never loses a parked basket
  interface SuspendedSale {
    id: string;
    lines: typeof lines;
    customerId: string | null;
    timestamp: number;
  }
  const SUSPENDED_KEY = "pharmacy-pos:suspended-sales";
  function loadSuspended(): SuspendedSale[] {
    try { return JSON.parse(localStorage.getItem(SUSPENDED_KEY) ?? "[]") as SuspendedSale[]; } catch { return []; }
  }
  const [suspendedSales, setSuspendedSales] = useState<SuspendedSale[]>(loadSuspended);
  const [showSuspended, setShowSuspended] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);

  function persistSuspended(next: SuspendedSale[]) {
    setSuspendedSales(next);
    localStorage.setItem(SUSPENDED_KEY, JSON.stringify(next));
  }

  // Visible, auto-dismissing feedback for scans and cart actions.
  const notifyRef = useRef<number | null>(null);
  function notify(message: string, tone: "info" | "success" | "warn" | "error" = "info") {
    setScanStatus(message);
    setScanTone(tone);
    if (notifyRef.current !== null) window.clearTimeout(notifyRef.current);
    notifyRef.current = window.setTimeout(() => setScanStatus(""), 4000);
  }

  useEffect(() => {
    let active = true;
    void operationsGateway
      .listCustomers()
      .then((rows) => {
        if (active) setCustomers(rows);
      })
      .catch(() => {
        if (active) setCustomers([]);
      });
    return () => {
      active = false;
    };
  }, []);

  async function syncQueuedSales() {
    if (!navigator.onLine || !readOfflineSales().length) return;
    setReplayingSales(true);
    try {
      await replayOfflineSales(
        () => {
          const user = useAuthStore.getState().session?.user;
          return user ? { cashierId: user.id, branchId: user.activeBranch.id } : undefined;
        },
        async (sale) => {
          try {
            await workspaceGateway.completeSale(sale);
            void recordOperationalEvent({
              eventType: "OFFLINE_QUEUE",
              status: "SUCCESS",
              reasonCode: "SALE_REPLAYED",
              source: "pos-offline-queue",
              idempotencyKey: sale.idempotencyKey,
            });
          } catch (error) {
            void recordOperationalEvent({
              eventType: "OFFLINE_QUEUE",
              status: "FAILED",
              reasonCode: error instanceof WorkspaceError ? error.code : "REPLAY_FAILED",
              source: "pos-offline-queue",
              idempotencyKey: sale.idempotencyKey,
              details: getWorkspaceErrorMessage(error, "Offline sale replay failed."),
            });
            throw error;
          }
        },
        (error) => getWorkspaceErrorMessage(error, "The sale could not sync. Retry when the server is available."),
      );
    } catch {
      setCheckoutError("Queued sales could not be updated on this device.");
    } finally {
      setQueuedSales(readOfflineSales());
      setReplayingSales(false);
    }
  }

  const syncOnReconnect = useEffectEvent(() => { void syncQueuedSales(); });

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === OFFLINE_SALES_KEY) setQueuedSales(readOfflineSales());
    };
    window.addEventListener("storage", handleStorage);
    const syncTimer = isOnline && cashierId && branchId
      ? window.setTimeout(() => syncOnReconnect(), 0)
      : undefined;
    return () => {
      window.clearTimeout(syncTimer);
      window.removeEventListener("storage", handleStorage);
    };
  }, [isOnline, cashierId, branchId]);

  useEffect(() => {
    let active = true;
    void workspaceGateway
      .getPaymentCapabilities()
      .then((capabilities) => {
        if (!active) return;
        setPaymentCapabilities(capabilities);
        if (!capabilities.mpesaStkConfigured) setMpesaMode("MANUAL");
      })
      .catch(() => {
        if (!active) return;
        setPaymentCapabilities({
          mpesaEnvironment: "unavailable",
          mpesaStkConfigured: false,
          pollingSupported: false,
        });
        setMpesaMode("MANUAL");
      });
    return () => {
      active = false;
    };
  }, [setMpesaMode]);

  useEffect(() => {
    if (!canApprovePrescription) return;
    let active = true;
    void prescriptionGateway
      .list()
      .then((items) => {
        if (active) setPrescriptions(items.filter((item) => item.status === "ACTIVE"));
      })
      .catch(() => {
        if (active) setPrescriptions([]);
      });
    return () => {
      active = false;
    };
  }, [canApprovePrescription]);

  useEffect(() => {
    const terminalId = getLocalTerminalId();
    if (!terminalId) return;
    let active = true;
    void terminalGateway.getCashRegisterConfig(terminalId)
      .then((config) => {
        if (active) setRegisterConfig(config);
      })
      .catch(() => {
        if (active) setRegisterConfig(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const [pairCode, setPairCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [assignedTerminalName, setAssignedTerminalName] = useState<string | null>(null);

  async function activateRegister() {
    if (!pairCode.trim() || pairing) return;
    setPairing(true);
    setPairError(null);
    try {
      const terminal = await terminalGateway.pairByCode(pairCode.trim());
      setLocalTerminalId(terminal.terminalId);
      setAssignedTerminalName(terminal.name);
      setPairCode("");
      try {
        setRegisterConfig(
          await terminalGateway.getCashRegisterConfig(terminal.terminalId),
        );
      } catch {
        setRegisterConfig(null);
      }
    } catch (caught) {
      setPairError(
        caught instanceof Error ? caught.message : "This code could not be activated.",
      );
    } finally {
      setPairing(false);
    }
  }


  useEffect(() => {
    if (!registerConfig) return;
    if (paymentMethod === "CASH" && !registerConfig.cashEnabled && registerConfig.mpesaEnabled) {
      setPaymentMethod("MPESA");
    } else if (paymentMethod === "MPESA" && !registerConfig.mpesaEnabled && registerConfig.cashEnabled) {
      setPaymentMethod("CASH");
    }
  }, [paymentMethod, registerConfig, setPaymentMethod]);

  useEffect(() => {
    function handleGlobalKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isEditing = target?.matches(
        "input, textarea, select, [contenteditable='true']",
      );
      if (event.key !== "/" || isEditing) return;

      event.preventDefault();
      setMobileView("products");
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    const normalized = query.trim();
    if (!normalized) return;

    let active = true;
    const timer = window.setTimeout(() => {
      if (active) setSearching(true);
      void workspaceGateway
        .lookupPos(normalized)
        .then((results) => {
          if (!active) return;
          setLookupResults(results);
          setLookupError(null);
        })
        .catch((error) => {
          if (!active) return;
          setLookupResults([]);
          setLookupError(
            getWorkspaceErrorMessage(error, "Product search could not be completed."),
          );
        })
        .finally(() => {
          if (active) setSearching(false);
        });
    }, 200);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const products = useMemo(() => {
    if (query.trim()) {
      return lookupResults.flatMap((result) => {
        const medicine = medicines.find((candidate) => candidate.id === result.id);
        if (!medicine || (categoryId !== "ALL" && result.categoryId !== categoryId)) {
          return [];
        }
        return [{ medicine, stock: result.stockAvailable }];
      });
    }
    return medicines
      .filter(
        (medicine) =>
          medicine.status === "ACTIVE" &&
          (categoryId === "ALL" || medicine.categoryId === categoryId),
      )
      .map((medicine) => ({
        medicine,
        stock: stockForMedicine(batches, medicine.id),
      }));
  }, [batches, categoryId, lookupResults, medicines, query]);
  const detailedLines = lines.flatMap((line) => {
    const medicine = medicines.find((item) => item.id === line.medicineId);
    return medicine ? [{ ...line, medicine, stock: stockForMedicine(batches, medicine.id) }] : [];
  });

  const checkoutFromShortcut = useEffectEvent(() => {
    if (canCheckout) void handleCheckout();
  });
  const suspendFromShortcut = useEffectEvent(() => suspendSale());
  const clearFromShortcut = useEffectEvent(() => {
    clear();
    notify("Sale cleared.", "warn");
  });

  // Keyboard shortcuts
  useEffect(() => {
    function handleShortcuts(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const isEditing = target?.matches(
        "input, textarea, select, [contenteditable='true']",
      );
      if (isEditing) return;

      // F1 - Focus search
      if (event.key === "F1") {
        event.preventDefault();
        setMobileView("products");
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
      // F2 - Suspend sale
      if (event.key === "F2" && lines.length > 0) {
        event.preventDefault();
        suspendFromShortcut();
      }
      // F3 - Show suspended sales
      if (event.key === "F3" && suspendedSales.length > 0) {
        event.preventDefault();
        setShowSuspended(true);
      }
      // F4 - Clear cart (guarded: never wipe a basket by accident)
      if (event.key === "F4" && detailedLines.length > 0) {
        event.preventDefault();
        const confirmed = window.confirm(
          "Clear the current sale? The cart, customer, and tendered cash will be discarded.",
        );
        if (confirmed) {
          clearFromShortcut();
        }
      }
      // F9 - Complete sale (if valid)
      if (event.key === "F9" && !submitting && currentShiftId && detailedLines.length > 0) {
        event.preventDefault();
        checkoutFromShortcut();
      }
      // ? - Shortcut legend
      if (event.key === "?" || (event.shiftKey && event.key === "/")) {
        event.preventDefault();
        setShowShortcuts(true);
      }
    }

    window.addEventListener("keydown", handleShortcuts);
    return () => window.removeEventListener("keydown", handleShortcuts);
  }, [lines, suspendedSales, submitting, currentShiftId, detailedLines.length]);

  function getMedicineUnits(med: { unitId: string }) {
    const baseUnit = units.find((u) => u.id === med.unitId);
    if (!baseUnit) return [];
    const chain: Array<typeof units[number] & { cumulativeFactor: number }> = [];
    let current: typeof units[number] | undefined = baseUnit;
    let cumulativeFactor = 1;
    while (current) {
      chain.push({ ...current, cumulativeFactor });
      const childFactor = current.conversionFactor ?? 1;
      cumulativeFactor *= childFactor;
      current = current.parentUnitId ? units.find((u) => u.id === current!.parentUnitId) : undefined;
    }
    return chain;
  }
  /** Effective price for a cart line based on selected unit. */
  const effectiveLinePrice = (line: { medicine: (typeof medicines)[number]; unitConversion?: number }) => {
    const conversion = line.unitConversion ?? 1;
    return centsToMoney(Math.round(moneyToCents(multiplyMoney(line.medicine.sellingPrice, conversion))));
  };
  const lineGross = (line: (typeof detailedLines)[number]) =>
    multiplyMoney(effectiveLinePrice(line), line.quantity);
  const totalCents = detailedLines.reduce((sum, line) => sum + checkoutLineCents(
    moneyToCents(effectiveLinePrice(line)), line.quantity, line.discountPercent,
  ), 0);
  const total = centsToMoney(totalCents);
  const totalDiscount = centsToMoney(detailedLines.reduce(
    (sum, line) => sum + moneyToCents(lineGross(line)), 0,
  ) - totalCents);
  const itemCount = detailedLines.reduce((sum, line) => sum + line.quantity, 0);
  const requiresApproval = detailedLines.some((line) => line.medicine.prescriptionRequired);
  const paymentInput = { paymentMethod, mpesaMode, mpesaReference, cashTendered,
    creditAmount, customerId: customerId ?? undefined, payments };
  const tender = calculateCheckoutPayments(totalCents, paymentInput);
  const stk = paymentMethod === "MPESA" && mpesaMode === "STK";
  const usesCash = paymentMethod === "CASH" || payments.some((payment) => payment.method === "CASH");
  const validMpesaPhone = /^(?:\+?254|0)(?:7|1)\d{8}$/.test(
    mpesaPhone.replace(/[\s-]/g, ""),
  );
  const canCheckout = !submitting && !!currentShiftId && !!cashierId && !!branchId &&
    detailedLines.length > 0 && detailedLines.length === lines.length && tender.error === null &&
    tender.payments.every((payment) =>
      (payment.method !== "CASH" || registerConfig?.cashEnabled !== false) &&
      (payment.method !== "MPESA" || registerConfig?.mpesaEnabled !== false)) &&
    (!stk || (isOnline && paymentCapabilities?.mpesaStkConfigured && validMpesaPhone)) &&
    (!requiresApproval || (canApprovePrescription && !!prescriptionReferenceId.trim()));
  const cashier = cashierId && branchId ? { cashierId, branchId } : undefined;
  const ownQueue = cashier ? queuedSales.filter((sale) => belongsToCashier(sale.origin, cashier)) : [];
  const unassignedSales = queuedSales.filter((sale) => !sale.origin?.shiftId).length;
  const otherQueueCount = queuedSales.length - ownQueue.length - unassignedSales;
  const canSplit = !stk && totalCents > 1 && payments.length === 0 &&
    (paymentMethod === "CASH" ? registerConfig?.mpesaEnabled !== false : registerConfig?.cashEnabled !== false);

  function addSplitPayment() {
    const partialCash = /^\d{1,12}(\.\d{1,2})?$/.test(cashTendered) ? moneyToCents(cashTendered) : 0;
    const partialCredit = /^\d{1,12}(\.\d{1,2})?$/.test(creditAmount) ? moneyToCents(creditAmount) : 0;
    const primary = paymentMethod === "CASH" ? partialCash : paymentMethod === "CREDIT" ? partialCredit : 0;
    const secondary = primary > 0 && primary < totalCents ? totalCents - primary : Math.floor(totalCents / 2);
    addPayment(paymentMethod === "CASH" ? "MPESA" : "CASH", centsToMoney(secondary));
    if (paymentMethod === "CREDIT" && !partialCredit) setCreditAmount(centsToMoney(totalCents - secondary));
  }
  // The backend enforces the configured sale.max_discount_percent; the till
  // caps input at the common default so cashiers get instant feedback.
  const maxDiscountPercent = 20;

  function addMedicine(medicineId: string, availableStock?: number) {
    const medicine = medicines.find((item) => item.id === medicineId);
    const existing = lines.find((line) => line.medicineId === medicineId)?.quantity ?? 0;
    const stock = availableStock ?? stockForMedicine(batches, medicineId);
    if (existing < stock) {
      addItem(medicineId);
      notify(`${medicine?.brandName ?? "Product"} added to the cart.`, "success");
      return true;
    }
    notify(
      stock === 0
        ? `${medicine?.brandName ?? "Product"} is out of stock.`
        : `All available ${medicine?.brandName ?? "product"} units are already in the cart.`,
      stock === 0 ? "error" : "warn",
    );
    return false;
  }

  async function handleCameraBarcode(barcode: string) {
    // The scanner stays open in continuous mode; each read adds one unit.
    setSearching(true);
    setLookupError(null);
    try {
      const matches = await workspaceGateway.lookupPos(barcode);
      const exact = matches.find(
        (item) =>
          item.barcode === barcode ||
          item.sku.toLowerCase() === barcode.toLowerCase(),
      );
      if (exact) {
        addMedicine(exact.id, exact.stockAvailable);
      } else {
        notify(`No product found for barcode ${barcode}.`, "error");
      }
    } catch (error) {
      setLookupError(getWorkspaceErrorMessage(error, "Product lookup failed."));
    } finally {
      setSearching(false);
    }
  }

  function suspendSale() {
    if (lines.length === 0) return;
    const suspended = {
      id: uuid(),
      lines: [...lines],
      customerId,
      timestamp: Date.now(),
    };
    persistSuspended([...suspendedSales, suspended]);
    clear();
    notify("Sale suspended. Resume from the suspended sales list.", "warn");
  }

  function resumeSale(suspendedId: string) {
    const suspended = suspendedSales.find((s) => s.id === suspendedId);
    if (!suspended) return;
    clear();
    suspended.lines.forEach((line) => {
      addItem(line.medicineId, line.sellingUnitId, line.unitConversion, line.unitPrice);
      if (line.quantity > 1) {
        setQuantity(line.medicineId, line.quantity);
      }
      if (line.discountPercent) {
        setLineDiscount(line.medicineId, line.discountPercent);
      }
    });
    if (suspended.customerId) {
      setCustomerId(suspended.customerId);
    }
    persistSuspended(suspendedSales.filter((s) => s.id !== suspendedId));
    setShowSuspended(false);
    notify("Sale resumed.", "success");
  }

  async function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    const submitKey = registerConfig?.barcodeSubmitKey === "TAB" ? "Tab" : "Enter";
    if (event.key !== submitKey) return;
    const searchValue = query.trim();
    if (!searchValue) return;
    event.preventDefault();
    setSearching(true);
    setLookupError(null);
    let matches: PosLookupItem[];
    try {
      matches = await workspaceGateway.lookupPos(searchValue);
    } catch (error) {
      setLookupError(
        getWorkspaceErrorMessage(error, "Product search could not be completed."),
      );
      setSearching(false);
      return;
    }
    setSearching(false);
    const exact = matches.find(
      (item) =>
        item.barcode === searchValue ||
        item.sku.toLowerCase() === searchValue.toLowerCase(),
    );
    if (exact) {
      addMedicine(exact.id, exact.stockAvailable);
      setQuery("");
    } else {
      notify("No exact SKU or barcode was found.", "error");
    }
  }

  useEffect(() => {
    if (registerConfig?.scannerMode !== "LOCAL_CONNECTOR") return;
    let active = true;
    let timer: number | null = null;
    let polling = false;

    async function poll(connectorUrl: string) {
      if (!active || polling) return;
      polling = true;
      try {
        const { barcode } = await getLastConnectorBarcode(connectorUrl);
        if (!active || !barcode) return;
        const matches = await workspaceGateway.lookupPos(barcode);
        const exact = matches.find(
          (item) =>
            item.barcode === barcode ||
            item.sku.toLowerCase() === barcode.toLowerCase(),
        );
        if (!exact) {
          notify(`No exact product was found for ${barcode}.`, "error");
          return;
        }
        const medicine = medicines.find((item) => item.id === exact.id);
        const existing = lines.find((line) => line.medicineId === exact.id)?.quantity ?? 0;
        if (existing >= exact.stockAvailable) {
          notify(`${medicine?.brandName ?? "Product"} has no more sellable stock.`, "warn");
          return;
        }
        addItem(exact.id);
        notify(`${medicine?.brandName ?? "Product"} added to the cart.`, "success");
      } catch {
        // The health bar reports connector failures without interrupting checkout.
      } finally {
        polling = false;
        if (active) timer = window.setTimeout(() => void poll(connectorUrl), 750);
      }
    }

    void terminalGateway.getHardwareConfig()
      .then((bridge) => poll(bridge.connectorUrl))
      .catch(() => undefined);
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [addItem, lines, medicines, registerConfig?.scannerMode]);

  async function handleCheckout() {
    if (!canCheckout || !currentShiftId || !cashierId || !branchId || tender.error !== null || checkoutInFlight.current) return;
    checkoutInFlight.current = true;
    setCheckoutError(null);
    setSubmitting(true);
    try {
      const input: CheckoutInput & { origin: NonNullable<CheckoutInput["origin"]> } = {
        ...paymentInput,
        idempotencyKey: prepareCheckoutKey(),
        origin: { cashierId, branchId, shiftId: currentShiftId },
        items: detailedLines.map((line) => ({
          lineId: line.lineId,
          medicineId: line.medicineId,
          quantity: line.quantity,
          discountPercent: line.discountPercent ?? 0,
          sellingUnitId: line.sellingUnitId || line.medicine.unitId || undefined,
          unitConversion: line.unitConversion ?? 1,
          expectedUnitPrice: effectiveLinePrice(line),
        })),
        mpesaPhone,
        pharmacistApproved: canApprovePrescription,
        cashTendered: tender.cashTendered ?? undefined,
        prescriptionReferenceId: requiresApproval ? prescriptionReferenceId.trim() : undefined,
      };
      if (!navigator.onLine) {
        if (stk) throw new WorkspaceError("OFFLINE_STK_UNAVAILABLE", "STK Push needs a connection.");
        await queueOfflineSale(input);
        setQueuedSales(readOfflineSales());
        void recordOperationalEvent({
          eventType: "OFFLINE_QUEUE",
          status: "PENDING",
          reasonCode: "SALE_QUEUED",
          source: "pos-offline-queue",
          idempotencyKey: input.idempotencyKey,
          details: `Original shift: ${input.origin.shiftId}`,
        });
        clear();
        setSubmitting(false);
        return;
      }
      const saleId = await workspaceGateway.completeSale(input);
      if (
        tender.cashCents > 0 &&
        registerConfig?.openDrawerOnCashSale
      ) {
        void terminalGateway.getHardwareConfig().then((bridge) =>
          fetch(`${bridge.connectorUrl}/cash-drawer/open`, { method: "POST" }),
        ).catch(() => undefined);
      }
      clear();
      router.push(`/sales/${saleId}?completed=1${registerConfig?.autoPrintReceipt ? "&autoprint=1" : ""}`);
    } catch (error) {
      if (
        error instanceof WorkspaceError &&
        (error.code.startsWith("MPESA_FINAL_") ||
          error.code === "MPESA_FAILED" ||
          error.code === "MPESA_CANCELLED")
      ) {
        resetCheckoutKey();
      }
      setCheckoutError(
        getWorkspaceErrorMessage(error, "Checkout could not be completed."),
      );
      setSubmitting(false);
    } finally {
      checkoutInFlight.current = false;
    }
  }

  return (
    <div className="grid min-h-[calc(100vh-6.25rem)] content-start xl:grid-cols-[minmax(0,1fr)_430px]">
      {(!isOnline || queuedSales.length > 0) && (
        <div className="col-span-full flex flex-wrap items-center gap-x-4 gap-y-2 bg-[var(--warning-soft)] px-4 py-2.5 text-sm text-[var(--warning)]" role="status">
          {!isOnline && <span>Offline. Sales will be queued for this shift.</span>}
          {ownQueue.length > 0 && (
            <button type="button" className="font-semibold underline" onClick={() => setShowQueuedSales((shown) => !shown)} aria-expanded={showQueuedSales}>
              {ownQueue.length} queued {ownQueue.length === 1 ? "sale" : "sales"}
            </button>
          )}
          {unassignedSales > 0 && <span>{unassignedSales} older queued sales have no shift information. Send them for manual reconciliation.</span>}
          {otherQueueCount > 0 && <span>{otherQueueCount} queued sales belong to another cashier or branch.</span>}
          {isOnline && ownQueue.length > 0 && (
            <button type="button" disabled={replayingSales} className="font-semibold underline disabled:opacity-50" onClick={() => void syncQueuedSales()}>
              {replayingSales ? "Syncing..." : "Retry sync"}
            </button>
          )}
          {showQueuedSales && ownQueue.length > 0 && (
            <ul className="w-full space-y-2">
              {ownQueue.map((sale) => (
                <li key={sale.idempotencyKey} className="break-words">
                  {sale.queuedAt && <time dateTime={sale.queuedAt}>{new Date(sale.queuedAt).toLocaleString("en-KE")}</time>}
                  {" · "}Shift {sale.origin?.shiftId} · Sale {sale.idempotencyKey}
                  {" · "}{sale.replayError || "Waiting to sync"}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Shift summary bar */}
      <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--border)] bg-[var(--surface-muted)] px-4 py-2 text-xs">
        {currentShift ? (
          <>
            <span className="font-semibold text-[var(--text-muted)]">Shift:</span>
            <span className="font-medium">{currentShift.openedBy}</span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>Sales: <span className="font-semibold">{shiftSales.length}</span></span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>Items: <span className="font-semibold">{shiftItemCount}</span></span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>Total: <span className="font-semibold text-[var(--brand-strong)]">{formatKes(centsToMoney(shiftTotal))}</span></span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>Cash: <span className="font-semibold">{formatKes(currentShift.cashSales)}</span></span>
            <span className="text-[var(--text-muted)]">|</span>
            <span>M-Pesa: <span className="font-semibold">{formatKes(currentShift.mpesaSales)}</span></span>
          </>
        ) : (
          <span className="font-medium text-[var(--warning)]">No open shift — checkout locked.</span>
        )}
        {suspendedSales.length > 0 && (
          <button
            type="button"
            onClick={() => setShowSuspended(true)}
            className="rounded bg-[var(--warning-soft)] px-2 py-1 font-semibold text-[var(--warning)] hover:underline"
          >
            {suspendedSales.length} suspended
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {currentShift && (
            <Link
              href="/shifts/current"
              className="text-[var(--brand)] hover:underline"
            >
              Shift details
            </Link>
          )}
          <button
            type="button"
            onClick={() => setShowShortcuts(true)}
            title="Keyboard shortcuts"
            aria-label="Keyboard shortcuts"
            className="rounded border border-[var(--border)] bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
          >
            ?
          </button>
        </div>
      </div>
      {/* Suspended sales modal */}
      <Modal
        open={showSuspended}
        onClose={() => setShowSuspended(false)}
        title="Suspended sales"
        description="Resume a parked basket to continue serving that customer."
      >
        {suspendedSales.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">No suspended sales.</p>
        ) : (
          <div className="space-y-2">
            {suspendedSales.map((s) => (
              <div key={s.id} className="flex items-center justify-between rounded-md border border-[var(--border)] p-3">
                <div>
                  <p className="text-sm font-semibold">{s.lines.length} item(s)</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    Suspended at {new Date(s.timestamp).toLocaleTimeString()}
                  </p>
                </div>
                <PrimaryButton onClick={() => resumeSale(s.id)}>
                  Resume
                </PrimaryButton>
              </div>
            ))}
          </div>
        )}
      </Modal>
      {/* Keyboard shortcut legend */}
      <Modal
        open={showShortcuts}
        onClose={() => setShowShortcuts(false)}
        title="Keyboard shortcuts"
        description="Press ? anywhere on the till to see this list."
      >
        <ul className="space-y-2 text-sm">
          {[
            ["/ or F1", "Focus product search"],
            ["F2", "Suspend current sale"],
            ["F3", "Show suspended sales"],
            ["F4", "Clear the sale (asks first)"],
            ["F9", "Complete the sale"],
            ["?", "This shortcut list"],
          ].map(([key, action]) => (
            <li key={key} className="flex items-center justify-between gap-4">
              <kbd className="rounded border border-[var(--border-strong)] bg-[var(--surface-muted)] px-2 py-0.5 font-mono text-xs font-semibold">
                {key}
              </kbd>
              <span className="text-[var(--text-muted)]">{action}</span>
            </li>
          ))}
        </ul>
      </Modal>
      <div className="sticky top-[6.25rem] z-20 col-span-full grid grid-cols-2 gap-1 border-b border-[var(--border)] bg-white p-2 xl:hidden">
        <button
          type="button"
          onClick={() => setMobileView("products")}
          className={cn(
            "h-10 rounded-md text-sm font-semibold",
            mobileView === "products"
              ? "bg-[var(--brand-soft)] text-[var(--brand-strong)]"
              : "text-[var(--text-muted)]",
          )}
        >
          Products
        </button>
        <button
          type="button"
          onClick={() => setMobileView("cart")}
          className={cn(
            "h-10 rounded-md text-sm font-semibold",
            mobileView === "cart"
              ? "bg-[var(--brand-soft)] text-[var(--brand-strong)]"
              : "text-[var(--text-muted)]",
          )}
        >
          Cart ({itemCount})
        </button>
      </div>
      <section className={cn("min-w-0 border-r border-[var(--border)] p-4 sm:p-5 xl:block", mobileView !== "products" && "hidden")}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search or scan a product</span>
              <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={18} />
              <Input ref={searchInputRef} autoFocus className="h-12 pl-10 pr-12 text-base" placeholder="Search medicine, SKU, or scan barcode" value={query} onChange={(event) => { const value = event.target.value; setQuery(value); setScanStatus(""); if (!value.trim()) { setLookupResults([]); setLookupError(null); setSearching(false); } }} onKeyDown={(event) => void handleSearchKeyDown(event)} />
              <button type="button" aria-label="Scan barcode with camera" title="Scan barcode" onClick={() => setShowScanner(true)} className="absolute right-2 top-1/2 -translate-y-1/2 flex size-9 items-center justify-center rounded-md text-[var(--brand)] hover:bg-[var(--brand-soft)]">
                <ScanLine aria-hidden="true" size={20} />
              </button>
            </label>
          </div>
          <div className="no-scrollbar flex max-w-full gap-1 overflow-x-auto" role="tablist" aria-label="Product categories">
            <button type="button" onClick={() => setCategoryId("ALL")} className={cn("h-10 shrink-0 rounded-md px-3 text-sm font-medium", categoryId === "ALL" ? "bg-[var(--brand)] text-white" : "bg-white text-[var(--text-muted)] hover:bg-[var(--surface-muted)]")}>All</button>
            {categories.map((category) => <button type="button" key={category.id} onClick={() => setCategoryId(category.id)} className={cn("h-10 shrink-0 rounded-md px-3 text-sm font-medium", categoryId === category.id ? "bg-[var(--brand)] text-white" : "bg-white text-[var(--text-muted)] hover:bg-[var(--surface-muted)]")}>{category.name}</button>)}
          </div>
          {scanStatus ? (
            <div
              role="status"
              aria-live="polite"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium",
                scanTone === "success" && "bg-[var(--success-soft)] text-[var(--success)]",
                scanTone === "error" && "bg-[var(--danger-soft)] text-[var(--danger)]",
                scanTone === "warn" && "bg-[var(--warning-soft)] text-[var(--warning)]",
                scanTone === "info" && "bg-[var(--brand-soft)] text-[var(--brand-strong)]",
              )}
            >
              {scanStatus}
            </div>
          ) : (
            <p className="sr-only" role="status" aria-live="polite" />
          )}
        </div>
        <FormError message={query.trim() ? lookupError : null} />

        {/* Quick items panel */}
        {quickItems.length > 0 && !query.trim() && (
          <div className="mt-3">
            <h3 className="mb-2 text-xs font-semibold text-[var(--text-muted)]">Quick Items</h3>
            <div className="no-scrollbar flex gap-2 overflow-x-auto pb-2">
              {quickItems.map((medicine) => {
                const stock = stockForMedicine(batches, medicine.id);
                const inCart = lines.find((line) => line.medicineId === medicine.id)?.quantity ?? 0;
                return (
                  <button
                    type="button"
                    key={medicine.id}
                    disabled={stock === 0 || inCart >= stock}
                    onClick={() => addMedicine(medicine.id, stock)}
                    className="flex h-20 w-24 shrink-0 flex-col items-center justify-center rounded-md border border-[var(--border)] bg-white p-2 text-center transition hover:border-[var(--brand)] hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    <span className="line-clamp-2 text-xs font-semibold">{medicine.brandName}</span>
                    <span className="mt-1 text-[10px] text-[var(--brand-strong)]">{formatKes(medicine.sellingPrice)}</span>
                    <span className={cn("text-[10px]", stock <= medicine.reorderLevel ? "text-[var(--danger)]" : "text-[var(--text-muted)]")}>{stock} left</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-5 flex items-center justify-between"><h1 className="text-lg font-semibold">Products</h1><span className="text-xs text-[var(--text-muted)]">{query.trim() && searching ? "Searching..." : `${products.length} results`}</span></div>
        {products.length ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {products.map(({ medicine, stock }) => {
              const inCart = lines.find((line) => line.medicineId === medicine.id)?.quantity ?? 0;
              return (
                <button type="button" disabled={stock === 0 || inCart >= stock} onClick={() => addMedicine(medicine.id, stock)} key={medicine.id} className="flex min-h-48 flex-col rounded-md border border-[var(--border)] bg-white p-3 text-left transition hover:border-[var(--brand)] hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-55">
                  <div className="flex w-full items-start justify-between gap-2"><span className="text-xs font-medium text-[var(--text-muted)]">{medicine.sku}</span>{medicine.prescriptionRequired ? <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-xs font-semibold text-[var(--accent)]">Rx</span> : null}</div>
                  <Image src={medicineImage(medicine)} alt="" width={160} height={96} className="mx-auto my-2 h-16 w-full object-contain" />
                  <span className="mt-2 line-clamp-2 text-sm font-semibold">{medicine.brandName}</span>
                  <span className="mt-0.5 line-clamp-1 text-xs text-[var(--text-muted)]">{medicine.genericName}</span>
                   <div className="mt-auto flex w-full items-end justify-between gap-2 pt-3"><span className="font-semibold text-[var(--brand-strong)]">{formatKes(medicine.sellingPrice)}</span><span className={cn("text-xs", stock <= medicine.reorderLevel ? "text-[var(--danger)]" : "text-[var(--text-muted)]")}>{stock} left</span></div>
                   {(() => { const base = getMedicineUnits(medicine)[0]; return base ? <span className="text-[10px] text-[var(--text-muted)]">per {base.name}</span> : null; })()}
                </button>
              );
            })}
          </div>
        ) : <div className="mt-16 flex flex-col items-center text-center"><PackageSearch aria-hidden="true" className="text-[var(--text-subtle)]" size={32} /><p className="mt-3 text-sm font-semibold">No products found</p><p className="mt-1 text-xs text-[var(--text-muted)]">Adjust the search or category.</p></div>}
      </section>

      <aside className={cn("min-h-[620px] flex-col bg-white xl:sticky xl:top-[6.25rem] xl:flex xl:min-h-0 xl:h-[calc(100vh-6.25rem)] xl:overflow-y-auto", mobileView === "cart" ? "flex" : "hidden")}>
        <div className="border-b border-[var(--border)] px-4 py-4 sm:px-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Current sale</h2>
            <div className="flex items-center gap-3">
              {lines.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={suspendSale}
                    className="text-xs font-medium text-[var(--warning)] hover:underline"
                  >
                    Suspend
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm("Clear the current sale? The cart, customer, and tendered cash will be discarded.")) {
                        clear();
                        notify("Sale cleared.", "warn");
                      }
                    }}
                    className="text-xs font-medium text-[var(--danger)] hover:underline"
                  >
                    Clear
                  </button>
                </>
              )}
              <span className="text-xs text-[var(--text-muted)]">{itemCount} {itemCount === 1 ? "item" : "items"}</span>
            </div>
          </div>
        </div>
        <div className="min-h-48 flex-1 overflow-y-auto xl:shrink-0">
          {detailedLines.length ? (
            <div className="divide-y divide-[var(--border)]">
              {detailedLines.map(({ medicine, quantity, stock, discountPercent, lineId, sellingUnitId, unitConversion }) => {
                const availUnits = getMedicineUnits(medicine);
                const currentUnit = availUnits.find((u) => u.id === sellingUnitId) ?? availUnits[0];
                const conv = unitConversion ?? 1;
                const effPrice = effectiveLinePrice({ medicine, unitConversion: conv });
                const displayName = conv > 1 ? `${medicine.brandName} (${currentUnit?.name ?? "ea"})` : medicine.brandName;
                return (
                  <div className="p-4" key={lineId}>
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{displayName}</p>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">{formatKes(effPrice)} each · {stock} available</p>
                      </div>
                      <p className="shrink-0 text-sm font-semibold">{formatKes(centsToMoney(checkoutLineCents(moneyToCents(effPrice), quantity, discountPercent)))}</p>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      {availUnits.length > 1 ? (
                        <select
                          aria-label={`Selling unit for ${medicine.brandName}`}
                          className="h-9 rounded-md border border-[var(--border-strong)] px-2 text-xs font-medium"
                          value={sellingUnitId ?? medicine.unitId}
                          onChange={(e) => {
                            const unit = availUnits.find((u) => u.id === e.target.value);
                            if (unit) setLineUnit(medicine.id, unit.id, unit.cumulativeFactor, multiplyMoney(medicine.sellingPrice, unit.cumulativeFactor));
                          }}
                        >
                          {availUnits.map((u) => (
                            <option key={u.id} value={u.id}>{u.name}{u.cumulativeFactor > 1 ? ` (${u.cumulativeFactor}x)` : ""}</option>
                          ))}
                        </select>
                      ) : null}
                      <div className="flex h-11 items-center rounded-md border border-[var(--border-strong)]">
                        <button
                          type="button"
                          title="Decrease quantity"
                          aria-label={`Decrease ${medicine.brandName} quantity`}
                          onClick={() => {
                            if (quantity > 1 || window.confirm(`Remove ${medicine.brandName} from the sale?`)) {
                              setQuantity(medicine.id, quantity - 1);
                            }
                          }}
                          className="flex size-11 items-center justify-center hover:bg-[var(--surface-muted)]"
                        >
                          <Minus aria-hidden="true" size={16} />
                        </button>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={stock}
                          aria-label={`Quantity for ${medicine.brandName}`}
                          value={quantity}
                          onChange={(event) => {
                            const next = Math.floor(Number(event.target.value) || 0);
                            setQuantity(medicine.id, Math.max(1, Math.min(stock, next)));
                          }}
                          className="w-12 border-0 bg-transparent p-0 text-center text-sm font-semibold outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                        <button type="button" title="Increase quantity" aria-label={`Increase ${medicine.brandName} quantity`} disabled={quantity >= stock} onClick={() => setQuantity(medicine.id, Math.min(stock, quantity + 1))} className="flex size-11 items-center justify-center hover:bg-[var(--surface-muted)] disabled:opacity-40"><Plus aria-hidden="true" size={16} /></button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-xs text-[var(--text-muted)]" title={`Line discount % (max ${maxDiscountPercent})`}>
                        Disc %
                        <input
                          inputMode="numeric"
                          aria-label={`Discount percent for ${medicine.brandName}`}
                          className="h-10 w-14 rounded-md border border-[var(--border-strong)] px-2 text-right text-sm"
                          value={discountPercent ?? 0}
                          onChange={(event) => {
                            const value = Math.max(0, Math.min(maxDiscountPercent, Number(event.target.value) || 0));
                            setLineDiscount(medicine.id, value);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        title="Remove item"
                        aria-label={`Remove ${medicine.brandName}`}
                        onClick={() => {
                          if (quantity > 1 || window.confirm(`Remove ${medicine.brandName} from the sale?`)) {
                            removeItem(medicine.id);
                          }
                        }}
                        className="flex size-10 items-center justify-center rounded-md text-[var(--danger)] hover:bg-[var(--danger-soft)]"
                      >
                        <Trash2 aria-hidden="true" size={17} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex h-full min-h-56 flex-col items-center justify-center px-5 text-center">
              <PackageSearch aria-hidden="true" className="text-[var(--text-subtle)]" size={30} />
              <p className="mt-3 text-sm font-semibold">Cart is empty</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">Select a product to begin the sale.</p>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-[var(--border)] p-4 sm:p-5">
          {assignedTerminalName ? (
            <div className="mb-4 rounded-md border border-[var(--success)]/30 bg-[var(--success-soft)] p-3 text-sm text-[var(--success)]">
              This device is now assigned to <strong>{assignedTerminalName}</strong>.
            </div>
          ) : null}
          {!getLocalTerminalId() && !assignedTerminalName ? (
            <form
              className="mb-4 rounded-md border border-[var(--border)] bg-white p-3"
              onSubmit={(event) => {
                event.preventDefault();
                void activateRegister();
              }}
            >
              <p className="text-sm font-semibold">Activate this register</p>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Enter the one-time pairing code from the terminals page.
              </p>
              <div className="mt-2 flex gap-2">
                <Input
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="e.g. 481902"
                  value={pairCode}
                  onChange={(event) => setPairCode(event.target.value)}
                />
                <PrimaryButton type="submit" disabled={pairing || pairCode.trim().length === 0}>
                  {pairing ? "Activating..." : "Activate"}
                </PrimaryButton>
              </div>
              {pairError ? (
                <p className="mt-2 text-xs text-[var(--danger)]">{pairError}</p>
              ) : null}
            </form>
          ) : null}
          {!currentShiftId ? <div className="mb-4 rounded-md border border-[var(--border)] bg-[var(--warning-soft)] p-3 text-sm text-[var(--warning)]">Checkout is locked. <Link href="/shifts/current" className="font-semibold underline">Open a shift</Link> to continue.</div> : null}
          {/* Cash drawer quick actions */}
          {currentShiftId && canCloseShift && (
            <div className="mb-4 flex gap-2">
              <Link
                href="/shifts/current"
                className="flex h-9 items-center gap-1.5 rounded-md border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <Banknote aria-hidden="true" size={14} />
                Cash In/Out
              </Link>
              <Link
                href="/shifts/current"
                className="flex h-9 items-center gap-1.5 rounded-md border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-muted)]"
              >
                <PackageSearch aria-hidden="true" size={14} />
                Drawer Balance
              </Link>
            </div>
          )}
          <label className="mb-3 block">
            <span className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold">
              <UserRound aria-hidden="true" size={15} /> Customer
            </span>
            <Select
              value={customerId ?? ""}
              onChange={(event) => setCustomerId(event.target.value || null)}
            >
              <option value="">Walk-in customer</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {[customer.firstName, customer.lastName].filter(Boolean).join(" ")}
                  {customer.phoneNumber ? ` - ${customer.phoneNumber}` : ""}
                </option>
              ))}
            </Select>
          </label>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Payment method">
            <button type="button" role="radio" aria-checked={paymentMethod === "CASH"} disabled={registerConfig?.cashEnabled === false} onClick={() => setPaymentMethod("CASH")} className={cn("flex h-11 items-center justify-center gap-2 rounded-md border text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40", paymentMethod === "CASH" ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-strong)]" : "border-[var(--border-strong)] text-[var(--text-muted)]")}><Banknote aria-hidden="true" size={17} /> Cash</button>
            <button type="button" role="radio" aria-checked={paymentMethod === "MPESA"} disabled={registerConfig?.mpesaEnabled === false} onClick={() => setPaymentMethod("MPESA")} className={cn("flex h-11 items-center justify-center gap-2 rounded-md border text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40", paymentMethod === "MPESA" ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-strong)]" : "border-[var(--border-strong)] text-[var(--text-muted)]")}><Smartphone aria-hidden="true" size={17} /> M-Pesa</button>
            <button type="button" role="radio" aria-checked={paymentMethod === "CREDIT"} disabled={!customerId} onClick={() => setPaymentMethod("CREDIT")} title={!customerId ? "Select a customer first" : undefined} className={cn("flex h-11 items-center justify-center gap-2 rounded-md border text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40", paymentMethod === "CREDIT" ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--brand-strong)]" : "border-[var(--border-strong)] text-[var(--text-muted)]")}><CreditCard aria-hidden="true" size={17} /> Credit</button>
          </div>
          {paymentMethod === "MPESA" ? (
            <div className="mt-3 space-y-3">
              <div className="grid grid-cols-2 gap-1 rounded-md bg-[var(--surface-muted)] p-1" role="radiogroup" aria-label="M-Pesa payment mode">
                <button
                  type="button"
                  role="radio"
                  aria-checked={mpesaMode === "STK"}
                  disabled={!paymentCapabilities?.mpesaStkConfigured || payments.length > 0}
                  title={paymentCapabilities?.mpesaStkConfigured ? undefined : "Configure Daraja credentials to enable STK Push"}
                  onClick={() => setMpesaMode("STK")}
                  className={cn(
                    "h-9 rounded text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-45",
                    mpesaMode === "STK"
                      ? "bg-white text-[var(--brand-strong)] shadow-sm"
                      : "text-[var(--text-muted)]",
                  )}
                >
                  STK Push
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={mpesaMode === "MANUAL"}
                  onClick={() => setMpesaMode("MANUAL")}
                  className={cn(
                    "h-9 rounded text-xs font-semibold",
                    mpesaMode === "MANUAL"
                      ? "bg-white text-[var(--brand-strong)] shadow-sm"
                      : "text-[var(--text-muted)]",
                  )}
                >
                  Manual code
                </button>
              </div>
              {mpesaMode === "STK" && paymentCapabilities?.mpesaStkConfigured ? (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold">M-Pesa phone number</span>
                  <Input inputMode="tel" autoComplete="tel" placeholder="0712 345 678" value={mpesaPhone} onChange={(event) => setMpesaPhone(event.target.value)} />
                  {mpesaPhone && !validMpesaPhone ? <span className="mt-1.5 block text-xs text-[var(--danger)]">Enter a valid Kenyan mobile number.</span> : null}
                </label>
              ) : (
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold">Confirmed M-Pesa reference</span>
                  <Input autoCapitalize="characters" placeholder="e.g. SGA12ABC34" value={mpesaReference} onChange={(event) => setMpesaReference(event.target.value.toUpperCase())} />
                </label>
              )}
            </div>
          ) : null}
          {usesCash && (
            <label className="mt-3 block">
              <span className="mb-1.5 block text-xs font-semibold">Cash tendered</span>
              <Input inputMode="decimal" placeholder={centsToMoney(tender.cashCents ?? totalCents)} value={cashTendered} onChange={(event) => setCashTendered(event.target.value.replace(/[^\d.]/g, ""))} />
              {tender.error === null && cashTendered && (
                <span className="mt-1.5 block text-xs text-[var(--text-muted)]">Change due: {formatKes(tender.changeDue)}</span>
              )}
            </label>
          )}
          {paymentMethod === "CREDIT" && (
            <label className="mt-3 block">
              <span className="mb-1.5 block text-xs font-semibold">Amount on credit</span>
              <Input inputMode="decimal" placeholder={total} value={creditAmount} onChange={(event) => setCreditAmount(event.target.value.replace(/[^\d.]/g, ""))} />
            </label>
          )}
          {/* Split payment section */}
          {payments.length > 0 ? (
            <div className="mt-3 space-y-2">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Additional payments</p>
              {payments.map((entry) => (
                <div key={entry.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-sm">
                  <label>
                    <span className="mb-1 block text-xs font-semibold">{entry.method === "CASH" ? "Cash amount" : entry.method === "CREDIT" ? "Credit amount" : "M-Pesa amount"}</span>
                    <Input inputMode="decimal" value={entry.amount} onChange={(event) => updatePayment(entry.id, { amount: event.target.value.replace(/[^\d.]/g, "") })} />
                  </label>
                  <button type="button" onClick={() => removePayment(entry.id)} className="self-center text-xs text-[var(--danger)] hover:underline">Remove</button>
                  {entry.method === "MPESA" && (
                    <label className="col-span-full">
                      <span className="mb-1 block text-xs font-semibold">Split M-Pesa reference</span>
                      <Input autoCapitalize="characters" maxLength={100} value={entry.reference ?? ""} onChange={(event) => updatePayment(entry.id, { reference: event.target.value.toUpperCase() })} />
                    </label>
                  )}
                </div>
              ))}
            </div>
          ) : null}
          {canSplit && <button type="button" onClick={addSplitPayment} className="mt-2 text-xs text-[var(--brand)] hover:underline">+ Split payment</button>}
          {payments.length > 0 && tender.error === null && (
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              {tender.payments.map((payment) =>
                `${payment.method === "MPESA" ? "M-Pesa" : payment.method === "CASH" ? "Cash" : "Credit"} ${formatKes(payment.amount)}`,
              ).join(" + ")}
            </p>
          )}
          {requiresApproval && canApprovePrescription ? <label className="mt-3 block rounded-md bg-[var(--accent-soft)] p-3 text-sm"><span className="mb-1.5 flex items-center gap-1.5 font-semibold"><ShieldCheck aria-hidden="true" size={16} /> Prescription</span><Select value={prescriptionReferenceId} onChange={(event) => setPrescriptionReferenceId(event.target.value)}><option value="">Select an active prescription</option>{prescriptionReferenceId && !prescriptions.some((item) => item.id === prescriptionReferenceId) ? <option value={prescriptionReferenceId}>Selected prescription</option> : null}{prescriptions.map((prescription) => <option key={prescription.id} value={prescription.id}>{prescription.prescriptionNumber} - {prescription.customerName}</option>)}</Select></label> : null}
          {requiresApproval && !canApprovePrescription ? <div className="mt-3 flex items-start gap-2.5 rounded-md bg-[var(--warning-soft)] p-3 text-sm text-[var(--warning)]"><ShieldCheck aria-hidden="true" className="mt-0.5 shrink-0" size={16} /><span><span className="block font-semibold">Pharmacist approval required</span><span className="mt-0.5 block text-xs">A staff member with prescription approval permission must complete this sale.</span></span></div> : null}
          {drugInteractions.length > 0 ? (
            <div className="mb-3 mt-3 space-y-2">
              {drugInteractions.map((di) => {
                const styles = SEVERITY_STYLES[di.severity];
                return (
                  <div key={di.id} className={`flex items-start gap-2 rounded-md border p-2.5 text-xs ${styles.bg} ${styles.text} ${styles.border}`}>
                    <AlertTriangle aria-hidden="true" className="mt-0.5 shrink-0" size={15} />
                    <span>
                      <span className="font-semibold">{di.medicine1Name}</span> + <span className="font-semibold">{di.medicine2Name}</span>: {di.severity.toLowerCase()}
                      {di.description ? ` — ${di.description}` : ""}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
          {moneyToCents(totalDiscount) > 0 ? (
            <div className="mb-2 flex items-center justify-between text-xs text-[var(--success)]">
              <span>Discount applied</span>
              <span>-{formatKes(totalDiscount)}</span>
            </div>
          ) : null}
          {/* Sticky total + CTA so checkout is always reachable, especially on mobile */}
          <div className="sticky bottom-0 z-10 -mx-4 mt-3 bg-white px-4 pb-4 pt-3 sm:-mx-5 sm:px-5 sm:pb-5 xl:mx-0 xl:px-0 xl:pb-0">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-sm text-[var(--text-muted)]">Total due</span>
              <span className="text-2xl font-semibold">{formatKes(total)}</span>
            </div>
            <FormError message={checkoutError ?? (detailedLines.length > 0 ? tender.error : null)} />
            <PrimaryButton type="button" onClick={() => void handleCheckout()} disabled={!canCheckout} className="h-12 w-full text-base">
              {submitting ? (stk ? "Waiting for M-Pesa..." : "Completing sale...")
                : stk ? `Send STK Push - ${formatKes(total)}`
                : isOnline ? `Complete sale - ${formatKes(total)}` : `Queue sale - ${formatKes(total)}`}
            </PrimaryButton>
          </div>
        </div>
      </aside>

      {showScanner ? (
        <BarcodeScanner
          onDetected={(barcode) => void handleCameraBarcode(barcode)}
          onClose={() => setShowScanner(false)}
        />
      ) : null}
    </div>
  );
}
