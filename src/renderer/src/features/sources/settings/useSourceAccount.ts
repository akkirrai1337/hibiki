// The account on a source's own site: who is signed in, and signing in and out. Shared by the source's
// settings window and the app's settings, which hold it for a built-in source.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { hibiki } from "@/lib/hibiki";
import { syncSiteHistory } from "@/lib/historySync";
import { forgetPersisted } from "@/lib/persistedQuery";
import { messageOf } from "./rowParts";

export function useSourceAccount(sourceId: string) {
  const queryClient = useQueryClient();
  const queryKey = ["sourceAccount", sourceId];
  const [error, setError] = useState<string | null>(null);
  const onError = (failure: unknown) => setError(messageOf(failure));
  const settled = async (account: unknown) => {
    await queryClient.cancelQueries({ queryKey, exact: true });
    setError(null);
    queryClient.setQueryData(queryKey, account);
    // A source may offer more to a signed-in account (a filter over its lists), and its threads know
    // whose comments are whose.
    forgetPersisted(sourceId);
    queryClient.removeQueries({ queryKey: ["filterCatalog", sourceId], type: "inactive" });
    void queryClient.invalidateQueries({ queryKey: ["filterCatalog", sourceId] });
    void queryClient.invalidateQueries({ queryKey: ["comments", sourceId] });
    if (account) void syncSiteHistory(queryClient);
  };

  const account = useQuery({
    queryKey,
    queryFn: () => hibiki.sources.account.get(sourceId),
    // Asking the source means a network round trip; the answer only changes when someone signs in or
    // out here, both of which put the new one in themselves.
    staleTime: 5 * 60_000,
  });
  const signIn = useMutation({
    mutationFn: (credentials: { login: string; password: string }) => hibiki.sources.account.login(sourceId, credentials),
    onSuccess: settled,
    onError,
  });
  // The site's own login page, in a real window, instead of a login+password pair this app never
  // collects - see webLoginUrl on SourceSetting. A source declares one path or the other, never both.
  const signInWeb = useMutation({
    mutationFn: () => hibiki.sources.account.loginWeb(sourceId),
    onSuccess: settled,
    onError,
  });
  const signOut = useMutation({
    mutationFn: () => hibiki.sources.account.logout(sourceId),
    onSuccess: () => settled(null),
    onError,
  });

  return {
    account,
    signIn,
    signInWeb,
    signOut,
    error,
    busy: signIn.isPending || signInWeb.isPending || signOut.isPending,
  };
}
