import { useEffect, useState } from 'react';
import { fetchTasks } from '@/lib/taskApi';
import { notifyNewWarehouseTasks } from '@/lib/taskAlerts';
import { useAuthStore } from '@/store/authStore';

export function useTaskNotifications(enabled = true) {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const [openTaskCount, setOpenTaskCount] = useState(0);

  useEffect(() => {
    if (!enabled || !token || !user) {
      setOpenTaskCount(0);
      return;
    }

    let cancelled = false;
    const storageKey = `warehouse:last-task-seen:${user.id}`;

    const poll = async () => {
      try {
        const { tasks } = await fetchTasks(token, true);
        if (cancelled) return;
        const openTasks = tasks.filter((task) => task.status === 'open');
        setOpenTaskCount(openTasks.length);
        const newest = openTasks.reduce((latest, task) => (task.id > latest.id ? task : latest), openTasks[0]);
        if (!newest) return;
        const lastSeen = Number(window.localStorage.getItem(storageKey) || '0');
        if (newest.id > lastSeen) {
          const newCount = openTasks.filter((task) => task.id > lastSeen).length;
          window.localStorage.setItem(storageKey, String(newest.id));
          notifyNewWarehouseTasks(newCount, newest.title);
        }
      } catch {
        // Уведомления не должны мешать работе склада.
      }
    };

    void poll();
    const timer = window.setInterval(poll, 8_000);
    const handleVisible = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', handleVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', handleVisible);
    };
  }, [enabled, token, user]);

  return openTaskCount;
}
