import { useEffect, useState } from "react";
import { useCartStore } from "@/features/pos/store/cart-store";
import { LiveDrugInteractionGateway } from "./drug-interaction-gateway";
import type { DrugInteraction } from "./types";

const gateway = new LiveDrugInteractionGateway();

export function useDrugInteractions(): DrugInteraction[] {
  const lines = useCartStore((state) => state.lines);
  const [interactions, setInteractions] = useState<DrugInteraction[]>([]);

  useEffect(() => {
    const medicineIds = lines.map((l) => l.medicineId).filter(Boolean);
    let active = true;
    const timer = setTimeout(() => {
      const result = medicineIds.length < 2 ? Promise.resolve([]) : gateway.checkInteractions(medicineIds);
      void result.then((rows) => { if (active) setInteractions(rows); })
        .catch(() => { if (active) setInteractions([]); });
    }, medicineIds.length < 2 ? 0 : 300);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [lines]);

  return lines.length < 2 ? [] : interactions;
}
