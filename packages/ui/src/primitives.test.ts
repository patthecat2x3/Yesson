// @vitest-environment happy-dom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AdvancedDisclosure,
  Badge,
  Button,
  Callout,
  Checkbox,
  CodeBlock,
  EmptyState,
  HelpTip,
  Input,
  RadioGroup,
  Select,
  SettingRow,
  SettingSection,
  Tabs,
  Textarea,
  ToastProvider,
  useToast,
} from './index.js';

describe('MS-23B @yesson/ui Notion Design Framework Primitives', () => {
  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  function mount(node: React.ReactNode) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(node);
    });
    return container;
  }

  it('renders Input, Textarea, Select (md/fullWidth), and overflow-safe Button with matching 32px heights', () => {
    const onSelect = vi.fn();
    const el = mount(
      createElement(
        'div',
        null,
        createElement(Input, { inputSize: 'md', placeholder: 'Server URL' }),
        createElement(Textarea, { placeholder: 'Notes' }),
        createElement(Select, {
          size: 'md',
          fullWidth: true,
          value: 'a',
          onValueChange: onSelect,
          options: [
            { value: 'a', label: 'Alpha' },
            { value: 'b', label: 'Beta' },
          ],
          'data-testid': 'test-select',
        }),
        createElement(Button, { size: 'md', 'data-testid': 'test-btn' }, 'Create snapshot'),
      ),
    );

    expect(el.querySelector('input')?.className).toContain('h-8');
    expect(el.querySelector('textarea')?.className).toContain('w-full');
    const selectBtn = el.querySelector('[data-testid="test-select"]');
    expect(selectBtn?.className).toContain('h-8');
    expect(selectBtn?.className).toContain('w-full');
    const btn = el.querySelector('[data-testid="test-btn"]');
    expect(btn?.className).toContain('overflow-hidden');
    expect(btn?.className).toContain('min-w-0');
  });

  it('renders accessible Checkbox & RadioGroup and toggles cleanly', () => {
    const onCheck = vi.fn();
    const onRadio = vi.fn();
    const el = mount(
      createElement(
        'div',
        null,
        createElement(Checkbox, {
          checked: false,
          onCheckedChange: onCheck,
          label: 'Enable backups',
          'data-testid': 'chk-backup',
        }),
        createElement(RadioGroup, {
          value: 'one',
          onValueChange: onRadio,
          ariaLabel: 'Mode',
          options: [
            { value: 'one', label: 'First', 'data-testid': 'rad-one' },
            { value: 'two', label: 'Second', 'data-testid': 'rad-two' },
          ],
        }),
      ),
    );

    const chk = el.querySelector<HTMLButtonElement>('[data-testid="chk-backup"]');
    expect(chk?.getAttribute('role')).toBe('checkbox');
    expect(chk?.getAttribute('aria-checked')).toBe('false');
    act(() => chk!.click());
    expect(onCheck).toHaveBeenCalledWith(true);

    const radTwo = el.querySelector<HTMLButtonElement>('[data-testid="rad-two"]');
    expect(radTwo?.getAttribute('role')).toBe('radio');
    act(() => radTwo!.click());
    expect(onRadio).toHaveBeenCalledWith('two');
  });

  it('renders flat SettingSection/SettingRow, single-line Badge, calm Tabs, Callout, CodeBlock & EmptyState', () => {
    const onTab = vi.fn();
    const el = mount(
      createElement(
        'div',
        null,
        createElement(SettingSection, {
          title: 'Preferences',
          description: 'Customize appearance',
          children: createElement(SettingRow, {
            title: 'Start week on Monday',
            control: createElement(Badge, { variant: 'ok', dot: true, children: 'Connected' }),
          }),
        }),
        createElement(Tabs, {
          value: 'first',
          onValueChange: onTab,
          options: [
            { value: 'first', label: 'compose.yml', 'data-testid': 'tab-first' },
            { value: 'second', label: '.env', 'data-testid': 'tab-second' },
          ],
        }),
        createElement(Callout, { variant: 'info', title: 'Heads up', children: 'Helpful hint' }),
        createElement(CodeBlock, { code: 'docker compose up -d', label: 'Terminal' }),
        createElement(EmptyState, {
          title: 'No custom emoji yet',
          description: 'Upload one below',
        }),
      ),
    );

    expect(el.textContent).toContain('Start week on Monday');
    expect(el.textContent).toContain('Connected');
    expect(el.textContent).toContain('docker compose up -d');
    expect(el.textContent).toContain('No custom emoji yet');
    const secondTab = el.querySelector<HTMLButtonElement>('[data-testid="tab-second"]');
    act(() => secondTab!.click());
    expect(onTab).toHaveBeenCalledWith('second');
  });

  it('renders HelpTip in popover mode with title & items, and opens/closes on click', () => {
    const el = mount(
      createElement(HelpTip, {
        title: 'Included security measures',
        content: 'Default protections for this level.',
        items: ['HTTPS enforced', 'Two-factor required for admins'],
        'data-testid': 'help-preset',
      }),
    );

    const trigger = el.querySelector<HTMLButtonElement>('[data-testid="help-preset"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(document.body.querySelector('[data-testid="help-preset-popover"]')).toBeNull();

    act(() => trigger!.click());
    const popover = document.body.querySelector('[data-testid="help-preset-popover"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain('Included security measures');
    expect(popover?.textContent).toContain('HTTPS enforced');
    expect(popover?.textContent).toContain('Two-factor required for admins');

    act(() => trigger!.click());
    expect(document.body.querySelector('[data-testid="help-preset-popover"]')).toBeNull();
  });

  it('renders AdvancedDisclosure collapsed by default with count badge and toggles cleanly', () => {
    const el = mount(
      createElement(AdvancedDisclosure, {
        label: 'Advanced security controls',
        count: 31,
        'data-testid': 'adv-sec',
        children: createElement('div', { 'data-testid': 'adv-inner' }, 'Hidden knobs'),
      }),
    );

    const trigger = el.querySelector<HTMLButtonElement>('[data-testid="adv-sec-trigger"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');
    expect(trigger?.textContent).toContain('Advanced security controls');
    expect(trigger?.textContent).toContain('31');
    expect(el.querySelector('[data-testid="adv-inner"]')).toBeNull();

    act(() => trigger!.click());
    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector('[data-testid="adv-inner"]')?.textContent).toBe('Hidden knobs');
  });

  it('renders ToastProvider with centered SVG dismiss icon (no raw Unicode ×) and dismisses on click', () => {
    function Trigger() {
      const { pushToast } = useToast();
      return createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'fire-toast',
          onClick: () => pushToast({ message: 'Saved settings.', durationMs: 0 }),
        },
        'Fire',
      );
    }

    const el = mount(createElement(ToastProvider, { children: createElement(Trigger) }));
    const btn = el.querySelector<HTMLButtonElement>('[data-testid="fire-toast"]');
    act(() => btn!.click());

    const toast = document.body.querySelector('[data-testid="global-toast"]');
    expect(toast).not.toBeNull();
    expect(toast?.textContent).toContain('Saved settings.');
    expect(toast?.textContent).not.toContain('×');
    const dismissBtn = toast?.querySelector<HTMLButtonElement>(
      '[data-testid="global-toast-dismiss"]',
    );
    expect(dismissBtn?.querySelector('svg')).not.toBeNull();

    act(() => dismissBtn!.click());
    expect(document.body.querySelector('[data-testid="global-toast"]')).toBeNull();
  });
});
