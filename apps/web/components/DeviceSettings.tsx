'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { sfx, soundPref } from '@/lib/sound';
import { Card, Title, toast } from './ui';

function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type PushState = 'unsupported' | 'off' | 'on' | 'denied' | 'unconfigured' | 'needs_install';

/** Register the service worker once per page load. */
export function useServiceWorker() {
  useEffect(() => {
    if ('serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
}

/**
 * Per-phone settings: sound, notifications, and how to install the app.
 * Notification texts are the same for everyone, so they reveal nothing.
 */
export function DeviceSettings({ code }: { code: string }) {
  const [sound, setSound] = useState(false);
  const [push, setPush] = useState<PushState>('off');
  const [ios, setIos] = useState(false);
  const [standalone, setStandalone] = useState(false);

  useEffect(() => {
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    /* eslint-disable react-hooks/set-state-in-effect -- reading device capabilities after hydration */
    setSound(soundPref.get());
    setIos(isIos);
    setStandalone(isStandalone);
    /* eslint-enable react-hooks/set-state-in-effect */
    void (async () => {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        return setPush(isIos && !isStandalone ? 'needs_install' : 'unsupported');
      }
      if (Notification.permission === 'denied') return setPush('denied');
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setPush(sub ? 'on' : 'off');
    })();
  }, []);

  async function enablePush() {
    const key = await api<{ key: string | null }>('/api/push/key', undefined, 'GET');
    if (!key.ok || !key.data.key) return setPush('unconfigured');
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return setPush(perm === 'denied' ? 'denied' : 'off');
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key.data.key) }));
    const r = await api(`/api/games/${code}/push`, sub.toJSON());
    if (!r.ok) return toast(r.error);
    setPush('on');
    toast('Notifications on');
  }

  async function disablePush() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api(`/api/games/${code}/push`, { endpoint: sub.endpoint }, 'DELETE');
      await sub.unsubscribe();
    }
    setPush('off');
  }

  return (
    <Card>
      <Title sub="These only affect this phone.">This phone</Title>
      <div className="flex flex-col gap-3 text-sm">
        <label className="flex items-center justify-between gap-3">
          <span>
            Sound effects
            <span className="block text-xs text-muted">Chimes for new steps, vote reveals and the morning. Never for private things.</span>
          </span>
          <input
            type="checkbox"
            className="h-5 w-5"
            checked={sound}
            onChange={(e) => {
              setSound(e.target.checked);
              soundPref.set(e.target.checked);
              if (e.target.checked) sfx.play('step');
            }}
          />
        </label>

        <div className="flex items-center justify-between gap-3">
          <span>
            Notifications
            <span className="block text-xs text-muted">
              {push === 'needs_install'
                ? 'On iPhone, add this game to your Home Screen first (see below).'
                : push === 'denied'
                  ? 'Blocked in your browser settings.'
                  : push === 'unconfigured'
                    ? 'The host has not set up notifications on this server.'
                    : push === 'unsupported'
                      ? 'This browser cannot do notifications.'
                      : 'A nudge when a step opens. Everyone gets the same words.'}
            </span>
          </span>
          {push === 'on' ? (
            <button className="btn btn-ghost px-3 py-1.5 text-sm" onClick={disablePush}>
              Turn off
            </button>
          ) : push === 'off' ? (
            <button className="btn btn-gold px-3 py-1.5 text-sm" onClick={enablePush}>
              Turn on
            </button>
          ) : null}
        </div>

        <Devices code={code} />

        {!standalone ? (
          <details className="rounded-lg bg-black/20 p-2">
            <summary className="cursor-pointer">Add to your Home Screen</summary>
            {ios ? (
              <p className="mt-2 text-muted">
                In Safari, tap the Share button <b>⎋</b>, then <b>Add to Home Screen</b>. Open the game from the new icon, sign in again with your name and PIN, then turn on
                notifications here.
              </p>
            ) : (
              <p className="mt-2 text-muted">
                In Chrome, open the <b>⋮</b> menu and choose <b>Add to Home screen</b> or <b>Install app</b>.
              </p>
            )}
          </details>
        ) : null}
      </div>
    </Card>
  );
}

interface DeviceRow {
  current: boolean;
  device: string;
  lastSeen: string;
}

/** Where this player is signed in, with a way to sign the others out (lost phone, borrowed phone). */
function Devices({ code }: { code: string }) {
  const [rows, setRows] = useState<DeviceRow[] | null>(null);
  const load = async () => {
    const r = await api<{ devices: DeviceRow[] }>(`/api/games/${code}/devices`, undefined, 'GET');
    if (r.ok) setRows(r.data.devices);
  };
  return (
    <details
      className="rounded-lg bg-black/20 p-2"
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open) void load();
      }}
    >
      <summary className="cursor-pointer">Where you are signed in</summary>
      {rows === null ? (
        <p className="mt-2 text-muted">Loading…</p>
      ) : (
        <div className="mt-2 flex flex-col gap-2">
          <ul className="flex flex-col gap-1 text-muted">
            {rows.map((d, i) => (
              <li key={i}>
                {d.device}
                {d.current ? ' (this phone)' : ''} · last seen {new Date(d.lastSeen).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}
              </li>
            ))}
          </ul>
          {rows.some((d) => !d.current) ? (
            <button
              className="btn btn-ghost text-sm"
              onClick={async () => {
                const r = await api<{ signedOut: number }>(`/api/games/${code}/devices`, {});
                if (!r.ok) return toast(r.error);
                toast(`Signed out ${r.data.signedOut} other device${r.data.signedOut === 1 ? '' : 's'}`);
                void load();
              }}
            >
              Sign out everywhere else
            </button>
          ) : null}
          <p className="text-xs text-muted">If someone else may know your PIN, ask the host to reset it: that signs out every device.</p>
        </div>
      )}
    </details>
  );
}
