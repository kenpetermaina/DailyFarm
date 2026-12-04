import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';

const VISITS_KEY = 'dairyfarm:pwa-visits';
const VISITED_THIS_SESSION_KEY = 'dairyfarm:pwa-visited-this-session';
const DISMISSED_UNTIL_KEY = 'dairyfarm:pwa-dismissed-until';
const DISMISS_DAYS = 30;

function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function hasUnsavedFormChanges() {
  return [...document.querySelectorAll('form')].some((form) => {
    if (!form.getClientRects().length) return false;
    return [...form.elements].some((field) => {
      if (field.disabled || ['button', 'submit', 'reset'].includes(field.type)) return false;
      if (field.type === 'file') return field.files?.length > 0;
      if (field.type === 'checkbox' || field.type === 'radio') return field.checked !== field.defaultChecked;
      if (field.tagName === 'SELECT') {
        return [...field.options].some((option) => option.selected !== option.defaultSelected);
      }
      return field.value !== field.defaultValue;
    });
  });
}

export default function PwaExperience() {
  const { pathname } = useLocation();
  const [visitCount, setVisitCount] = useState(0);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [iosInstall, setIosInstall] = useState(false);
  const [dismissedUntil, setDismissedUntil] = useState(0);
  const [updateSW, setUpdateSW] = useState(null);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const [updateBlocked, setUpdateBlocked] = useState(false);

  useEffect(() => {
    const previousCount = Number(localStorage.getItem(VISITS_KEY) || 0);
    const isNewSession = !sessionStorage.getItem(VISITED_THIS_SESSION_KEY);
    const nextCount = isNewSession ? previousCount + 1 : previousCount;
    if (isNewSession) {
      localStorage.setItem(VISITS_KEY, String(nextCount));
      sessionStorage.setItem(VISITED_THIS_SESSION_KEY, 'true');
    }
    setVisitCount(nextCount);
    setDismissedUntil(Number(localStorage.getItem(DISMISSED_UNTIL_KEY) || 0));
    setIosInstall(isIOS() && !window.matchMedia('(display-mode: standalone)').matches && !navigator.standalone);

    const onInstallPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onInstallPrompt);
  }, []);

  useEffect(() => {
    if (!import.meta.env.PROD) return undefined;
    const update = registerSW({
      immediate: true,
      onNeedRefresh() {
        setNeedsUpdate(true);
        setUpdateBlocked(false);
        setUpdateSW(() => update);
      },
    });
    setUpdateSW(() => update);
    return undefined;
  }, []);

  const excludedPath = ['/login', '/register', '/forgot-password', '/reset-password'].includes(pathname);
  const dismissed = dismissedUntil > Date.now();
  const showInstall = visitCount >= 2 && !dismissed && !excludedPath && (iosInstall || installPrompt);

  const dismissInstall = () => {
    const until = Date.now() + DISMISS_DAYS * 24 * 60 * 60 * 1000;
    localStorage.setItem(DISMISSED_UNTIL_KEY, String(until));
    setDismissedUntil(until);
  };

  const install = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const applyUpdate = async () => {
    if (hasUnsavedFormChanges()) {
      setUpdateBlocked(true);
      return;
    }
    if (updateSW) await updateSW(true);
  };

  return (
    <>
      {showInstall && (
        <aside className="pwa-banner" aria-label="Install DairyFarm">
          <div>
            <strong>Install DairyFarm</strong>
            {iosInstall && <p>Share, then Add to Home Screen</p>}
          </div>
          {installPrompt && <button className="pwa-install-action" type="button" onClick={install}>Install</button>}
          <button className="pwa-dismiss" type="button" onClick={dismissInstall} aria-label="Dismiss install message">×</button>
        </aside>
      )}
      {needsUpdate && updateSW && (
        <div className="pwa-update" role="status">
          <span>New version available</span>
          <button type="button" onClick={applyUpdate}>Update</button>
          {updateBlocked && <p>Save or cancel your changes before updating.</p>}
        </div>
      )}
    </>
  );
}
