import type { CheckoutInput, CheckoutOrigin } from "@/features/workspace/types";

export const OFFLINE_SALES_KEY = "pharmacy-pos:offline-queue";

type QueuedSale = CheckoutInput & { queuedAt?: string; replayError?: string };
type CashierContext = Pick<CheckoutOrigin, "cashierId" | "branchId">;

export function readOfflineSales(): QueuedSale[] {
  try {
    const rows: unknown = JSON.parse(localStorage.getItem(OFFLINE_SALES_KEY) ?? "[]");
    return Array.isArray(rows)
      ? rows.filter((row) => row && typeof row.idempotencyKey === "string")
      : [];
  } catch {
    return [];
  }
}

function saveOfflineSales(sales: QueuedSale[]) {
  if (sales.length) localStorage.setItem(OFFLINE_SALES_KEY, JSON.stringify(sales));
  else localStorage.removeItem(OFFLINE_SALES_KEY);
}

function updateOfflineSales(update: (sales: QueuedSale[]) => QueuedSale[]) {
  const write = () => saveOfflineSales(update(readOfflineSales()));
  if (navigator.locks) return navigator.locks.request(OFFLINE_SALES_KEY + ":write", write);
  write();
}

export async function queueOfflineSale(input: CheckoutInput & { origin: CheckoutOrigin }) {
  await updateOfflineSales((sales) => sales.some((sale) => sale.idempotencyKey === input.idempotencyKey)
    ? sales
    : [...sales, { ...input, queuedAt: new Date().toISOString() }]);
}

export function belongsToCashier(origin: CheckoutOrigin | undefined, cashier: CashierContext) {
  return !!origin?.shiftId && origin.cashierId === cashier.cashierId &&
    origin.branchId === cashier.branchId;
}

let replaying = false;

export async function replayOfflineSales(
  getCashier: () => CashierContext | undefined,
  submit: (sale: CheckoutInput) => Promise<unknown>,
  errorMessage: (error: unknown) => string,
) {
  async function replay() {
    if (replaying) return;
    replaying = true;
    try {
      for (const sale of readOfflineSales()) {
        const cashier = getCashier();
        if (!cashier || !belongsToCashier(sale.origin, cashier)) continue;
        try {
          await submit(sale);
          await updateOfflineSales((sales) => sales.filter((row) => row.idempotencyKey !== sale.idempotencyKey));
        } catch (error) {
          // Keep the original shift and payload available for reconciliation or retry.
          await updateOfflineSales((sales) => sales.map((row) =>
            row.idempotencyKey === sale.idempotencyKey
              ? { ...row, replayError: errorMessage(error) }
              : row,
          ));
        }
      }
    } finally {
      replaying = false;
    }
  }

  if (navigator.locks) await navigator.locks.request(OFFLINE_SALES_KEY, replay);
  else await replay();
}
