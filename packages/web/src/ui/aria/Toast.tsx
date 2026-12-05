'use client';
import {
  UNSTABLE_ToastRegion as ToastRegion,
  UNSTABLE_Toast as Toast,
  UNSTABLE_ToastQueue as ToastQueue,
  UNSTABLE_ToastContent as ToastContent,
  Text
} from 'react-aria-components/Toast';
import {Button} from '@/ui/aria/Button';
import {X} from 'lucide-react';
import './Toast.css';

/** Resolves to a toast's text and an optional action button, such as Undo. */
export interface AppToastContent {
  title: string;
  action: {label: string; onAction: () => void} | null;
}

/** Holds the app's toasts. Call `toastQueue.add(content, {timeout})` from anywhere. */
export const toastQueue = new ToastQueue<AppToastContent>();

/** Renders the queued toasts at the bottom of the screen. `AppShell` mounts it once. */
export function AppToastRegion() {
  return (
    <ToastRegion queue={toastQueue}>
      {({toast}) => (
        <Toast toast={toast}>
          <ToastContent>
            <Text slot="title">{toast.content.title}</Text>
          </ToastContent>
          {toast.content.action && (
            <Button
              variant="secondary"
              onPress={() => {
                toast.content.action?.onAction();
                toastQueue.close(toast.key);
              }}>
              {toast.content.action.label}
            </Button>
          )}
          <Button slot="close" aria-label="Close" variant="quiet">
            <X size={16} />
          </Button>
        </Toast>
      )}
    </ToastRegion>
  );
}
