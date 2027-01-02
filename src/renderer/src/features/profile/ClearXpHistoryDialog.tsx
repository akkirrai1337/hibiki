import { useTranslation } from "react-i18next";
import { History, Trash2 } from "lucide-react";
import { Modal } from "@/components/Modal";
import { DialogObjectCard, DialogTitle } from "@/components/dialogParts";
import { useQuery } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";

export function ClearXpHistoryDialog({ onConfirm, onDismiss }: { onConfirm: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  const count = useQuery({ queryKey: ["xpEvents", "count"], queryFn: () => hibiki.xp.count(), networkMode: "always", staleTime: 0 });
  return (
    <Modal onDismiss={onDismiss}>
      <DialogTitle icon={Trash2} tone="danger">{t("profile.xpHistoryClearConfirmTitle")}</DialogTitle>
      <DialogObjectCard icon={History} title={t("profile.xpHistoryTitle")} subtitle={count.data === undefined ? "…" : t("profile.xpHistoryCount", { count: count.data })} className="mt-4" />
      <p className="mt-3 select-text text-sm leading-relaxed text-muted">{t("profile.xpHistoryClearConfirmMessage")}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button onClick={onDismiss} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/6">{t("common.cancel")}</button>
        <button onClick={onConfirm} disabled={count.data === undefined} className="rounded-lg bg-rose-500 px-3.5 py-2 text-sm font-bold text-text transition-opacity hover:opacity-90 disabled:opacity-50">{t("profile.xpHistoryClear")}</button>
      </div>
    </Modal>
  );
}
