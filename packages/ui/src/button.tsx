import { Slot } from '@radix-ui/react-slot';
import type { ComponentPropsWithRef, CSSProperties, HTMLAttributes } from 'react';
import { cn } from './utils.js';

export type ButtonVariant = 'primary' | 'secondary' | 'subtle' | 'ghost' | 'destructive';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  asChild?: boolean | undefined;
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  'data-testid'?: string | undefined;
}

export function Button({
  asChild = false,
  variant = 'primary',
  size = 'md',
  className,
  style,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';

  const sizeClasses: Record<ButtonSize, string> = {
    xs: 'h-6 px-2 text-[11px] rounded-[var(--yesson-radius-xs,4px)] gap-1',
    sm: 'h-7 px-2.5 text-xs rounded-[var(--yesson-radius-sm,6px)] gap-1.5',
    md: 'h-8 px-3 text-[13px] rounded-[var(--yesson-radius-sm,6px)] gap-1.5',
    lg: 'h-9 px-3.5 text-sm rounded-[var(--yesson-radius-sm,6px)] gap-2',
  };

  const variantClasses: Record<ButtonVariant, string> = {
    primary: 'font-medium hover:brightness-95 active:brightness-90',
    secondary: 'border font-medium yesson-hover',
    subtle: 'font-medium yesson-hover',
    ghost: 'bg-transparent font-normal yesson-hover',
    destructive: 'font-medium hover:brightness-95',
  };

  const variantStyles: Record<ButtonVariant, CSSProperties> = {
    primary: {
      backgroundColor: 'var(--yesson-accent-bg, var(--yesson-accent))',
      color: 'var(--yesson-accent-fg, #ffffff)',
    },
    secondary: {
      backgroundColor: 'var(--yesson-bg-elevated)',
      borderColor: 'var(--yesson-border-strong, var(--yesson-border))',
      color: 'var(--yesson-text)',
    },
    subtle: {
      backgroundColor: 'var(--yesson-bg-hover)',
      color: 'var(--yesson-text)',
    },
    ghost: {
      color: 'var(--yesson-text)',
    },
    destructive: {
      backgroundColor: 'var(--yesson-danger-bg, rgba(201, 55, 55, 0.12))',
      color: 'var(--yesson-danger, #c93737)',
    },
  };

  return (
    <Comp
      className={cn(
        'inline-flex min-w-0 max-w-full shrink-0 overflow-hidden whitespace-nowrap items-center justify-center transition-[background-color,border-color,color] duration-120 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer select-none',
        sizeClasses[size],
        variantClasses[variant],
        className,
      )}
      style={{ ...variantStyles[variant], ...style }}
      {...props}
    />
  );
}

export interface IconButtonProps extends ComponentPropsWithRef<'button'> {
  active?: boolean | undefined;
  size?: 'xs' | 'sm' | 'md' | undefined;
  variant?: 'ghost' | 'subtle' | 'destructive' | undefined;
}

export function IconButton({
  active = false,
  size = 'md',
  variant = 'ghost',
  className,
  style,
  ...props
}: IconButtonProps) {
  const sizeClass = size === 'xs' ? 'h-5 w-5' : size === 'sm' ? 'h-6 w-6' : 'h-7 w-7';

  const computedStyle: CSSProperties = active
    ? {
        backgroundColor: 'var(--yesson-accent-subtle, rgba(24, 104, 183, 0.14))',
        color: 'var(--yesson-accent)',
        ...style,
      }
    : variant === 'destructive'
      ? {
          color: 'var(--yesson-danger, #c93737)',
          ...style,
        }
      : variant === 'subtle'
        ? {
            backgroundColor: 'var(--yesson-bg-hover)',
            color: 'var(--yesson-text)',
            ...style,
          }
        : {
            color: 'var(--yesson-text)',
            ...style,
          };

  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center justify-center rounded-[5px] transition-colors cursor-pointer disabled:pointer-events-none disabled:opacity-35 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--yesson-focus-ring,#1868b7)]',
        !active && 'yesson-hover',
        sizeClass,
        className,
      )}
      style={computedStyle}
      {...props}
    />
  );
}

export function Kbd({ className, style, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex items-center rounded border px-1 py-0.5 font-mono text-[10px] leading-none',
        className,
      )}
      style={{
        borderColor: 'var(--yesson-border-strong, var(--yesson-border))',
        color: 'var(--yesson-text-muted)',
        ...style,
      }}
      {...props}
    />
  );
}
