export function connectSnowAlertSettings(favorites, controls) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) ||
      !('Notification' in window)) return;

  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '눈 알림 켜기';
  button.setAttribute('aria-pressed', 'false');
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.hidden = true;

  let registration;
  let subscription;
  let sync = Promise.resolve();

  function message(text) {
    status.textContent = text;
    status.hidden = !text;
  }

  function updateButton() {
    button.textContent = subscription ? '눈 알림 끄기' : '눈 알림 켜기';
    button.setAttribute('aria-pressed', String(Boolean(subscription)));
  }

  function send(method, current) {
    const payload = { subscription: current.toJSON(), resorts: [...favorites] };
    const request = sync.catch(() => {}).then(async () => {
      const response = await fetch('/api/snow-alerts/subscriptions', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error('Snow alert settings could not be saved');
    });
    sync = request;
    return request;
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    message('');
    try {
      if (subscription) {
        await send('DELETE', subscription);
        await subscription.unsubscribe();
        subscription = null;
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') {
          message('눈 알림을 받으려면 브라우저에서 알림을 허용해 주세요.');
          return;
        }
        const response = await fetch('/api/snow-alerts/public-key');
        if (!response.ok) throw new Error('Snow alerts are unavailable');
        const { publicKey } = await response.json();
        const pending = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: publicKey
        });
        try {
          await send('PUT', pending);
          subscription = pending;
        } catch (error) {
          await pending.unsubscribe();
          throw error;
        }
      }
      updateButton();
    } catch {
      message('눈 알림 설정을 저장하지 못했어요. 다시 시도해 주세요.');
    } finally {
      button.disabled = false;
    }
  });

  navigator.serviceWorker.register('/snow-alert-sw.js').then(async () => {
    registration = await navigator.serviceWorker.ready;
    subscription = await registration.pushManager.getSubscription();
    updateButton();
    button.className = 'snow-alert-button';
    status.className = 'snow-alert-status';
    controls.prepend(button, status);

    const refresh = () => {
      if (!subscription || button.disabled) return;
      send('PUT', subscription).catch(error => {
        console.warn('[SNOW EYE] Favorite alert sync failed', error);
      });
    };
    document.addEventListener('click', event => {
      if (event.target.closest?.('[data-fav]')) refresh();
    });
    refresh();
  }).catch(() => {});
}
