import * as React from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";

import { cn } from "@/shared/utils/utils";

function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full border outline-none",
        "transition-[background-color,border-color,box-shadow,transform] duration-200 ease-out motion-reduce:transition-none",
        "data-[state=checked]:border-primary/70 data-[state=checked]:bg-primary data-[state=checked]:shadow-[0_0_12px_hsl(var(--primary)/0.3)]",
        "data-[state=unchecked]:border-border data-[state=unchecked]:bg-muted/80 data-[state=unchecked]:hover:border-primary/45",
        "hover:brightness-105 active:scale-[0.97]",
        "focus-visible:border-primary focus-visible:shadow-focus",
        "disabled:cursor-not-allowed disabled:opacity-45 disabled:saturate-50 disabled:hover:brightness-100 disabled:active:scale-100",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block size-5.5 rounded-full bg-white ring-1 ring-black/10",
          "shadow-[0_2px_5px_rgba(0,0,0,0.28)] transition-transform duration-200 ease-out motion-reduce:transition-none",
          "data-[state=checked]:translate-x-5.5 data-[state=unchecked]:translate-x-0.5"
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
