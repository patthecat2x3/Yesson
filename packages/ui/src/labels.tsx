import { createContext, type ReactNode, useContext } from 'react';

/** Default text used by the shared primitives when a caller passes none. */
export interface UiLabels {
  command: string;
  copied: string;
  copy: string;
  dialog: string;
  dismissNotification: string;
  menu: string;
  moreInformation: string;
  options: string;
  selectPlaceholder: string;
  submenu: string;
}

export const DEFAULT_UI_LABELS: UiLabels = {
  command: 'Command',
  copied: 'Copied',
  copy: 'Copy',
  dialog: 'Dialog',
  dismissNotification: 'Dismiss notification',
  menu: 'Menu',
  moreInformation: 'More information',
  options: 'Options',
  selectPlaceholder: 'Select…',
  submenu: 'Submenu',
};

const UiLabelsContext = createContext<UiLabels>(DEFAULT_UI_LABELS);

export function UiLabelsProvider({ labels, children }: { labels: UiLabels; children?: ReactNode }) {
  return <UiLabelsContext.Provider value={labels}>{children}</UiLabelsContext.Provider>;
}

export function useUiLabels(): UiLabels {
  return useContext(UiLabelsContext);
}
