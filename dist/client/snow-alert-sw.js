self.addEventListener('push', event => {
  let alert;
  try {
    alert = event.data?.json();
  } catch {
    return;
  }
  if (!alert || typeof alert.resortId !== 'string' || !/^[a-z0-9_]+$/i.test(alert.resortId) ||
      typeof alert.resortName !== 'string' ||
      !Number.isFinite(alert.snowCm) || alert.snowCm < 10) return;

  event.waitUntil(self.registration.showNotification(alert.resortName + ' 눈 예보', {
    body: '앞으로 24시간 새눈 ' + alert.snowCm.toFixed(1) + 'cm 예보',
    icon: '/snow-eye-touch-icon-180.png',
    tag: 'snow-eye-' + alert.resortId,
    data: { resortId: alert.resortId }
  }));
});

self.addEventListener('notificationclick', event => {
  const resortId = event.notification.data?.resortId;
  if (typeof resortId !== 'string' || !/^[a-z0-9_]+$/i.test(resortId)) return;
  event.notification.close();
  const target = new URL('/', self.location.origin);
  target.searchParams.set('snowAlertResort', resortId);
  event.waitUntil(self.clients.openWindow(target.href));
});
