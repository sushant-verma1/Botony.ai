import { useEffect, useState } from "react";
import { medicationAPI } from "../../services/api/medicationApi";

/** Resolve saved medicine details before allowing a reminder proposal to be confirmed. */
export function useProposalMedicine(id: string | undefined) {
  const [result, setResult] = useState<{ id: string; label: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void medicationAPI.list().then(({ data }) => {
      const medicine = data.medications.find((item) => item.id === id && item.status === "ACTIVE");
      const label = medicine ? [medicine.name, medicine.strength, medicine.form].filter(Boolean).join(" ? ") : null;
      if (!cancelled) setResult({ id, label });
    }).catch(() => { if (!cancelled) setResult({ id, label: null }); });
    return () => { cancelled = true; };
  }, [id]);
  if (!id) return { label: null, ready: true, error: false };
  if (result?.id !== id) return { label: null, ready: false, error: false };
  return { label: result.label, ready: !!result.label, error: !result.label };
}
