import { api } from "./api.js";

export const alertsSupported =
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const toBytes = (base64url) => {
  const base64 = base64url.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
};

const getRegistration = async () => {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error("Alerts work only in the built app, not the dev server.");
  return navigator.serviceWorker.ready;
};

export async function currentSubscription() {
  if (!alertsSupported) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) || null;
}

export async function enableAlerts(token) {
  // Ask first: some browsers only allow the prompt directly after a click.
  if ((await Notification.requestPermission()) !== "granted") {
    throw new Error("Notifications are blocked. Allow them in your browser settings.");
  }
  const registration = await getRegistration();
  const { publicKey } = await api("/api/push/key");
  const subscription =
    (await registration.pushManager.getSubscription()) ||
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: toBytes(publicKey),
    }));
  await saveSubscription(token, subscription);
}

const saveSubscription = (token, subscription) =>
  api("/api/push/subscribe", { token, body: { matchId: import.meta.env.VITE_SHOW_DEMO === "true" ? "demo" : "real", subscription } });

// The browser can be subscribed while the server has no record (a failed save
// or a cleared database), so save it again. True means alerts are really on.
export async function syncAlerts(token) {
  const subscription = await currentSubscription();
  if (!subscription || Notification.permission !== "granted") return false;
  await saveSubscription(token, subscription);
  return true;
}

export async function disableAlerts(token) {
  const subscription = await currentSubscription();
  if (!subscription) return;
  // Unsubscribing the browser is what stops alerts, even if the server is down.
  await subscription.unsubscribe();
  await api("/api/push/unsubscribe", { token, body: { endpoint: subscription.endpoint } }).catch(() => {});
}
