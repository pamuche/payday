import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import { App } from "./App";
import { lastAppearance } from "./appearance";
import { applyLanguage } from "./i18n";
import { applyTheme } from "./theme/theme";

// before the first paint: no flash of the wrong colours or language
const last = lastAppearance();
applyTheme(last);
applyLanguage(last.language);

const queryClient = new QueryClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
