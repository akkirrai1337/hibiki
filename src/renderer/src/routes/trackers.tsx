import { createFileRoute } from "@tanstack/react-router";

// The page itself is kept alive in __root.tsx (PERSISTED_PAGES), like the library's.
export const Route = createFileRoute("/trackers")({ component: () => null });
