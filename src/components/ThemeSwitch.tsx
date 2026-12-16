"use client";

import { useState } from "react";
import { Icon, type IconName } from "@/components/Icon";
import { applyTheme, savedTheme, type Theme } from "@/lib/theme";

const OPTIONS: { theme: Theme; label: string; icon: IconName }[] = [
  { theme: "system", label: "Match my device", icon: "device" },
  { theme: "light", label: "Light", icon: "sun" },
  { theme: "dark", label: "Dark", icon: "moon" },
];

/** Three icon buttons inside the account menu. Only drawn once the menu is open, so reading the saved choice here is safe. */
export function ThemeSwitch() {
  const [theme, setTheme] = useState(savedTheme);
  return (
    <div role="group" aria-label="Theme" className="theme-switch">
      {OPTIONS.map((o) => (
        <button key={o.theme} type="button" role="menuitemradio" aria-checked={theme === o.theme} aria-label={o.label} title={o.label}
          onClick={() => { applyTheme(o.theme); setTheme(o.theme); }}>
          <Icon name={o.icon} size={16} />
        </button>
      ))}
    </div>
  );
}
