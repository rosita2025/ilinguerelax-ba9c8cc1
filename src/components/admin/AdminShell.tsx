import type { ReactNode } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AdminGate } from "@/components/admin/AdminGate";

/** Puerta del panel + tooltips (solo se usan en /admin). App.tsx la carga bajo demanda. */
export default function AdminShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <AdminGate>{children}</AdminGate>
    </TooltipProvider>
  );
}
