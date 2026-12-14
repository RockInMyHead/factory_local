import { toast } from 'sonner';

export function playTaskNotificationSound() {
  if (typeof window === 'undefined') return;

  const AudioContextCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioContextCtor) return;

  try {
    const context = new AudioContextCtor();
    const now = context.currentTime;
    const gain = context.createGain();
    const first = context.createOscillator();
    const second = context.createOscillator();

    gain.connect(context.destination);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.5);

    first.type = 'sine';
    first.frequency.setValueAtTime(880, now);
    first.frequency.exponentialRampToValueAtTime(1046, now + 0.18);
    first.connect(gain);
    first.start(now);
    first.stop(now + 0.22);

    second.type = 'triangle';
    second.frequency.setValueAtTime(1320, now + 0.22);
    second.connect(gain);
    second.start(now + 0.22);
    second.stop(now + 0.5);

    window.setTimeout(() => void context.close().catch(() => undefined), 650);
  } catch {
    // Браузер может запретить звук без жеста пользователя — уведомление всё равно покажется.
  }
}

export function notifyNewWarehouseTasks(count: number, title?: string) {
  if (count <= 0) return;

  playTaskNotificationSound();
  toast.success(count === 1 ? 'Новая задача склада' : `Новые задачи склада: ${count}`, {
    description: title || 'Появилась новая работа для выполнения.',
    duration: 9000,
    icon: '🔔',
    action: {
      label: 'Открыть',
      onClick: () => {
        window.location.href = '/tasks';
      },
    },
    className: 'border-sky-300 bg-sky-50 text-slate-950 shadow-[0_18px_50px_rgba(14,165,233,0.28)]',
  });
}
