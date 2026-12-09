import { availableMonitors, getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { loadSession, placeWindow } from "./session";
import { applyTheme, loadSettings } from "./settings";

// Ansicht vor dem ersten Bild setzen; das Fenster ist bis dahin versteckt (tauri.conf: visible false)
applyTheme(loadSettings().theme);

// Strg+Rad/Touchpad-Pinch außerhalb der Seitenansicht (Leisten, Dialoge) nie an WebView2 durchreichen: sonst skaliert
// WebView2 die ganze Oberfläche (Page-Scale) statt des Dokuments. Die Seitenansicht zoomt vorher selbst (DocView).
addEventListener("wheel", (e) => e.ctrlKey && e.preventDefault(), { passive: false });
// tauri.conf zoomHotkeysEnabled muss an sein: nur dann reicht WebView2 Touchpad-Pinch als Strg+Wheel durch (IsPinchZoomEnabled).
// Es schaltet aber auch WebView2s eigenes Strg+/−/0 ein → hier sperren; den Dokument-Zoom macht DocView über KEYS.
addEventListener("keydown", (e) => e.ctrlKey && ["+", "=", "-", "0"].includes(e.key) && e.preventDefault());

/** Fenster wie zuletzt (fehlender Monitor → auf einen sichtbaren), noch versteckt */
async function placeWin() {
  const last = loadSession()?.win;
  if (!last) return;
  const w = getCurrentWindow();
  const p = placeWindow(last, await availableMonitors());
  await w.setSize(new PhysicalSize(p.w, p.h));
  await w.setPosition(new PhysicalPosition(p.x, p.y));
  if (p.max) await w.maximize();
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
const placed = placeWin().catch(() => {});
requestAnimationFrame(() => requestAnimationFrame(() => void placed.then(() => getCurrentWindow().show())));
