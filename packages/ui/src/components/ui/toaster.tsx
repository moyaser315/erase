import { Toaster as Sonner, toast } from "sonner";
import { useThemeSetting } from "../../theme/preference.ts";

/** Mount once (the app shell does). Top center: page titles sit left and progress/badges right, so a toast covers neither. Call `toast("Saved")`, `toast.error(...)` from anywhere. */
export function Toaster() {
  const { resolved } = useThemeSetting();
  return (
    <Sonner
      position="top-center"
      offset={16}
      closeButton
      theme={resolved}
      toastOptions={{
        style: {
          background: "var(--surface)",
          color: "var(--fg)",
          border: "1px solid var(--line)",
          boxShadow: "var(--shadow-lg-v)",
          borderRadius: "12px",
          fontFamily: "var(--font-sans)",
        },
      }}
    />
  );
}

export { toast };
