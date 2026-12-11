import { createFileRoute } from '@tanstack/react-router';
import { Home } from '@/components/Workspace';

export const Route = createFileRoute('/_workspace/')({
  component: Home,
  head: () => ({
    meta: [
      { title: 'Research — Popup' },
      {
        name: 'description',
        content: 'Review daily Binance Spot candidates first, then their Model Evidence.',
      },
    ],
  }),
});
