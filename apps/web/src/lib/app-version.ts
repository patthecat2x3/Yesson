declare const __YESSON_APP_VERSION__: string | undefined;

export const APP_VERSION: string =
  typeof __YESSON_APP_VERSION__ === 'string' && __YESSON_APP_VERSION__.trim().length > 0
    ? __YESSON_APP_VERSION__.trim()
    : '2.2.0';
