import { LucideMessagesSquare, LucideLightbulb } from '@lucide/angular';

export function communityLinks(base: string) {
  const chat = {
    id: 'chat',
    label: 'Live-Chat',
    path: base + '/chat',
    icon: LucideMessagesSquare,
  };
  const feedback = {
    id: 'feedback',
    label: 'Bugs & Ideen',
    path: base + '/feedback',
    icon: LucideLightbulb,
  };
  return [chat, feedback] as const;
}
