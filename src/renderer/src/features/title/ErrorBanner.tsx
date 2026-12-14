import { useTranslation } from "react-i18next";
import { TriangleAlert } from "lucide-react";
import { CloudflareCheckButton, useCloudflareText } from "@/components/CloudflareCheck";

export function ErrorBanner({ message }: { message: string }) { const { t } = useTranslation(); const cloudflare = useCloudflareText(message); return <div className="flex items-start gap-3 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-700 dark:border-rose-400/20 dark:bg-rose-400/5 dark:text-rose-200"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} /><div className="min-w-0"><p>{cloudflare ?? t("common.loadFailed", { message })}</p><CloudflareCheckButton error={message} className="mt-2 font-semibold text-rose-800 underline underline-offset-2 hover:text-rose-950 dark:text-rose-100 dark:hover:text-white" /></div></div>; }
