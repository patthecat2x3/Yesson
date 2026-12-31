// @vitest-environment happy-dom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Badge,
  Button,
  Callout,
  Checkbox,
  CodeBlock,
  EmptyState,
  Input,
  RadioGroup,
  Select,
  SettingRow,
  SettingSection,
  Tabs,
  Textarea,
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
});
