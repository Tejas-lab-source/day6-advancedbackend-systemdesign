import { useEffect, useState } from "react";

type Theme = "light" | "dark";

function firstTheme(): Theme {
  const saved = localStorage.getItem("theme");
  if (saved === "light" || saved === "dark") return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ThemeButton() {
  const [theme, setTheme] = useState(firstTheme);

  // styles.css turns data-theme into "color-scheme", and light-dark() then picks the colours.
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);

  const other = theme === "light" ? "dark" : "light";
  return <button onClick={() => setTheme(other)}>{other === "dark" ? "Dark" : "Light"} mode</button>;
}
