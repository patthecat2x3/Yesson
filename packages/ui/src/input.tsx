import type { ComponentPropsWithRef } from 'react';
import { cn } from './utils.js';

export type InputSize = 'sm' | 'md' | 'lg';

export interface InputProps extends Omit<ComponentPropsWithRef<'input'>, 'size'> {
  inputSize?: InputSize | undefined;
}

const INPUT_SIZE_CLASSES: Record<InputSize, string> = {
  sm: 'h-7 px-2.5 text-xs rounded-[var(--yesson-radius-sm,6px)]',
  md: 'h-8 px-2.5 text-[13px] rounded-[var(--yesson-radius-sm,6px)]',
  lg: 'h-9 px-3 text-sm rounded-[var(--yesson-radius-sm,6px)]',
};

export function Input({ inputSize = 'md', className, style, ...props }: InputProps) {
  return (
    <input
      className={cn(
        'w-full min-w-0 border transition-[border-color,background-color,box-shadow] duration-120 placeholder:opacity-50 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
        INPUT_SIZE_CLASSES[inputSize],
        className,
      )}
      style={{
        backgroundColor: 'var(--yesson-bg)',
        borderColor: 'var(--yesson-control-border, var(--yesson-border))',
        color: 'var(--yesson-text)',
        ...style,
      }}
      {...props}
    />
  );
}

export type TextareaProps = ComponentPropsWithRef<'textarea'>;

export function Textarea({ className, style, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(
        'w-full min-w-0 rounded-[var(--yesson-radius-sm,6px)] border px-2.5 py-2 text-[13px] transition-[border-color,background-color,box-shadow] duration-120 placeholder:opacity-50 disabled:pointer-events-none disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
        className,
      )}
      style={{
        backgroundColor: 'var(--yesson-bg)',
        borderColor: 'var(--yesson-control-border, var(--yesson-border))',
        color: 'var(--yesson-text)',
        ...style,
      }}
      {...props}
    />
  );
}
