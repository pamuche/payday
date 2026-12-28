import { RouterProvider } from "@tanstack/react-router";
import { AppearanceProvider } from "./appearance";
import { CompanyProvider } from "./company";
import { router } from "./router";

export function App() {
  return (
    <CompanyProvider>
      <AppearanceProvider>
        <RouterProvider router={router} />
      </AppearanceProvider>
    </CompanyProvider>
  );
}
