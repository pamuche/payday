import { DisplayProvider } from "./display";
import { RouterProvider } from "@tanstack/react-router";
import { CompanyProvider } from "./company";
import { router } from "./router";
import { ThemeContext, useTheme } from "./theme/theme";

export function App() {
  const theme = useTheme();
  return (
    <ThemeContext.Provider value={theme}>
      <DisplayProvider>
        <CompanyProvider>
          <RouterProvider router={router} />
        </CompanyProvider>
      </DisplayProvider>
    </ThemeContext.Provider>
  );
}
