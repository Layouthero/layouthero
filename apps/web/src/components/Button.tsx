import * as React from "react";
import { clsx } from "clsx";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost" | "danger" | "icon";
  size?: "compact" | "comfortable";
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "comfortable", children, disabled, ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={clsx(
          "lh-button",
          `lh-button--${variant}`,
          `lh-button--${size}`,
          disabled && "lh-button--disabled",
          className,
        )}
        disabled={disabled}
        {...props}
      >
        {children}
      </button>
    );
  },
);

Button.displayName = "Button";
