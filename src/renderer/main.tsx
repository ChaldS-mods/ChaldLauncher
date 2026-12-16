import './tauri-shim';
import './chald-android-shim';
import '@fontsource/rubik/cyrillic-400.css';
import '@fontsource/rubik/cyrillic-500.css';
import '@fontsource/rubik/cyrillic-600.css';
import '@fontsource/rubik/latin-400.css';
import '@fontsource/rubik/latin-500.css';
import '@fontsource/rubik/latin-600.css';
import './tokens.css';
import './app.css';
import './pages.css';
import './app-friends-layout.css';
import './newyear.css';
import './redesign.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installCrashReports } from './crashReports';
import { configureSound, installClickSounds } from './sound';
import { useStore } from './store';
import { applyCachedTheme, applyLook, applyTheme, cacheTheme, glassFromSettings, lookFromSettings, themeFromSettings } from './theme';
import { startNewYearWatcher } from './newYear';
import { applyBackground, bgFromSettings, cacheBackground, pruneBackgrounds, readBgCache } from './background';

installCrashReports();
applyCachedTheme();
startNewYearWatcher();

// In the background the launcher still repaints CSS animations (glow, garlands, drifting background)
// and keeps the GPU busy for frames nobody sees. The class pauses them until the window is active again.
let windowFocused = true;
const syncWindowActivity = () => {
  document.documentElement.classList.toggle('window-inactive', document.hidden || !windowFocused);
};
window.addEventListener('blur', () => { windowFocused = false; syncWindowActivity(); });
window.addEventListener('focus', () => { windowFocused = true; syncWindowActivity(); });
document.addEventListener('visibilitychange', () => { windowFocused = document.hasFocus(); syncWindowActivity(); });
syncWindowActivity();
const cachedBg = readBgCache();
if (cachedBg) void applyBackground(cachedBg);
installClickSounds();
const applySound = () => {
  const s = useStore.getState().settings;
  configureSound({ enabled: s?.uiSounds ?? true, volume: s?.soundVolume ?? 50 });
};
let themeKey = '';
const applySavedTheme = () => {
  const s = useStore.getState().settings;
  if (!s) return;
  const colors = themeFromSettings(s);
  const glass = glassFromSettings(s);
  const panelOpacity = s.panelOpacity ?? 100;
  const accentStrength = s.accentStrength ?? 100;
  const key = JSON.stringify([colors, glass, panelOpacity, accentStrength]);
  if (key === themeKey) return;
  themeKey = key;
  applyTheme(colors, glass, panelOpacity, accentStrength);
  cacheTheme(colors, panelOpacity, accentStrength);
};
let bgKey = '';
const applySavedBackground = () => {
  const s = useStore.getState().settings;
  if (!s) return;
  const bg = bgFromSettings(s);
  const key = JSON.stringify(bg);
  if (key === bgKey) return;
  const first = bgKey === '';
  bgKey = key;
  void applyBackground(bg);
  cacheBackground(bg);
  if (first) void pruneBackgrounds(bg.bgImage);
};
let lookKey = '';
const applySavedLook = () => {
  const s = useStore.getState().settings;
  if (!s) return;
  const look = lookFromSettings(s);
  const key = JSON.stringify(look);
  if (key === lookKey) return;
  lookKey = key;
  applyLook(look);
};
const applyAll = () => { applySound(); applySavedTheme(); applySavedLook(); applySavedBackground(); };
applyAll();
useStore.subscribe(applyAll);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
