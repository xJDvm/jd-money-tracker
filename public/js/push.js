// Notificaciones de cobros (Web Push): activar en este dispositivo, desactivar y probar.
import { api } from "./ui.js";

export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
// iPhone/iPad solo admiten avisos web si la app está en la pantalla de inicio.
export const needsInstall = () => /iP(hone|ad|od)/.test(navigator.userAgent) && !navigator.standalone && !matchMedia("(display-mode: standalone)").matches;

const keyBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));

async function registration() {
  return (await navigator.serviceWorker.getRegistration()) ?? navigator.serviceWorker.register("/sw.js");
}

/** Estado: { supported, install, server, permission, on }. */
export async function pushStatus() {
  if (!pushSupported()) return { supported: false };
  const { key } = await api("/api/push/key").catch(() => ({ key: null }));
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return { supported: true, install: needsInstall(), server: !!key, key, permission: Notification.permission, on: !!sub && Notification.permission === "granted" };
}

export async function enablePush() {
  if (!pushSupported()) throw new Error("Este navegador no admite notificaciones");
  if (needsInstall()) throw new Error("En iPhone, primero añade la app a tu pantalla de inicio (Compartir → Agregar a inicio) y ábrela desde ahí");
  const { key } = await api("/api/push/key");
  if (!key) throw new Error("Las notificaciones no están configuradas en el servidor todavía");
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Permiso denegado: actívalo en los ajustes del navegador para recibir avisos");
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  await api("/api/push/subscribe", { method: "POST", body: sub.toJSON() });
  return true;
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await api("/api/push/unsubscribe", { method: "POST", body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

export const testPush = () => api("/api/push/test", { method: "POST" });
