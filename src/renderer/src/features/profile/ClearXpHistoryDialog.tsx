import { useTranslation } from "react-i18next";
import { Modal } from "@/components/Modal";

export function ClearXpHistoryDialog({ onConfirm, onDismiss }: { onConfirm: () => void; onDismiss: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal onDismiss={onDismiss}>
      <h2 className="text-base font-bold text-text">{t("profile.xpHistoryClearConfirmTitle")}</h2>
      <p className="mt-2 select-text text-sm leading-relaxed text-muted">{t("profile.xpHistoryClearConfirmMessage")}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button onClick={onDismiss} className="rounded-lg px-3.5 py-2 text-sm font-semibold text-muted transition-colors hover:bg-text/[.06]">{t("common.cancel")}</button>
        <button onClick={onConfirm} className="rounded-lg bg-rose-500 px-3.5 py-2 text-sm font-bold text-text transition-opacity hover:opacity-90">{t("profile.xpHistoryClear")}</button>
      </div>
    </Modal>
  );
}
